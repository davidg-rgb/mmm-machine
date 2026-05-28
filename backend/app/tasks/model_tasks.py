"""Celery task for running MMM model fits.

This is the integration seam between backend (Celery/DB/S3)
and the data scientist's engine (PyMCMMMEngine).
"""

import json
import logging
from datetime import datetime, timezone

import redis
from celery.exceptions import SoftTimeLimitExceeded

from app.core.config import get_settings
from app.tasks.celery_app import celery_app

logger = logging.getLogger(__name__)
settings = get_settings()


_redis_client: redis.Redis | None = None


def _get_redis() -> redis.Redis:
    """Return a module-level Redis client, creating it if needed."""
    global _redis_client
    if _redis_client is None:
        _redis_client = redis.from_url(settings.redis_url)
    return _redis_client


def _publish_progress(run_id: str, progress: int, message: str, stage: str, eta_seconds: int | None = None):
    """Publish progress event via Redis pub/sub for SSE streaming."""
    r = _get_redis()
    event = {
        "status": stage,
        "progress": progress,
        "message": message,
        "stage": stage,
    }
    if eta_seconds is not None:
        event["eta_seconds"] = eta_seconds
    r.publish(f"model_progress:{run_id}", json.dumps(event))


@celery_app.task(bind=True, max_retries=1, time_limit=3600, soft_time_limit=3300)
def run_mmm_model(self, model_run_id: str):
    """Celery task: load data, fit model, store results."""
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    from app.models.dataset import Dataset
    from app.models.model_run import ModelRun
    from app.services.storage import StorageService

    engine = create_engine(settings.database_url_sync)

    try:
        try:
            with Session(engine) as db:
                model_run = db.get(ModelRun, model_run_id)
                if not model_run:
                    logger.error(f"Model run {model_run_id} not found")
                    return

                dataset = db.get(Dataset, model_run.dataset_id)
                if not dataset:
                    logger.error(f"Dataset {model_run.dataset_id} not found")
                    model_run.status = "failed"
                    model_run.error_message = "Associated dataset not found"
                    db.commit()
                    return

                if not dataset.column_mapping:
                    model_run.status = "failed"
                    model_run.error_message = "Dataset has no column mapping"
                    db.commit()
                    return

                # Update status to preprocessing
                model_run.status = "preprocessing"
                model_run.started_at = datetime.now(timezone.utc)
                model_run.progress = 5
                db.commit()
                _publish_progress(model_run_id, 5, "Loading data...", "preprocessing")

                # Load data from S3
                storage = StorageService()
                df = storage.download_csv(dataset.s3_key)
                _publish_progress(model_run_id, 10, "Data loaded, preparing model...", "preprocessing")

                # Import engine here to avoid heavy imports at module level
                from app.engine.pymc_engine import PyMCMMMEngine

                # Build and fit model
                mmm = PyMCMMMEngine(model_run.config)

                # Prepare data
                model_run.progress = 15
                model_run.status = "preprocessing"
                db.commit()
                _publish_progress(model_run_id, 15, "Preparing data for model...", "preprocessing")

                prepared = mmm.prepare_data(df, dataset.column_mapping)

                # Build model
                model_run.progress = 20
                db.commit()
                _publish_progress(model_run_id, 20, "Building statistical model...", "building")

                mmm.build_model(prepared)

                # Experiment calibration: anchor channel curves to measured lift
                # (must happen after build, before fit). Non-fatal if it fails.
                lift_tests = model_run.config.get("lift_tests") or []
                if lift_tests:
                    _publish_progress(model_run_id, 22, "Applying experiment calibration...", "building")
                    mmm.apply_lift_tests(
                        lift_tests,
                        half_life_weeks=model_run.config.get("calibration_half_life_weeks", 26.0),
                    )

                # Fit model with progress callback
                model_run.status = "fitting"
                model_run.progress = 25
                db.commit()
                _publish_progress(model_run_id, 25, "Starting MCMC sampling...", "fitting")

                def progress_callback(pct: int, msg: str):
                    # Scale engine progress (5-90) to our range (25-85)
                    scaled = 25 + int((pct / 100) * 60)
                    model_run.progress = scaled
                    model_run.status = "fitting"
                    db.commit()
                    _publish_progress(model_run_id, scaled, msg, "fitting")

                mmm.fit(prepared, progress_callback=progress_callback)

                # Extract results
                model_run.progress = 90
                model_run.status = "postprocessing"
                db.commit()
                _publish_progress(model_run_id, 90, "Extracting results and generating insights...", "postprocessing")

                results = mmm.extract_results()

                # Out-of-sample validation: refit on a holdout split and forecast
                # the tail. Expensive (extra fit[s]), so opt-in via holdout_weeks.
                holdout_weeks = int(model_run.config.get("holdout_weeks", 0) or 0)
                if holdout_weeks > 0:
                    _publish_progress(
                        model_run_id, 92, "Validating out-of-sample (holdout forecast)...", "postprocessing"
                    )
                    try:
                        val_draws = min(int(model_run.config.get("n_samples", 500)), 500)
                        val_chains = min(int(model_run.config.get("n_chains", 2)), 2)
                        results.oos_validation = mmm.run_holdout_validation(
                            holdout_weeks=holdout_weeks,
                            draws=val_draws,
                            chains=val_chains,
                            cross_validate=bool(model_run.config.get("cross_validate", False)),
                        )
                    except Exception:
                        logger.warning(
                            "Out-of-sample validation failed for %s", model_run_id, exc_info=True
                        )
                        results.extraction_warnings.append(
                            "Out-of-sample validation could not be completed; only "
                            "in-sample fit metrics are available for this run."
                        )

                from app.services.results_transformer import transform_results
                results_dict = transform_results(results)

                # Upload model artifact to S3
                model_run.progress = 95
                db.commit()
                _publish_progress(model_run_id, 95, "Saving model artifact...", "postprocessing")

                try:
                    artifact_bytes = mmm.serialize_model()
                    artifact_key = f"artifacts/{model_run.workspace_id}/{model_run_id}/model.pkl"
                    storage.upload_file(artifact_key, artifact_bytes, "application/octet-stream")
                    model_run.model_artifact_s3_key = artifact_key
                except Exception:
                    logger.warning(f"Failed to serialize model artifact for {model_run_id}")

                # Save results
                model_run.results = results_dict
                model_run.status = "completed"
                model_run.progress = 100
                model_run.completed_at = datetime.now(timezone.utc)
                db.commit()

                _publish_progress(model_run_id, 100, "Model complete!", "done")
                logger.info(f"Model run {model_run_id} completed successfully")

        except SoftTimeLimitExceeded:
            logger.warning(f"Model run {model_run_id} exceeded soft time limit")
            with Session(engine) as db:
                model_run = db.get(ModelRun, model_run_id)
                if model_run:
                    model_run.status = "failed"
                    model_run.error_message = "Model fitting exceeded time limit"
                    model_run.completed_at = datetime.now(timezone.utc)
                    db.commit()
            _publish_progress(model_run_id, 0, "Model fitting exceeded time limit", "error")
            return  # Don't re-raise, just return

    except Exception as exc:
        if isinstance(exc, SoftTimeLimitExceeded):
            return  # Already handled above
        logger.exception(f"Model run {model_run_id} failed: {exc}")
        try:
            with Session(engine) as db:
                model_run = db.get(ModelRun, model_run_id)
                if model_run:
                    model_run.status = "failed"
                    model_run.error_message = str(exc)[:2000]
                    model_run.completed_at = datetime.now(timezone.utc)
                    db.commit()
        except Exception:
            logger.exception(f"Failed to update error status for model run {model_run_id}")
        _publish_progress(model_run_id, 0, f"Error: {exc}", "error")
        raise
    finally:
        engine.dispose()

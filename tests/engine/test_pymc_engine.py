"""Integration test for the PyMC-Marketing MMM engine.

This test runs the full engine pipeline with synthetic data and verifies
that the engine can prepare, build, fit, and extract results. Uses quick
mode (500 draws, 2 chains) to keep CI time reasonable.

Marked as slow — skip with: pytest -m "not slow"
"""

import os

import numpy as np
import pytest

try:
    import pymc_marketing
    HAS_PYMC = True
except ImportError:
    HAS_PYMC = False

pytestmark = pytest.mark.skipif(not HAS_PYMC, reason="pymc_marketing not installed")

from tests.fixtures.synthetic_data import generate_synthetic_dataset


@pytest.mark.slow
class TestPyMCEngine:
    """Full pipeline integration test for PyMCMMMEngine."""

    @pytest.fixture(scope="class")
    def synthetic_data(self):
        """Generate synthetic dataset with known ground truth."""
        df, ground_truth = generate_synthetic_dataset(n_weeks=104, n_channels=4)
        mapping = {
            "date_column": "week_start",
            "target_column": "revenue",
            "media_columns": {
                "tv_spend": {"channel_name": "TV", "spend_type": "spend"},
                "meta_spend": {"channel_name": "Meta", "spend_type": "spend"},
                "search_spend": {"channel_name": "Search", "spend_type": "spend"},
                "radio_spend": {"channel_name": "Radio", "spend_type": "spend"},
            },
            "control_columns": ["temperature", "holiday_flag"],
        }
        return df, mapping, ground_truth

    @pytest.fixture(scope="class")
    def engine_config(self):
        """Quick-mode engine configuration for CI.

        ``MMM_TEST_NUTS_SAMPLER`` lets a host without a C/C++ compiler run the
        real fit through a JIT sampler (e.g. ``nutpie``) instead of pytensor's
        Python fallback, which is ~100x too slow to test against. Unset on a
        normal CI image (which has gcc), so the default sampler is exercised.
        """
        config = {
            "adstock_type": "geometric",
            "saturation_type": "logistic",
            "n_samples": 500,
            "n_chains": 2,
            # Production default. 0.85 took smaller-warmup steps and produced many
            # divergences on this quick synthetic fit; 0.9 is what real runs use.
            "target_accept": 0.9,
            "yearly_seasonality": 2,
        }
        sampler = os.environ.get("MMM_TEST_NUTS_SAMPLER")
        if sampler:
            config["nuts_sampler"] = sampler
        return config

    def test_prepare_data(self, synthetic_data, engine_config):
        from app.engine.pymc_engine import PyMCMMMEngine

        df, mapping, _ = synthetic_data
        engine = PyMCMMMEngine(engine_config)
        prepared = engine.prepare_data(df, mapping)

        assert prepared.df is not None
        assert len(prepared.df) == 104
        assert prepared.media_columns == [
            "tv_spend",
            "meta_spend",
            "search_spend",
            "radio_spend",
        ]
        assert prepared.target_column == "revenue"
        assert prepared.date_column == "week_start"
        assert prepared.control_columns == ["temperature", "holiday_flag"]

    def test_build_model(self, synthetic_data, engine_config):
        from app.engine.pymc_engine import PyMCMMMEngine

        df, mapping, _ = synthetic_data
        engine = PyMCMMMEngine(engine_config)
        prepared = engine.prepare_data(df, mapping)
        engine.build_model(prepared)

        assert engine.model is not None

    def test_fit_and_extract(self, synthetic_data, engine_config):
        """Run the full fit + extract pipeline (the main validation test)."""
        from app.engine.pymc_engine import PyMCMMMEngine

        df, mapping, ground_truth = synthetic_data
        engine = PyMCMMMEngine(engine_config)
        prepared = engine.prepare_data(df, mapping)
        engine.build_model(prepared)

        progress_log = []

        def progress_cb(pct, msg):
            progress_log.append((pct, msg))

        engine.fit(prepared, progress_callback=progress_cb)

        assert len(progress_log) > 0
        assert engine.trace is not None

        results = engine.extract_results()

        # Diagnostics should be reasonable
        diag = results.diagnostics
        assert diag.r_hat_max < 1.1, f"R-hat too high: {diag.r_hat_max}"
        # A quick-mode fit (500 draws x 2 chains) tolerates a small fraction of
        # divergent transitions; the per-run convergence_status is the real gate.
        # A catastrophic geometry problem (>5% divergent) should still fail.
        total_draws = engine_config["n_samples"] * engine_config["n_chains"]
        assert diag.divergences < 0.05 * total_draws, (
            f"Too many divergences: {diag.divergences} of {total_draws}"
        )
        assert diag.convergence_status in ("good", "acceptable")
        assert diag.r_squared > 0.3, f"R-squared too low: {diag.r_squared}"

        # Channel contributions should exist for all 4 channels
        assert len(results.channel_contributions) == 4
        channel_names = [cc.channel for cc in results.channel_contributions]
        assert "tv_spend" in channel_names
        assert "meta_spend" in channel_names

        # Shares should sum to ~1
        total_share = sum(cc.share_of_total for cc in results.channel_contributions)
        assert 0.9 < total_share < 1.1

        # ---- Outputs must be REAL, not reconstructed ----
        ts = results.decomposition_ts
        # Predicted is the posterior-predictive mean, so it must differ from
        # actual (the additive reconstruction would make them identical).
        assert ts.predicted != ts.actual, "predicted must not equal actual (fake-fit regression)"
        actual = np.array(ts.actual)
        predicted = np.array(ts.predicted)
        assert not np.allclose(actual, predicted), "predicted ~ actual implies reconstruction, not a fit"

        # MAPE must be a meaningful, non-trivial fraction in [0, 1].
        assert 0.0 < diag.mape < 1.0, f"MAPE looks fake: {diag.mape}"

        # Saturation % must be derived from the real curve and bounded.
        for sat in results.saturation_params:
            assert 0.0 <= sat.saturation_pct <= 1.0

        # Adstock alpha must be the CONSTRAINED parameter in [0, 1] (not PyMC's
        # unconstrained "_logodds__" transform, which is negative) and the mean
        # lag non-negative — guards the posterior-variable extraction fix.
        for ad in results.adstock_params:
            assert ad.type == "geometric"
            assert 0.0 <= ad.alpha <= 1.0, f"alpha out of [0,1]: {ad.alpha}"
            assert ad.mean_lag_weeks >= 0.0
        # Adstock decay curves are positive and non-increasing (geometric decay).
        for ch, decay in results.adstock_decay_curves.items():
            w = decay["decay_weights"]
            assert all(x >= -1e-9 for x in w), f"{ch} decay has negative weights"
            assert all(w[i + 1] <= w[i] + 1e-9 for i in range(len(w) - 1)), (
                f"{ch} decay not non-increasing"
            )

        # Response curves must exist, start at ~0 spend and be monotonic
        # non-decreasing (a real saturating response), with a current point and
        # a posterior credible band that brackets the mean.
        assert results.response_curves, "response curves should be generated from the fit"
        for ch, curve in results.response_curves.items():
            spend = np.array(curve["spend_levels"])
            contrib = np.array(curve["predicted_contribution"])
            assert spend[0] == 0.0
            assert curve["current_spend"] > 0
            # allow tiny numerical noise
            assert np.all(np.diff(contrib) >= -1e-6), f"{ch} response curve not monotonic"
            # Uncertainty band present and bracketing the mean.
            lo = np.array(curve["predicted_contribution_lower"])
            hi = np.array(curve["predicted_contribution_upper"])
            assert lo.shape == contrib.shape == hi.shape
            assert np.all(lo <= contrib + 1e-6) and np.all(contrib <= hi + 1e-6)

        # Marginal and average ROAS must be derived from the curves: both
        # non-negative, and at least one channel should show marginal < average
        # (the diminishing-returns signature these features exist to expose).
        assert results.channel_roas
        for r in results.channel_roas:
            assert r.marginal >= 0.0
            assert r.average >= 0.0
        assert any(
            r.marginal < r.average for r in results.channel_roas if r.average > 0
        ), "expected at least one channel with marginal ROAS below average (saturation)"

        # ---- What-if scenario simulation over the real curves ----
        from app.services.scenario_simulator import simulate_scenario

        curves = results.response_curves
        chans = list(curves.keys())
        # Current allocation -> ~zero delta (sanity).
        base = simulate_scenario(curves, {})
        assert abs(base["delta_pct"]) < 1e-6
        # A real shift produces a bracketed uncertainty band.
        alloc = {chans[0]: curves[chans[0]]["current_spend"] * 1.5}
        sim = simulate_scenario(curves, alloc, base_weekly_mean=results.base_sales_weekly_mean)
        assert (
            sim["total_contribution_lower"]
            <= sim["total_contribution"]
            <= sim["total_contribution_upper"]
        )
        assert sim["predicted_total_revenue"] > 0

    def test_out_of_sample_validation(self, synthetic_data, engine_config):
        """Holdout refit + forecast: OOS-MAPE must be a real, bounded fraction."""
        from app.engine.pymc_engine import PyMCMMMEngine

        df, mapping, _ = synthetic_data
        engine = PyMCMMMEngine(engine_config)
        engine.prepare_data(df, mapping)

        oos = engine.run_holdout_validation(holdout_weeks=8, draws=300, chains=2)

        assert oos.holdout_weeks == 8
        assert len(oos.dates) == 8
        assert len(oos.predicted) == 8
        assert 0.0 < oos.oos_mape < 1.0, f"OOS-MAPE looks fake: {oos.oos_mape}"
        assert 0.0 < oos.in_sample_mape < 1.0
        assert oos.status in ("strong", "acceptable", "weak")
        # Band brackets the point forecast.
        for lo, pred, hi in zip(
            oos.predicted_hdi_lower, oos.predicted, oos.predicted_hdi_upper
        ):
            assert lo <= pred <= hi

    def test_lift_test_calibration(self, synthetic_data, engine_config):
        """add_lift_test_measurements wiring: a calibrated channel is recorded."""
        from app.engine.pymc_engine import PyMCMMMEngine

        df, mapping, ground_truth = synthetic_data
        engine = PyMCMMMEngine(engine_config)
        prepared = engine.prepare_data(df, mapping)
        engine.build_model(prepared)

        # A plausible lift test on TV near its observed ROAS.
        tv_roas = ground_truth["channels"]["tv_spend"]["roas"]
        engine.apply_lift_tests(
            [
                {
                    "channel": "tv_spend",
                    "spend_change": 10000.0,
                    "observed_lift": max(1.0, tv_roas) * 10000.0,
                }
            ],
            half_life_weeks=26.0,
        )
        engine.fit(prepared)
        results = engine.extract_results()

        assert results.calibration is not None
        assert results.calibration.n_tests == 1
        assert "tv_spend" in results.calibration.calibrated_channels

    def test_serialize_model(self, synthetic_data, engine_config):
        """Verify the model can be serialized after fitting."""
        from app.engine.pymc_engine import PyMCMMMEngine

        df, mapping, _ = synthetic_data
        engine = PyMCMMMEngine(engine_config)
        prepared = engine.prepare_data(df, mapping)
        engine.build_model(prepared)
        engine.fit(prepared)

        model_bytes = engine.serialize_model()
        assert isinstance(model_bytes, bytes)
        assert len(model_bytes) > 0

    def test_get_diagnostics(self, synthetic_data, engine_config):
        from app.engine.pymc_engine import PyMCMMMEngine

        df, mapping, _ = synthetic_data
        engine = PyMCMMMEngine(engine_config)
        prepared = engine.prepare_data(df, mapping)
        engine.build_model(prepared)
        engine.fit(prepared)

        diag = engine.get_diagnostics()
        assert "r_squared" in diag
        assert "r_hat_max" in diag
        assert "ess_min" in diag
        assert "divergences" in diag
        assert "convergence_status" in diag

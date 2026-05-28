"""PyMC-Marketing MMM Engine implementation.

This is the primary engine for Phase 1 MVP.
Wraps pymc_marketing.mmm.MMM with our BaseMMM interface.
"""

import io
import logging
import pickle
from math import gamma
from typing import Callable

import numpy as np
import pandas as pd

from app.engine.base import BaseMMM
from app.engine.curves import (
    average_roas,
    build_channel_response_curve,
    mape,
    marginal_roas_from_curve,
    r_squared,
    reduce_forward_pass_grid_with_bands,
    saturation_pct_from_curve,
)
from app.engine.validation import posterior_predictive_summary
from app.engine.types import (
    AdstockResult,
    ChannelContribution,
    ChannelROAS,
    DecompositionTS,
    Diagnostics,
    EngineResults,
    PreparedData,
    SaturationResult,
)

logger = logging.getLogger(__name__)


class PyMCMMMEngine(BaseMMM):
    """PyMC-Marketing MMM engine implementation."""

    def __init__(self, config: dict):
        super().__init__(config)
        self.model = None
        self.trace = None
        self._prepared_data: PreparedData | None = None
        self._spend_data: dict[str, np.ndarray] | None = None
        # Non-fatal problems hit while extracting results (e.g. a curve that
        # could not be generated). Surfaced to the user so a degraded report is
        # never mistaken for a clean one.
        self._extraction_warnings: list[str] = []
        # Set by apply_lift_tests() when experiment calibration is used, then
        # surfaced in extract_results so tested channels can be labelled causal.
        self._calibration = None

    def prepare_data(self, df: pd.DataFrame, mapping: dict) -> PreparedData:
        date_col = mapping["date_column"]
        target_col = mapping["target_column"]
        media_cols = list(mapping["media_columns"].keys())
        control_cols = mapping.get("control_columns", [])

        df = df.copy()
        df[date_col] = pd.to_datetime(df[date_col])
        df = df.sort_values(date_col).reset_index(drop=True)

        # Ensure numeric types
        for col in media_cols + control_cols + [target_col]:
            df[col] = pd.to_numeric(df[col], errors="coerce")

        # Forward-fill small gaps, then back-fill, then zero
        all_numeric = media_cols + control_cols + [target_col]
        df[all_numeric] = df[all_numeric].ffill().bfill().fillna(0)

        # Clamp negative spend to zero
        for col in media_cols:
            df[col] = df[col].clip(lower=0)

        prepared = PreparedData(
            df=df,
            media_columns=media_cols,
            control_columns=control_cols,
            target_column=target_col,
            date_column=date_col,
        )
        self._prepared_data = prepared

        # Store raw spend for ROAS calculation
        self._spend_data = {col: df[col].values.copy() for col in media_cols}

        return prepared

    def build_model(self, data: PreparedData) -> None:
        import pymc_marketing.mmm as pmm

        adstock_type = self.config.get("adstock_type", "geometric")
        saturation_type = self.config.get("saturation_type", "logistic")
        l_max = self.config.get("l_max", 8)

        if adstock_type == "weibull":
            adstock = pmm.WeibullAdstock(l_max=l_max)
        else:
            adstock = pmm.GeometricAdstock(l_max=l_max)

        if saturation_type == "hill":
            saturation = pmm.HillSaturation()
        else:
            saturation = pmm.LogisticSaturation()

        yearly_seasonality = self.config.get("yearly_seasonality", 2)

        mmm_kwargs = dict(
            date_column=data.date_column,
            channel_columns=data.media_columns,
            control_columns=data.control_columns if data.control_columns else None,
            adstock=adstock,
            saturation=saturation,
        )
        if yearly_seasonality and yearly_seasonality > 0:
            mmm_kwargs["yearly_seasonality"] = yearly_seasonality

        self.model = pmm.MMM(**mmm_kwargs)

    def apply_lift_tests(
        self,
        raw_tests: list[dict],
        half_life_weeks: float = 26.0,
    ) -> None:
        """Calibrate the model with lift/geo experiment results.

        Must be called *after* ``build_model`` and *before* ``fit``: it adds a
        likelihood term (pymc-marketing's ``add_lift_test_measurements``) that
        anchors each tested channel's response curve to the measured incremental
        effect, with older tests down-weighted by time decay. Records provenance
        so the UI can mark calibrated channels' ROAS as experimentally validated.
        Non-fatal on failure — a bad calibration input must not sink the whole run.
        """
        from app.engine.calibration import build_lift_test_frame
        from app.engine.types import AppliedLiftTest, CalibrationInfo

        if not raw_tests or self.model is None or self._prepared_data is None:
            return

        data = self._prepared_data
        reference_date = data.df[data.date_column].max()
        current_spend = {
            c: float(np.mean(self._spend_data[c]))
            for c in data.media_columns
            if self._spend_data and c in self._spend_data
        }

        try:
            df_lift, applied = build_lift_test_frame(
                raw_tests,
                reference_date=reference_date,
                current_spend=current_spend,
                half_life_weeks=half_life_weeks,
                valid_channels=list(data.media_columns),
            )
            if df_lift.empty:
                return
            # add_lift_test_measurements needs pymc-marketing's model GRAPH built
            # (constructing MMM(...) alone doesn't build it — fit() does that
            # lazily). Build it now; fit() then reuses it (it only builds when
            # `self.model` is unset), so the lift likelihood survives to sampling.
            self.model.build_model(X=data.df, y=data.df[data.target_column].values)
            self.model.add_lift_test_measurements(df_lift)
        except Exception as exc:  # noqa: BLE001 - surfaced, not fatal
            logger.warning("Lift-test calibration failed: %s", exc, exc_info=True)
            self._extraction_warnings.append(
                f"Experiment calibration could not be applied ({exc}); results are "
                "uncalibrated (correlational, not experimentally validated)."
            )
            return

        channels = sorted({a["channel"] for a in applied})
        self._calibration = CalibrationInfo(
            n_tests=len(applied),
            calibrated_channels=channels,
            half_life_weeks=half_life_weeks,
            applied_tests=[AppliedLiftTest(**a) for a in applied],
        )

    def fit(
        self,
        data: PreparedData,
        progress_callback: Callable[[int, str], None] | None = None,
    ) -> None:
        if progress_callback:
            progress_callback(5, "Starting MCMC sampling...")

        n_samples = self.config.get("n_samples", 2000)
        n_chains = self.config.get("n_chains", 4)
        target_accept = self.config.get("target_accept", 0.9)
        tune = self.config.get("n_tune", min(n_samples, 1000))

        if progress_callback:
            progress_callback(10, f"Sampling: {n_samples} draws x {n_chains} chains...")

        fit_kwargs = dict(
            X=data.df,
            y=data.df[data.target_column].values,
            target_accept=target_accept,
            chains=n_chains,
            draws=n_samples,
            tune=tune,
            cores=1,
            random_seed=42,
        )
        # Optional alternative NUTS sampler (e.g. "nutpie", "numpyro"). When set,
        # the model is JIT-compiled by that backend instead of pytensor's C
        # backend — the only way to sample at a usable speed on a host without a
        # C/C++ compiler. Left unset in production (Linux image has gcc), where
        # the default pytensor C backend is fastest.
        nuts_sampler = self.config.get("nuts_sampler")
        if nuts_sampler:
            fit_kwargs["nuts_sampler"] = nuts_sampler

        self.model.fit(**fit_kwargs)
        self.trace = self.model.idata

        if progress_callback:
            progress_callback(85, "Sampling complete, extracting results...")

    def extract_results(self) -> EngineResults:

        data = self._prepared_data
        df = data.df

        # ---- Diagnostics ----
        diagnostics = self._extract_diagnostics()

        if diagnostics.convergence_status == "poor":
            logger.warning(
                "Model convergence is poor (R-hat=%.3f, divergences=%d). "
                "Results may be unreliable.",
                diagnostics.r_hat_max, diagnostics.divergences,
            )

        # ---- Channel contributions ----
        contributions_data = self.model.compute_channel_contribution_original_scale()
        channel_contributions = []
        total_contribution = 0.0
        channel_mean_contributions = {}

        for i, ch in enumerate(self.model.channel_columns):
            ch_vals = contributions_data[:, :, i].values.flatten()
            mean_val = float(np.mean(ch_vals))
            total_contribution += mean_val
            channel_mean_contributions[ch] = mean_val
            channel_contributions.append(
                ChannelContribution(
                    channel=ch,
                    mean=mean_val,
                    median=float(np.median(ch_vals)),
                    hdi_3=float(np.percentile(ch_vals, 3)),
                    hdi_97=float(np.percentile(ch_vals, 97)),
                    share_of_total=0.0,
                )
            )

        for cc in channel_contributions:
            if total_contribution > 0:
                cc.share_of_total = cc.mean / total_contribution

        # ---- ROAS per channel ----
        channel_roas = self._compute_roas(contributions_data)

        # ---- Adstock parameters ----
        adstock_params = self._extract_adstock_params()

        # ---- Response curves (real fitted forward pass) ----
        # Computed before saturation because saturation % is derived from the
        # shape of each channel's true response curve.
        try:
            response_curves_data = self.generate_response_curves()
        except Exception:
            logger.warning("Failed to generate response curves", exc_info=True)
            response_curves_data = {}
            self._extraction_warnings.append(
                "Response curves could not be generated, so the budget optimizer "
                "and saturation estimates are unavailable for this run."
            )

        # ---- Marginal & average ROAS (from the real response curves) ----
        # Marginal = slope of the curve at current spend (return on the next
        # dollar); average = total contribution / spend at the current point.
        roas_by_ch = {r.channel: r for r in channel_roas}
        for ch, curve in response_curves_data.items():
            r = roas_by_ch.get(ch)
            if r is None:
                continue
            r.marginal = marginal_roas_from_curve(
                curve["spend_levels"],
                curve["predicted_contribution"],
                curve["current_spend"],
            )
            r.average = average_roas(curve["current_contribution"], curve["current_spend"])

        # ---- Saturation parameters (derived from the response curves) ----
        saturation_params = self._extract_saturation_params(response_curves_data)

        # ---- Base sales ----
        actual = df[data.target_column].values
        total_actual_mean = float(np.mean(actual))
        base_weekly_mean = max(0.0, total_actual_mean - total_contribution)
        base_sales_pct = base_weekly_mean / total_actual_mean if total_actual_mean > 0 else 0.0

        # ---- Decomposition time series ----
        decomposition_ts = self._build_decomposition_ts(
            contributions_data, channel_mean_contributions, base_weekly_mean
        )

        # ---- MAPE + R² (computed against the real posterior-predictive mean) ----
        # Both are derived from actual vs the posterior-predictive mean here, not
        # from arviz: az.r2_score needs a posterior_predictive group the trace
        # lacks at this point and was silently returning 0.0.
        diagnostics.mape = mape(decomposition_ts.actual, decomposition_ts.predicted)
        diagnostics.r_squared = r_squared(decomposition_ts.actual, decomposition_ts.predicted)

        # ---- Adstock decay curves ----
        try:
            adstock_decay_data = self.generate_adstock_decay_curves()
        except Exception:
            logger.warning("Failed to generate adstock decay curves", exc_info=True)
            adstock_decay_data = {}

        return EngineResults(
            diagnostics=diagnostics,
            base_sales_pct=base_sales_pct,
            base_sales_weekly_mean=base_weekly_mean,
            channel_contributions=channel_contributions,
            channel_roas=channel_roas,
            adstock_params=adstock_params,
            saturation_params=saturation_params,
            decomposition_ts=decomposition_ts,
            response_curves=response_curves_data,
            adstock_decay_curves=adstock_decay_data,
            extraction_warnings=list(self._extraction_warnings),
            calibration=self._calibration,
        )

    def _extract_diagnostics(self) -> Diagnostics:
        import arviz as az

        r_hat = az.rhat(self.trace)
        ess = az.ess(self.trace)

        # Safely extract max r_hat across all variables
        r_hat_vals = []
        for var in r_hat.data_vars:
            vals = r_hat[var].values
            if np.isfinite(vals).any():
                r_hat_vals.append(float(np.nanmax(vals)))
        r_hat_max = max(r_hat_vals) if r_hat_vals else 1.0

        # Safely extract min ESS
        ess_vals = []
        for var in ess.data_vars:
            vals = ess[var].values
            if np.isfinite(vals).any():
                ess_vals.append(float(np.nanmin(vals)))
        ess_min = min(ess_vals) if ess_vals else 0.0

        # Count divergences
        divergences = 0
        if hasattr(self.trace, "sample_stats") and "diverging" in self.trace.sample_stats:
            divergences = int(self.trace.sample_stats.diverging.sum().values)

        if r_hat_max <= 1.05 and divergences == 0:
            convergence = "good"
        elif r_hat_max <= 1.1:
            convergence = "acceptable"
        else:
            convergence = "poor"

        return Diagnostics(
            r_squared=0.0,  # filled in extract_results from actual vs predicted
            mape=0.0,  # filled in later
            r_hat_max=r_hat_max,
            ess_min=ess_min,
            divergences=divergences,
            convergence_status=convergence,
        )

    def _compute_roas(self, contributions_data) -> list[ChannelROAS]:
        """Compute ROAS per channel using contribution posteriors and observed spend."""
        roas_list = []

        for i, ch in enumerate(self.model.channel_columns):
            # contributions_data shape: (chains, draws, time, channels) or (draws, time, channels)
            # We need total contribution per posterior sample
            ch_contribs = contributions_data[:, :, i]  # shape: (samples, time)

            # Sum over time to get total contribution per sample
            if ch_contribs.ndim == 2:
                # (samples, time) -> sum over time
                total_contrib_per_sample = ch_contribs.sum(axis=-1).values.flatten()
            else:
                total_contrib_per_sample = ch_contribs.values.flatten()

            # Total spend for this channel
            total_spend = float(self._spend_data[ch].sum()) if self._spend_data and ch in self._spend_data else 1.0

            if total_spend > 0:
                roas_per_sample = total_contrib_per_sample / total_spend
            else:
                roas_per_sample = np.zeros_like(total_contrib_per_sample)

            roas_list.append(ChannelROAS(
                channel=ch,
                mean=float(np.mean(roas_per_sample)),
                median=float(np.median(roas_per_sample)),
                hdi_3=float(np.percentile(roas_per_sample, 3)),
                hdi_97=float(np.percentile(roas_per_sample, 97)),
            ))

        return roas_list

    def _extract_adstock_params(self) -> list[AdstockResult]:
        """Extract adstock parameters from the posterior."""
        adstock_type = self.config.get("adstock_type", "geometric")
        results = []

        posterior = self.trace.posterior

        for ch in self.model.channel_columns:
            if adstock_type == "geometric":
                alpha = self._get_posterior_mean(posterior, "adstock_alpha", ch)
                # Mean lag for geometric: alpha / (1 - alpha)
                mean_lag = alpha / (1 - alpha) if alpha < 1 else 10.0
                results.append(AdstockResult(
                    channel=ch,
                    type="geometric",
                    alpha=alpha,
                    mean_lag_weeks=mean_lag,
                ))
            else:
                shape = self._get_posterior_mean(posterior, "adstock_shape", ch)
                scale = self._get_posterior_mean(posterior, "adstock_scale", ch)
                # Mean of a Weibull(shape, scale) is scale * gamma(1 + 1/shape),
                # not scale itself.
                if scale and shape and shape > 0:
                    mean_lag = float(scale * gamma(1.0 + 1.0 / shape))
                else:
                    mean_lag = float(scale) if scale else 0.0
                results.append(AdstockResult(
                    channel=ch,
                    type="weibull",
                    shape=shape,
                    scale=scale,
                    mean_lag_weeks=mean_lag,
                ))

        return results

    def _extract_saturation_params(self, response_curves: dict) -> list[SaturationResult]:
        """Extract saturation parameters from the posterior.

        ``saturation_pct`` is derived from the channel's real fitted response
        curve (how much the marginal return has decayed at current spend), not
        from a heuristic over the observed contribution series.
        """
        saturation_type = self.config.get("saturation_type", "logistic")
        results = []

        posterior = self.trace.posterior

        for ch in self.model.channel_columns:
            sat_pct = self._saturation_pct_for_channel(ch, response_curves)
            if saturation_type == "logistic":
                lam = self._get_posterior_mean(posterior, "saturation_lam", ch)
                results.append(SaturationResult(
                    channel=ch,
                    type="logistic",
                    lam=lam,
                    saturation_pct=sat_pct,
                ))
            else:
                k = self._get_posterior_mean(posterior, "saturation_k", ch)
                s = self._get_posterior_mean(posterior, "saturation_s", ch)
                results.append(SaturationResult(
                    channel=ch,
                    type="hill",
                    k=k,
                    s=s,
                    saturation_pct=sat_pct,
                ))

        return results

    @staticmethod
    def _saturation_pct_for_channel(channel: str, response_curves: dict) -> float:
        """Saturation % at current spend, computed from the channel's curve."""
        curve = response_curves.get(channel)
        if not curve:
            return 0.0
        return saturation_pct_from_curve(
            curve["spend_levels"],
            curve["predicted_contribution"],
            curve["current_spend"],
        )

    def _get_posterior_mean(self, posterior, param_prefix: str, channel: str) -> float:
        """Safely extract a posterior mean for a given parameter and channel.

        PyMC stores BOTH the constrained parameter (e.g. ``adstock_alpha`` in
        ``[0, 1]``) AND its unconstrained transform (``adstock_alpha_logodds__``,
        ``saturation_lam_log__``). A naive substring match hits the transformed
        variable first and reports a logit/log-scale number as if it were the real
        parameter — which is why adstock alpha came out negative and the decay
        curves oscillated. So: never match a ``__``-suffixed (transformed)
        variable, and prefer an exact name match.
        """
        ch_idx = list(self.model.channel_columns).index(channel)

        # Constrained variables only (exclude PyMC's "*__" unconstrained transforms).
        candidates = [v for v in posterior.data_vars if not str(v).endswith("__")]

        chosen = None
        if param_prefix in candidates:
            chosen = param_prefix
        else:
            key = param_prefix.replace("_", "")
            for var_name in candidates:
                vl = str(var_name).lower()
                if param_prefix in vl or key in vl:
                    chosen = var_name
                    break
        if chosen is None:
            return 0.0

        vals = posterior[chosen].values
        if vals.ndim == 3 and vals.shape[-1] > ch_idx:
            return float(np.mean(vals[:, :, ch_idx]))
        elif vals.ndim == 2:
            return float(np.mean(vals))
        return float(np.mean(vals))

    def _build_decomposition_ts(
        self,
        contributions_data,
        channel_mean_contributions: dict,
        base_weekly_mean: float,
    ) -> DecompositionTS:
        """Build the time-series decomposition for charting."""
        data = self._prepared_data
        df = data.df

        dates = df[data.date_column].dt.strftime("%Y-%m-%d").tolist()
        actual = df[data.target_column].values.tolist()

        # Per-channel time series (mean across posterior)
        channels_ts = {}
        for i, ch in enumerate(self.model.channel_columns):
            ch_ts = contributions_data[:, :, i].mean(axis=0)
            if hasattr(ch_ts, "values"):
                ch_ts = ch_ts.values.flatten()
            elif hasattr(ch_ts, "flatten"):
                ch_ts = ch_ts.flatten()
            channels_ts[ch] = [float(v) for v in ch_ts[:len(dates)]]

        # Base = actual - sum of all channel contributions (per time step)
        total_channel_ts = np.zeros(len(dates))
        for ch_vals in channels_ts.values():
            total_channel_ts += np.array(ch_vals[:len(dates)])
        base_ts = np.array(actual) - total_channel_ts
        base_ts = np.clip(base_ts, 0, None)

        n = len(dates)

        # Additive reconstruction (base + channels). By construction this equals
        # `actual`, so it is only a fallback — never the headline "prediction".
        reconstructed = base_ts + total_channel_ts

        # The real model prediction is the posterior-predictive MEAN. Using it
        # (instead of the reconstruction) is what makes the actual-vs-predicted
        # chart and MAPE reflect genuine model error. pymc-marketing 0.10's
        # sample_posterior_predictive REQUIRES the prediction inputs (X_pred) and
        # returns a DataArray of draws (not an InferenceData group) — calling it
        # bare silently fell back to the additive reconstruction, recreating the
        # exact predicted==actual fake-fit bug this is meant to avoid.
        predicted = None
        hdi_lower = None
        hdi_upper = None
        try:
            pp = self.model.sample_posterior_predictive(
                X_pred=df, extend_idata=False, combined=True, original_scale=True
            )
            predicted, hdi_lower, hdi_upper = self._summarize_pp(pp, n)
        except Exception:
            logger.warning("Posterior predictive sampling failed", exc_info=True)

        if predicted is None or len(predicted) != n:
            self._extraction_warnings.append(
                "Model predictions were reconstructed additively because the "
                "posterior predictive was unavailable; the fit chart and error "
                "metric (MAPE) may understate true model error."
            )
            predicted = reconstructed
            hdi_lower = reconstructed
            hdi_upper = reconstructed

        return DecompositionTS(
            dates=dates,
            actual=[float(v) for v in actual],
            predicted=[float(v) for v in np.asarray(predicted).tolist()],
            predicted_hdi_lower=[float(v) for v in np.asarray(hdi_lower).tolist()],
            predicted_hdi_upper=[float(v) for v in np.asarray(hdi_upper).tolist()],
            base=[float(v) for v in base_ts.tolist()],
            channels=channels_ts,
        )

    @staticmethod
    def _summarize_pp(pp, n: int):
        """Reduce a posterior-predictive result to (mean, hdi_lower, hdi_upper).

        ``sample_posterior_predictive`` returns an xarray **Dataset** wrapping a
        single ``y`` variable (where ``.values`` is the dict-like mapping method,
        not the array!) — or, depending on version, a DataArray directly. We
        normalise to the underlying DataArray, locate the date dimension (named
        ``date``, or whichever has length ``n``), and delegate the numeric
        reduction to the unit-tested helper.
        """
        try:
            import xarray as xr

            if isinstance(pp, xr.Dataset):
                pp = pp[list(pp.data_vars)[0]]
        except Exception:
            pass

        dims = list(getattr(pp, "dims", []))
        sizes = getattr(pp, "sizes", {}) or {}
        date_dim = None
        for d in dims:
            if str(d).lower() == "date":
                date_dim = d
                break
        if date_dim is None:
            for d in dims:
                if sizes.get(d) == n:
                    date_dim = d
                    break
        values = np.asarray(pp.values, dtype=float)
        date_axis = dims.index(date_dim) if date_dim is not None else values.ndim - 1
        mean, lower, upper = posterior_predictive_summary(values, date_axis)
        return mean[:n], lower[:n], upper[:n]

    def generate_response_curves(self, n_points: int = 25, max_multiplier: float = 2.0) -> dict:
        """Generate response curves from the fitted model's forward pass.

        Uses pymc-marketing's ``get_channel_contributions_forward_pass_grid``,
        which re-evaluates the *real* fitted adstock + saturation transforms
        across a multiplicative spend grid (0 .. ``max_multiplier`` x current
        spend). This replaces the previous hand-rolled exponential, so the
        curves — and the budget optimizer that consumes them — reflect the
        actual model rather than a fixed shape.

        Returns dict keyed by channel name with:
            spend_levels: list[float]
            predicted_contribution: list[float]
            current_spend: float
            current_contribution: float
        """
        if self.model is None or self._prepared_data is None:
            return {}

        grid = self.model.get_channel_contributions_forward_pass_grid(
            start=0.0, stop=max_multiplier, num=n_points
        )
        deltas = np.asarray(grid.coords["delta"].values, dtype=float)
        # (delta, channel) posterior-mean weekly contribution + credible band.
        mean_bdc, lower_bdc, upper_bdc = reduce_forward_pass_grid_with_bands(grid.values)

        curves = {}
        for i, ch in enumerate(self.model.channel_columns):
            if self._spend_data and ch in self._spend_data:
                mean_weekly_spend = float(np.mean(self._spend_data[ch]))
            else:
                mean_weekly_spend = float(np.mean(self._prepared_data.df[ch].values))
            curves[ch] = build_channel_response_curve(
                deltas,
                mean_bdc[:, i],
                mean_weekly_spend,
                lower_contribution=lower_bdc[:, i],
                upper_contribution=upper_bdc[:, i],
            )

        return curves

    def generate_adstock_decay_curves(self, max_weeks: int = 12) -> dict:
        """Generate adstock decay curve data for each channel.

        Returns dict keyed by channel with:
            weeks: list[int]
            decay_weights: list[float]
        """
        adstock_type = self.config.get("adstock_type", "geometric")
        curves = {}

        for result in self._extract_adstock_params():
            weeks = list(range(max_weeks))
            if adstock_type == "geometric" and result.alpha is not None:
                weights = [result.alpha ** w for w in weeks]
            elif adstock_type == "weibull" and result.shape is not None and result.scale is not None:
                from scipy.stats import weibull_min
                weights = [
                    float(1 - weibull_min.cdf(w, result.shape, scale=result.scale))
                    for w in weeks
                ]
            else:
                weights = [1.0] + [0.0] * (max_weeks - 1)

            # Normalize so first week = 1.0
            max_w = max(weights) if weights else 1.0
            if max_w > 0:
                weights = [w / max_w for w in weights]

            curves[result.channel] = {
                "weeks": weeks,
                "decay_weights": weights,
            }

        return curves

    def _fit_on_df(self, df: pd.DataFrame, draws: int, chains: int) -> "PyMCMMMEngine":
        """Build + fit a fresh engine on a cleaned df slice (inherits config).

        The slice is already cleaned (it comes from ``prepare_data``), so we set
        ``_prepared_data`` directly rather than re-running preprocessing. Inherits
        this engine's config — including any ``nuts_sampler`` — so validation fits
        sample on the same backend as the main fit.
        """
        data = self._prepared_data
        cfg = dict(self.config)
        cfg["n_samples"] = draws
        cfg["n_chains"] = chains
        sub = PyMCMMMEngine(cfg)
        sub._prepared_data = PreparedData(
            df=df.reset_index(drop=True),
            media_columns=data.media_columns,
            control_columns=data.control_columns,
            target_column=data.target_column,
            date_column=data.date_column,
        )
        sub._spend_data = {c: df[c].values.copy() for c in data.media_columns}
        sub.build_model(sub._prepared_data)
        sub.fit(sub._prepared_data)
        return sub

    def run_holdout_validation(
        self,
        holdout_weeks: int = 8,
        draws: int = 500,
        chains: int = 2,
        cross_validate: bool = False,
        cv_splits: int = 3,
    ):
        """Out-of-sample validation: refit on the head, forecast the tail.

        Trains a fresh model on all but the last ``holdout_weeks`` weeks and
        forecasts that tail (carrying adstock across the split), then reports the
        error on those unseen weeks. This is the gold-standard trust check — a
        flattering in-sample fit means nothing if the model can't forecast.
        Optionally runs expanding-window cross-validation for a more robust
        estimate. Returns an :class:`OOSValidation` (or raises if the series is
        too short to hold out).
        """
        from app.engine.types import CVFold, OOSValidation
        from app.engine.validation import (
            chronological_split_point,
            confidence_band_width,
            expanding_window_splits,
        )

        data = self._prepared_data
        df = data.df
        target = data.target_column
        n = len(df)

        split = chronological_split_point(n, holdout_weeks)
        train_df = df.iloc[:split]
        test_df = df.iloc[split:]

        sub = self._fit_on_df(train_df, draws, chains)

        # In-sample error from the SAME refit, for an honest overfitting contrast.
        pp_train = sub.model.sample_posterior_predictive(
            X_pred=train_df, extend_idata=False, combined=True, original_scale=True
        )
        train_pred, _, _ = sub._summarize_pp(pp_train, len(train_df))
        in_sample_mape = mape(train_df[target].values, train_pred)

        # Out-of-sample forecast of the holdout tail.
        pp_test = sub.model.sample_posterior_predictive(
            X_pred=test_df,
            extend_idata=False,
            combined=True,
            original_scale=True,
            include_last_observations=True,
        )
        test_pred, lo, hi = sub._summarize_pp(pp_test, len(test_df))
        actual = np.asarray(test_df[target].values, dtype=float)
        oos = mape(actual, test_pred)
        band = confidence_band_width(lo, hi, actual)
        status = "strong" if oos < 0.10 else ("acceptable" if oos < 0.15 else "weak")

        cv_folds: list = []
        cv_mean = None
        if cross_validate:
            for train_end, test_end in expanding_window_splits(
                n, n_splits=cv_splits, horizon=holdout_weeks
            ):
                fold_train = df.iloc[:train_end]
                fold_test = df.iloc[train_end:test_end]
                fold_sub = self._fit_on_df(fold_train, draws, chains)
                fold_pp = fold_sub.model.sample_posterior_predictive(
                    X_pred=fold_test,
                    extend_idata=False,
                    combined=True,
                    original_scale=True,
                    include_last_observations=True,
                )
                fold_pred, _, _ = fold_sub._summarize_pp(fold_pp, len(fold_test))
                fold_mape = mape(fold_test[target].values, fold_pred)
                cv_folds.append(
                    CVFold(
                        train_weeks=train_end,
                        horizon_weeks=test_end - train_end,
                        oos_mape=fold_mape,
                    )
                )
            if cv_folds:
                cv_mean = float(np.mean([f.oos_mape for f in cv_folds]))

        dates = test_df[data.date_column].dt.strftime("%Y-%m-%d").tolist()
        return OOSValidation(
            holdout_weeks=holdout_weeks,
            oos_mape=oos,
            in_sample_mape=in_sample_mape,
            status=status,
            band_width=band,
            dates=dates,
            actual=[float(v) for v in actual.tolist()],
            predicted=[float(v) for v in np.asarray(test_pred).tolist()],
            predicted_hdi_lower=[float(v) for v in np.asarray(lo).tolist()],
            predicted_hdi_upper=[float(v) for v in np.asarray(hi).tolist()],
            cv_folds=cv_folds,
            cv_mape_mean=cv_mean,
        )

    def serialize_model(self) -> bytes:
        """Serialize the fitted model for storage.

        SECURITY WARNING: Uses pickle serialization. NEVER deserialize
        model artifacts from untrusted sources. These files should only
        be loaded by trusted server-side code, never from user input.
        """
        buf = io.BytesIO()
        pickle.dump({
            "trace": self.trace,
            "config": self.config,
            "channel_columns": list(self.model.channel_columns) if self.model else [],
        }, buf)
        return buf.getvalue()

    def get_diagnostics(self) -> dict:
        diag = self._extract_diagnostics()
        return {
            "r_squared": diag.r_squared,
            "mape": diag.mape,
            "r_hat_max": diag.r_hat_max,
            "ess_min": diag.ess_min,
            "divergences": diag.divergences,
            "convergence_status": diag.convergence_status,
        }

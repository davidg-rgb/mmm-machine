from dataclasses import asdict, dataclass, field

import pandas as pd


@dataclass
class PreparedData:
    df: pd.DataFrame
    media_columns: list[str]
    control_columns: list[str]
    target_column: str
    date_column: str


@dataclass
class ChannelContribution:
    channel: str
    mean: float
    median: float
    hdi_3: float
    hdi_97: float
    share_of_total: float


@dataclass
class ChannelROAS:
    channel: str
    mean: float
    median: float
    hdi_3: float
    hdi_97: float
    # Average ROAS (total contribution / total spend at current level) and
    # MARGINAL ROAS (return on the next dollar = slope of the response curve at
    # current spend), both derived from the fitted response curve. Acting on
    # average ROAS overspends saturated channels; marginal is the decision metric.
    average: float = 0.0
    marginal: float = 0.0


@dataclass
class AdstockResult:
    channel: str
    type: str
    alpha: float | None = None
    shape: float | None = None
    scale: float | None = None
    mean_lag_weeks: float = 0.0


@dataclass
class SaturationResult:
    channel: str
    type: str
    lam: float | None = None
    k: float | None = None
    s: float | None = None
    saturation_pct: float = 0.0


@dataclass
class Diagnostics:
    r_squared: float
    mape: float
    r_hat_max: float
    ess_min: float
    divergences: int
    convergence_status: str


@dataclass
class DecompositionTS:
    dates: list[str]
    actual: list[float]
    predicted: list[float]
    predicted_hdi_lower: list[float]
    predicted_hdi_upper: list[float]
    base: list[float]
    channels: dict[str, list[float]] = field(default_factory=dict)


@dataclass
class ResponseCurvePoint:
    spend_levels: list[float]
    predicted_contribution: list[float]
    current_spend: float
    current_contribution: float


@dataclass
class CVFold:
    """One chronological cross-validation fold."""
    train_weeks: int
    horizon_weeks: int
    oos_mape: float


@dataclass
class OOSValidation:
    """Out-of-sample (holdout) validation result — the real trust metric.

    A model is refit on all but the last ``holdout_weeks`` weeks and asked to
    forecast that tail; ``oos_mape`` is the error on data the model never saw.
    In-sample MAPE (from the same refit) is reported alongside so overfitting is
    visible: a large gap (in-sample good, OOS poor) is the overfitting signature.
    """
    holdout_weeks: int
    oos_mape: float
    in_sample_mape: float
    status: str  # "strong" | "acceptable" | "weak"
    band_width: float
    dates: list[str] = field(default_factory=list)
    actual: list[float] = field(default_factory=list)
    predicted: list[float] = field(default_factory=list)
    predicted_hdi_lower: list[float] = field(default_factory=list)
    predicted_hdi_upper: list[float] = field(default_factory=list)
    cv_folds: list[CVFold] = field(default_factory=list)
    cv_mape_mean: float | None = None


@dataclass
class AppliedLiftTest:
    """One lift test as it was applied to the model, after time-decay weighting."""
    channel: str
    spend_change: float
    observed_lift: float
    age_weeks: float
    decay_weight: float
    effective_sigma: float


@dataclass
class CalibrationInfo:
    """Provenance of experiment calibration applied to this model.

    When lift/geo experiments are fed in, the model's channel coefficients are
    anchored to causal ground truth (not just correlation). This records which
    channels were calibrated so the UI can label their ROAS as experimentally
    validated rather than correlational.
    """
    n_tests: int
    calibrated_channels: list[str] = field(default_factory=list)
    half_life_weeks: float = 26.0
    applied_tests: list[AppliedLiftTest] = field(default_factory=list)


@dataclass
class EngineResults:
    diagnostics: Diagnostics
    base_sales_pct: float
    base_sales_weekly_mean: float
    channel_contributions: list[ChannelContribution]
    channel_roas: list[ChannelROAS]
    adstock_params: list[AdstockResult]
    saturation_params: list[SaturationResult]
    decomposition_ts: DecompositionTS
    summary_text: str = ""
    top_recommendation: str = ""
    response_curves: dict[str, ResponseCurvePoint] = field(default_factory=dict)
    adstock_decay_curves: dict = field(default_factory=dict)
    extraction_warnings: list[str] = field(default_factory=list)
    oos_validation: OOSValidation | None = None
    calibration: "CalibrationInfo | None" = None

    def to_dict(self) -> dict:
        """Serialize to a JSON-compatible dict. Handles nested dataclasses."""
        d = asdict(self)
        # asdict already recursively converts dataclasses to dicts.
        # Remove any non-serializable fields.
        return d

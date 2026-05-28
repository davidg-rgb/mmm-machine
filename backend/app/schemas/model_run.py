from pydantic import BaseModel, Field


class LiftTestInput(BaseModel):
    """A lift/geo experiment result, in marketer-friendly terms.

    Fed to the model as a calibration constraint that anchors the channel's
    response curve to measured causal truth. Older tests are down-weighted.
    """
    channel: str
    spend_change: float = Field(gt=0, description="Extra weekly spend applied during the test")
    observed_lift: float = Field(gt=0, description="Incremental outcome measured from that spend")
    lift_std: float | None = Field(default=None, ge=0, description="1 s.d. of the measured lift")
    lift_lower: float | None = Field(default=None, description="Lower bound of a 95% interval")
    lift_upper: float | None = Field(default=None, description="Upper bound of a 95% interval")
    test_spend: float | None = Field(default=None, ge=0, description="Baseline spend the test ran at")
    test_date: str | None = Field(default=None, description="ISO date the test ended (for decay)")


class ModelRunConfig(BaseModel):
    dataset_id: str
    name: str | None = None
    adstock_type: str = "geometric"
    saturation_type: str = "logistic"
    n_samples: int = 2000
    n_chains: int = 4
    target_accept: float = 0.9
    yearly_seasonality: int = 2
    mode: str = "quick"
    # Out-of-sample validation: weeks to hold out at the end (0 disables).
    holdout_weeks: int = Field(default=0, ge=0, le=26)
    cross_validate: bool = False
    # Experiment calibration.
    lift_tests: list[LiftTestInput] = Field(default_factory=list)
    calibration_half_life_weeks: float = Field(default=26.0, gt=0)


class ModelRunResponse(BaseModel):
    id: str
    workspace_id: str
    dataset_id: str
    name: str
    status: str
    progress: int
    config: dict
    results: dict | None
    error_message: str | None
    started_at: str | None
    completed_at: str | None
    created_at: str

    model_config = {"from_attributes": True}


class OptimizeBudgetRequest(BaseModel):
    total_budget: float = Field(gt=0, le=1e12)
    min_per_channel: dict[str, float] | None = None
    max_per_channel: dict[str, float] | None = None


class OptimizeBudgetResponse(BaseModel):
    allocations: dict[str, float]
    predicted_contributions: dict[str, float]
    total_predicted_contribution: float
    current_allocations: dict[str, float]
    current_contributions: dict[str, float]
    total_current_contribution: float
    improvement_pct: float


class ScenarioRequest(BaseModel):
    """Proposed weekly spend per channel for a what-if simulation.

    Channels omitted keep their current spend. Values are absolute weekly spend.
    """
    allocations: dict[str, float] = Field(default_factory=dict)


class ProgressEvent(BaseModel):
    status: str
    progress: int
    message: str
    stage: str
    eta_seconds: int | None = None

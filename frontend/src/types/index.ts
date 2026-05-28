// Re-export shared types for frontend usage
// These mirror the shared/types/api-contracts.ts

export interface User {
  id: string;
  email: string;
  full_name: string;
  role: "admin" | "member" | "viewer";
  workspace_id: string;
  created_at: string;
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}

export interface Dataset {
  id: string;
  workspace_id: string;
  filename: string;
  row_count: number | null;
  date_range_start: string | null;
  date_range_end: string | null;
  frequency: string;
  column_mapping: ColumnMapping | null;
  validation_report: ValidationReport | null;
  status: "uploaded" | "validated" | "validation_error";
  created_at: string;
}

export interface ColumnMapping {
  date_column: string;
  target_column: string;
  media_columns: Record<string, { channel_name: string; spend_type: string }>;
  control_columns: string[];
}

export interface ValidationReport {
  is_valid: boolean;
  errors: ValidationItem[];
  warnings: ValidationItem[];
  suggestions: ValidationItem[];
  data_summary: DataSummary;
  data_readiness?: DataReadiness;
}

export interface DataReadiness {
  score: number;
  grade: "Ready" | "Usable" | "Weak" | "Not ready";
  factors: ReadinessFactor[];
}

export interface ReadinessFactor {
  name: string;
  status: "good" | "warning" | "critical";
  earned: number;
  max_points: number;
  message: string;
  detail?: string;
}

export interface ValidationItem {
  code: string;
  message: string;
  column?: string;
  severity: "error" | "warning" | "suggestion";
}

export interface DataSummary {
  row_count: number;
  date_range_start: string;
  date_range_end: string;
  frequency: string;
  media_channel_count: number;
  control_variable_count: number;
  total_media_spend: number;
  avg_target_value: number;
}

export interface ModelRun {
  id: string;
  workspace_id: string;
  dataset_id: string;
  name: string;
  status: ModelRunStatus;
  progress: number;
  config: ModelRunConfig;
  results: ModelResults | null;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export type ModelRunStatus =
  | "queued"
  | "preprocessing"
  | "fitting"
  | "postprocessing"
  | "completed"
  | "failed";

export interface ModelRunConfig {
  dataset_id: string;
  name?: string;
  adstock_type: "geometric" | "weibull";
  saturation_type: "logistic" | "hill";
  n_samples: number;
  n_chains: number;
  target_accept: number;
  yearly_seasonality: number;
  mode: "quick" | "full";
  holdout_weeks?: number;
  cross_validate?: boolean;
  lift_tests?: LiftTestInput[];
  calibration_half_life_weeks?: number;
}

export interface LiftTestInput {
  channel: string;
  spend_change: number;
  observed_lift: number;
  lift_std?: number | null;
  lift_lower?: number | null;
  lift_upper?: number | null;
  test_spend?: number | null;
  test_date?: string | null;
}

export interface ModelResults {
  diagnostics: {
    r_squared: number;
    mape: number;
    r_hat_max: number;
    ess_min: number;
    divergences: number;
    convergence_status: "good" | "acceptable" | "poor";
  };
  base_sales: {
    weekly_mean: number;
    share_of_total: number;
  };
  channel_results: ChannelResult[];
  decomposition_ts: {
    dates: string[];
    actual: number[];
    predicted: number[];
    predicted_hdi_lower: number[];
    predicted_hdi_upper: number[];
    base: number[];
    channels: Record<string, number[]>;
  };
  summary_text: string;
  top_recommendation: string;
  response_curves: Record<string, ResponseCurve>;
  adstock_decay_curves: Record<string, AdstockDecayCurve>;
  /** Non-fatal problems hit while extracting results (degraded outputs). */
  extraction_warnings?: string[];
  oos_validation?: OOSValidation | null;
  calibration?: Calibration | null;
}

export interface OOSValidation {
  holdout_weeks: number;
  oos_mape: number;
  in_sample_mape: number;
  status: "strong" | "acceptable" | "weak";
  band_width: number;
  dates: string[];
  actual: number[];
  predicted: number[];
  predicted_hdi_lower: number[];
  predicted_hdi_upper: number[];
  cv_folds: { train_weeks: number; horizon_weeks: number; oos_mape: number }[];
  cv_mape_mean: number | null;
}

export interface Calibration {
  n_tests: number;
  calibrated_channels: string[];
  half_life_weeks: number;
  applied_tests: AppliedLiftTest[];
}

export interface AppliedLiftTest {
  channel: string;
  spend_change: number;
  observed_lift: number;
  age_weeks: number;
  decay_weight: number;
  effective_sigma: number;
}

export interface ChannelResult {
  channel: string;
  contribution_share: number;
  weekly_contribution_mean: number;
  roas: {
    mean: number;
    median: number;
    hdi_3: number;
    hdi_97: number;
    average?: number;
    marginal?: number;
  };
  calibrated?: boolean;
  adstock_params: {
    type: string;
    alpha?: number;
    shape?: number;
    scale?: number;
    mean_lag_weeks: number;
  };
  saturation_params: {
    type: string;
    lam?: number;
    k?: number;
    s?: number;
  };
  saturation_pct: number;
  recommendation: string;
}

export interface ResponseCurve {
  spend_levels: number[];
  predicted_contribution: number[];
  current_spend: number;
  current_contribution: number;
  predicted_contribution_lower?: number[];
  predicted_contribution_upper?: number[];
  current_contribution_lower?: number;
  current_contribution_upper?: number;
}

export interface ScenarioChannelPoint {
  channel: string;
  spend: number;
  predicted_contribution: number;
  predicted_contribution_lower: number;
  predicted_contribution_upper: number;
  marginal_roas: number;
  average_roas: number;
  extrapolated: boolean;
}

export interface ScenarioResult {
  channels: ScenarioChannelPoint[];
  current_channels: ScenarioChannelPoint[];
  total_contribution: number;
  total_contribution_lower: number;
  total_contribution_upper: number;
  current_total_contribution: number;
  current_total_contribution_lower: number;
  current_total_contribution_upper: number;
  predicted_total_revenue: number;
  current_total_revenue: number;
  base_weekly_mean: number;
  total_scenario_spend: number;
  total_current_spend: number;
  delta_contribution: number;
  delta_pct: number;
  any_extrapolated: boolean;
}

export interface AdstockDecayCurve {
  weeks: number[];
  decay_weights: number[];
}

export interface ProgressEvent {
  status: ModelRunStatus;
  progress: number;
  message: string;
  stage: string;
  eta_seconds?: number;
}

export interface Invitation {
  id: string;
  email: string | null;
  role: string;
  status: "pending" | "accepted" | "expired";
  invited_by: string;
  expires_at: string;
  created_at: string;
}

export interface InviteResponse {
  id: string;
  token: string;
  invite_url: string;
  role: string;
  expires_at: string;
}

export interface InviteInfo {
  workspace_name: string;
  role: string;
  email: string | null;
  expires_at: string;
}

import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import OutOfSampleCard from "../components/results/OutOfSampleCard";
import CalibrationCard from "../components/results/CalibrationCard";
import type { OOSValidation, Calibration } from "../types";

const oos: OOSValidation = {
  holdout_weeks: 8,
  oos_mape: 0.082,
  in_sample_mape: 0.061,
  status: "strong",
  band_width: 0.12,
  dates: ["2024-11-04", "2024-11-11", "2024-11-18", "2024-11-25"],
  actual: [50000, 51000, 49000, 52000],
  predicted: [49500, 50500, 49500, 51000],
  predicted_hdi_lower: [47000, 48000, 47000, 48500],
  predicted_hdi_upper: [52000, 53000, 52000, 53500],
  cv_folds: [
    { train_weeks: 80, horizon_weeks: 8, oos_mape: 0.09 },
    { train_weeks: 88, horizon_weeks: 8, oos_mape: 0.08 },
  ],
  cv_mape_mean: 0.085,
};

const overfitOos: OOSValidation = {
  ...oos,
  oos_mape: 0.28,
  in_sample_mape: 0.05,
  status: "weak",
};

const calibration: Calibration = {
  n_tests: 2,
  calibrated_channels: ["tv_spend", "search_spend"],
  half_life_weeks: 26,
  applied_tests: [
    { channel: "tv_spend", spend_change: 10000, observed_lift: 25000, age_weeks: 0, decay_weight: 1.0, effective_sigma: 5000 },
    { channel: "search_spend", spend_change: 5000, observed_lift: 9000, age_weeks: 26, decay_weight: 0.5, effective_sigma: 4500 },
  ],
};

describe("OutOfSampleCard", () => {
  it("shows the out-of-sample MAPE and status", () => {
    render(<OutOfSampleCard oos={oos} />);
    expect(screen.getByText("Strong")).toBeInTheDocument();
    expect(screen.getByText("8.2%")).toBeInTheDocument(); // oos mape
    expect(screen.getByText("6.1%")).toBeInTheDocument(); // in-sample mape
  });

  it("warns about overfitting when in-sample fits far better than holdout", () => {
    render(<OutOfSampleCard oos={overfitOos} />);
    expect(screen.getByText(/overfitting/i)).toBeInTheDocument();
  });

  it("renders cross-validation folds", () => {
    render(<OutOfSampleCard oos={oos} />);
    expect(screen.getByText(/cross-validation/i)).toBeInTheDocument();
    expect(screen.getByText(/mean OOS-MAPE 8\.5%/)).toBeInTheDocument();
  });
});

describe("CalibrationCard", () => {
  it("lists calibrated channels and applied tests", () => {
    render(<CalibrationCard calibration={calibration} />);
    expect(screen.getByText(/2 experiments anchored/i)).toBeInTheDocument();
    // Channel badges (formatted)
    expect(screen.getAllByText("Tv Spend").length).toBeGreaterThan(0);
    // Decay weights surface as percentages
    expect(screen.getByText("100%")).toBeInTheDocument();
    expect(screen.getByText("50%")).toBeInTheDocument();
  });
});

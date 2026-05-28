import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import ScenarioSimulator from "../components/results/ScenarioSimulator";
import type { ModelResults, ScenarioResult } from "../types";

vi.mock("../lib/plotly", () => ({ default: () => <div data-testid="plotly-chart" /> }));

const mockSimulate = vi.fn();
vi.mock("../services/api", () => ({
  simulateScenario: (...args: unknown[]) => mockSimulate(...args),
}));

function curve(current: number, slope: number) {
  const deltas = [0, 0.5, 1, 1.5, 2];
  return {
    spend_levels: deltas.map((d) => d * current),
    predicted_contribution: deltas.map((d) => d * current * slope),
    predicted_contribution_lower: deltas.map((d) => d * current * slope * 0.8),
    predicted_contribution_upper: deltas.map((d) => d * current * slope * 1.2),
    current_spend: current,
    current_contribution: current * slope,
  };
}

const results = {
  response_curves: {
    tv_spend: curve(1000, 1.5),
    search_spend: curve(800, 0.8),
  },
  base_sales: { weekly_mean: 50000, share_of_total: 0.6 },
} as unknown as ModelResults;

const mockResult: ScenarioResult = {
  channels: [
    {
      channel: "tv_spend",
      spend: 1500,
      predicted_contribution: 2250,
      predicted_contribution_lower: 1800,
      predicted_contribution_upper: 2700,
      marginal_roas: 1.5,
      average_roas: 1.5,
      extrapolated: false,
    },
  ],
  current_channels: [
    {
      channel: "tv_spend",
      spend: 1000,
      predicted_contribution: 1500,
      predicted_contribution_lower: 1200,
      predicted_contribution_upper: 1800,
      marginal_roas: 1.5,
      average_roas: 1.5,
      extrapolated: false,
    },
  ],
  total_contribution: 2250,
  total_contribution_lower: 1800,
  total_contribution_upper: 2700,
  current_total_contribution: 1500,
  current_total_contribution_lower: 1200,
  current_total_contribution_upper: 1800,
  predicted_total_revenue: 52250,
  current_total_revenue: 51500,
  base_weekly_mean: 50000,
  total_scenario_spend: 2300,
  total_current_spend: 1800,
  delta_contribution: 750,
  delta_pct: 50,
  any_extrapolated: false,
};

describe("ScenarioSimulator", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSimulate.mockResolvedValue(mockResult);
  });

  it("renders a spend slider per channel", () => {
    render(<ScenarioSimulator runId="run_1" results={results} />);
    const sliders = screen.getAllByRole("slider");
    expect(sliders).toHaveLength(2);
  });

  it("calls the scenario API (debounced) and shows predicted revenue", async () => {
    render(<ScenarioSimulator runId="run_1" results={results} />);
    await waitFor(() => expect(mockSimulate).toHaveBeenCalledWith("run_1", expect.any(Object)));
    // Predicted weekly revenue from the mocked result ($52.3k compact).
    await waitFor(() => expect(screen.getByText(/\$52\.3k/)).toBeInTheDocument());
  });

  it("re-simulates when a slider changes", async () => {
    render(<ScenarioSimulator runId="run_1" results={results} />);
    await waitFor(() => expect(mockSimulate).toHaveBeenCalled());
    mockSimulate.mockClear();
    const slider = screen.getAllByRole("slider")[0]!;
    fireEvent.change(slider, { target: { value: "1500" } });
    await waitFor(() => expect(mockSimulate).toHaveBeenCalled());
  });
});

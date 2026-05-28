"""Tests for the what-if scenario simulator (pure, numpy only)."""

import numpy as np
import pytest

from app.services.scenario_simulator import simulate_scenario


def _curve(current_spend, slope=1.0, n=21, stop_mult=2.0, band=0.0):
    deltas = np.linspace(0, stop_mult, n)
    spend = (deltas * current_spend).tolist()
    contrib = (deltas * current_spend * slope).tolist()
    curve = {
        "spend_levels": spend,
        "predicted_contribution": contrib,
        "current_spend": current_spend,
        "current_contribution": float(np.interp(current_spend, spend, contrib)),
    }
    if band:
        curve["predicted_contribution_lower"] = [c - band for c in contrib]
        curve["predicted_contribution_upper"] = [c + band for c in contrib]
    return curve


class TestSimulateScenario:
    def test_shifting_to_higher_slope_channel_raises_contribution(self):
        curves = {
            "a": _curve(1000.0, slope=0.5),   # low return
            "b": _curve(1000.0, slope=2.0),   # high return
        }
        # Move 500 from a to b
        res = simulate_scenario(curves, {"a": 500.0, "b": 1500.0})
        assert res["delta_contribution"] > 0
        assert res["total_scenario_spend"] == pytest.approx(2000.0)
        assert res["total_current_spend"] == pytest.approx(2000.0)

    def test_current_allocation_zero_delta(self):
        curves = {"a": _curve(1000.0, slope=1.0), "b": _curve(800.0, slope=1.0)}
        res = simulate_scenario(curves, {})  # omitted -> current
        assert res["delta_contribution"] == pytest.approx(0.0, abs=1e-6)
        assert res["delta_pct"] == pytest.approx(0.0, abs=1e-6)

    def test_uncertainty_band_present_when_curve_has_band(self):
        curves = {"a": _curve(1000.0, slope=1.0, band=50.0)}
        res = simulate_scenario(curves, {"a": 1000.0})
        assert res["total_contribution_upper"] > res["total_contribution"]
        assert res["total_contribution"] > res["total_contribution_lower"]

    def test_band_collapses_without_band_data(self):
        curves = {"a": _curve(1000.0, slope=1.0)}
        res = simulate_scenario(curves, {"a": 1000.0})
        assert res["total_contribution_lower"] == pytest.approx(res["total_contribution"])
        assert res["total_contribution_upper"] == pytest.approx(res["total_contribution"])

    def test_extrapolation_flagged_beyond_grid(self):
        curves = {"a": _curve(1000.0, slope=1.0)}  # grid maxes at 2000
        res = simulate_scenario(curves, {"a": 5000.0})
        assert res["any_extrapolated"] is True
        assert res["channels"][0]["extrapolated"] is True

    def test_predicted_total_revenue_includes_base(self):
        curves = {"a": _curve(1000.0, slope=1.0)}
        res = simulate_scenario(curves, {"a": 1000.0}, base_weekly_mean=5000.0)
        assert res["predicted_total_revenue"] == pytest.approx(
            5000.0 + res["total_contribution"]
        )

    def test_empty_curves_raises(self):
        with pytest.raises(ValueError):
            simulate_scenario({}, {"a": 1.0})

"""What-if scenario simulation over the fitted response curves.

Lets a user ask "what happens to revenue if I move $X from A to B?" and get a
predicted outcome *with an uncertainty band* — the no-code stakeholder front end
that is MixModel's whole reason to exist. It reads the same fitted response
curves the budget optimiser uses, so the simulator and the optimiser can never
disagree about what the model believes.

Pure and dependency-light (numpy interpolation over stored curves), so it is
instant per request — no model reload — and fully unit-tested.
"""

from __future__ import annotations

import numpy as np

from app.engine.curves import average_roas, marginal_roas_from_curve


def _interp(x: float, xs, ys) -> float:
    xs = np.asarray(xs, dtype=float)
    ys = np.asarray(ys, dtype=float)
    if xs.size == 0:
        return 0.0
    return float(np.interp(x, xs, ys))


def _channel_point(curve: dict, spend: float) -> dict:
    """Predicted contribution (mean + band) and ROAS at a given spend level."""
    spend_levels = curve.get("spend_levels", [])
    mean_curve = curve.get("predicted_contribution", [])
    mean = _interp(spend, spend_levels, mean_curve)

    has_band = (
        "predicted_contribution_lower" in curve
        and "predicted_contribution_upper" in curve
    )
    if has_band:
        lower = _interp(spend, spend_levels, curve["predicted_contribution_lower"])
        upper = _interp(spend, spend_levels, curve["predicted_contribution_upper"])
    else:
        lower = upper = mean

    max_spend = float(spend_levels[-1]) if len(spend_levels) else 0.0
    return {
        "spend": float(spend),
        "predicted_contribution": mean,
        "predicted_contribution_lower": lower,
        "predicted_contribution_upper": upper,
        "marginal_roas": marginal_roas_from_curve(spend_levels, mean_curve, spend),
        "average_roas": average_roas(mean, spend),
        # Beyond the observed 0–2x spend grid the saturation curve is
        # extrapolated and unreliable (the half-saturation point is
        # unidentifiable outside observed spend) — flag it so the UI can warn.
        "extrapolated": spend > max_spend + 1e-9,
    }


def _combine_band(points: list[dict]) -> tuple[float, float, float]:
    """Sum channel contributions; combine bands in quadrature for the total.

    Channel coefficients are estimated largely independently, so adding their
    uncertainties in quadrature (rather than linearly) is the right first-order
    approximation for the portfolio band — honest without pretending to model the
    full joint posterior.
    """
    mean = float(sum(p["predicted_contribution"] for p in points))
    lower_half = float(
        np.sqrt(
            sum(
                (p["predicted_contribution"] - p["predicted_contribution_lower"]) ** 2
                for p in points
            )
        )
    )
    upper_half = float(
        np.sqrt(
            sum(
                (p["predicted_contribution_upper"] - p["predicted_contribution"]) ** 2
                for p in points
            )
        )
    )
    return mean, mean - lower_half, mean + upper_half


def simulate_scenario(
    response_curves: dict,
    allocations: dict[str, float],
    base_weekly_mean: float = 0.0,
) -> dict:
    """Predict the outcome of a what-if spend allocation.

    Args:
        response_curves: the fitted curves from the model results (keyed by
            channel, each with ``spend_levels`` / ``predicted_contribution`` and
            optionally the ``*_lower`` / ``*_upper`` band).
        allocations: proposed weekly spend per channel. Channels omitted keep
            their current spend.
        base_weekly_mean: baseline (non-media) weekly revenue, added to the
            marketing contribution to give a predicted total.

    Returns the per-channel and portfolio predicted contribution (mean + band),
    predicted total revenue, and the delta versus the current allocation.
    """
    if not response_curves:
        raise ValueError("no response curves available for simulation")

    channels = sorted(response_curves.keys())

    scenario_points = []
    current_points = []
    any_extrapolated = False
    for ch in channels:
        curve = response_curves[ch]
        current_spend = float(curve.get("current_spend", 0.0))
        new_spend = float(allocations.get(ch, current_spend))
        sp = _channel_point(curve, new_spend)
        sp["channel"] = ch
        cp = _channel_point(curve, current_spend)
        cp["channel"] = ch
        scenario_points.append(sp)
        current_points.append(cp)
        any_extrapolated = any_extrapolated or sp["extrapolated"]

    s_mean, s_lo, s_hi = _combine_band(scenario_points)
    c_mean, c_lo, c_hi = _combine_band(current_points)

    total_scenario_spend = float(sum(p["spend"] for p in scenario_points))
    total_current_spend = float(sum(p["spend"] for p in current_points))

    delta_contribution = s_mean - c_mean
    delta_pct = (delta_contribution / c_mean * 100.0) if c_mean > 0 else 0.0

    return {
        "channels": scenario_points,
        "current_channels": current_points,
        "total_contribution": s_mean,
        "total_contribution_lower": s_lo,
        "total_contribution_upper": s_hi,
        "current_total_contribution": c_mean,
        "current_total_contribution_lower": c_lo,
        "current_total_contribution_upper": c_hi,
        "predicted_total_revenue": float(base_weekly_mean) + s_mean,
        "current_total_revenue": float(base_weekly_mean) + c_mean,
        "base_weekly_mean": float(base_weekly_mean),
        "total_scenario_spend": total_scenario_spend,
        "total_current_spend": total_current_spend,
        "delta_contribution": delta_contribution,
        "delta_pct": delta_pct,
        "any_extrapolated": any_extrapolated,
    }

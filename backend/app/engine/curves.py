"""Pure helpers for channel response curves and saturation metrics.

These functions take plain numpy arrays so they can be unit-tested without a
fitted PyMC model. The engine feeds them the output of pymc-marketing's
``get_channel_contributions_forward_pass_grid`` — the *real* fitted
adstock + saturation forward pass evaluated across a multiplicative spend grid —
rather than any hand-rolled curve shape.
"""

from __future__ import annotations

import numpy as np


def build_channel_response_curve(
    deltas: np.ndarray,
    mean_contribution: np.ndarray,
    mean_weekly_spend: float,
    lower_contribution: np.ndarray | None = None,
    upper_contribution: np.ndarray | None = None,
) -> dict:
    """Assemble one channel's response curve from a multiplicative spend grid.

    Args:
        deltas: spend multipliers (e.g. ``linspace(0, 2, n)``); ``1.0`` is the
            channel's current average spend.
        mean_contribution: model-predicted mean weekly contribution at each
            delta (already reduced over chain/draw/date), same length as ``deltas``.
        mean_weekly_spend: the channel's current average weekly spend.
        lower_contribution / upper_contribution: optional posterior credible band
            (e.g. 3rd / 97th percentile) of weekly contribution at each delta. When
            supplied, the curve carries an uncertainty band — the basis for the
            confidence ribbon on response curves and the scenario simulator.

    Returns a dict with absolute ``spend_levels`` (delta x current spend), the
    ``predicted_contribution`` curve, and the current operating point. When a band
    is supplied, ``predicted_contribution_lower/upper`` and the matching
    ``current_contribution_lower/upper`` are included too.
    """
    deltas = np.asarray(deltas, dtype=float)
    contrib = np.asarray(mean_contribution, dtype=float)
    spend = float(mean_weekly_spend)

    spend_levels = (deltas * spend).tolist()
    current_contribution = float(np.interp(1.0, deltas, contrib)) if deltas.size else 0.0

    curve = {
        "spend_levels": spend_levels,
        "predicted_contribution": [float(v) for v in contrib.tolist()],
        "current_spend": spend,
        "current_contribution": current_contribution,
    }

    if lower_contribution is not None and upper_contribution is not None:
        lo = np.asarray(lower_contribution, dtype=float)
        hi = np.asarray(upper_contribution, dtype=float)
        curve["predicted_contribution_lower"] = [float(v) for v in lo.tolist()]
        curve["predicted_contribution_upper"] = [float(v) for v in hi.tolist()]
        curve["current_contribution_lower"] = (
            float(np.interp(1.0, deltas, lo)) if deltas.size else 0.0
        )
        curve["current_contribution_upper"] = (
            float(np.interp(1.0, deltas, hi)) if deltas.size else 0.0
        )

    return curve


def marginal_roas_from_curve(
    spend_levels,
    contributions,
    current_spend: float,
) -> float:
    """Marginal ROAS at current spend: the slope of the response curve there.

    This is the return on the *next* dollar — ``d(contribution)/d(spend)`` at the
    current operating point — as opposed to *average* ROAS (total contribution /
    total spend). The distinction is the single most expensive mistake in budget
    allocation: a channel with a healthy 5:1 average ROAS can have a marginal ROAS
    below 1:1 once saturated, so the next dollar there is wasted. Optimisation and
    "where should the next dollar go" must use this, never the average.

    Returns the local slope (incremental revenue per incremental dollar). ``0.0``
    if it cannot be estimated (too few points, non-positive spend).
    """
    x = np.asarray(spend_levels, dtype=float)
    y = np.asarray(contributions, dtype=float)

    if x.size < 3 or current_spend <= 0:
        return 0.0

    order = np.argsort(x)
    x, y = x[order], y[order]

    h = max(0.05 * current_spend, (x.max() - x.min()) / (2 * x.size))
    lo = max(0.0, current_spend - h)
    hi = current_spend + h
    return max(0.0, _slope_between(x, y, lo, hi))


def average_roas(current_contribution: float, current_spend: float) -> float:
    """Average ROAS: total contribution per dollar at the current spend level."""
    if current_spend <= 0:
        return 0.0
    return float(current_contribution) / float(current_spend)


def _slope_between(x: np.ndarray, y: np.ndarray, a: float, b: float) -> float:
    """Average slope of the curve between spend levels ``a`` and ``b``."""
    if b <= a:
        return 0.0
    ya = float(np.interp(a, x, y))
    yb = float(np.interp(b, x, y))
    return (yb - ya) / (b - a)


def saturation_pct_from_curve(
    spend_levels,
    contributions,
    current_spend: float,
) -> float:
    """Estimate how saturated a channel is at its current spend, in ``[0, 1]``.

    Defined as ``1 - (marginal return at current spend / marginal return near
    zero spend)``:

    * ``0.0`` — still in the linear regime: the next dollar returns about as
      much as the first dollar (lots of room to grow).
    * ``->1.0`` — the response curve has flattened: extra spend returns almost
      nothing (diminishing returns / saturated).

    This is a property of the *fitted saturation curve*, not of how variable the
    channel's spend happened to be over time.
    """
    x = np.asarray(spend_levels, dtype=float)
    y = np.asarray(contributions, dtype=float)

    if x.size < 3 or current_spend <= 0:
        return 0.0

    order = np.argsort(x)
    x, y = x[order], y[order]

    # Marginal return near the origin (first quarter of current spend).
    slope_low = _slope_between(x, y, 0.0, 0.25 * current_spend)
    if slope_low <= 0:
        return 0.0

    # Marginal return in a small window around current spend.
    h = 0.1 * current_spend
    slope_cur = _slope_between(x, y, max(0.0, current_spend - h), current_spend + h)

    sat = 1.0 - max(0.0, slope_cur) / slope_low
    return float(min(1.0, max(0.0, sat)))


def r_squared(actual, predicted) -> float:
    """Coefficient of determination from actual vs predicted (1 = perfect).

    ``1 - SS_res / SS_tot`` against the posterior-predictive mean. Computed
    directly here rather than via ``arviz.r2_score`` because that needs a
    ``posterior_predictive`` group in the InferenceData which the MMM trace does
    not carry at extraction time — left to arviz it silently returned 0.0, so the
    UI's "Model Confidence" always read as unreliable. Clamped to ``[0, 1]`` (a
    model worse than the mean reports 0, not a confusing negative).
    """
    a = np.asarray(actual, dtype=float)
    p = np.asarray(predicted, dtype=float)
    n = min(a.size, p.size)
    a, p = a[:n], p[:n]
    if n == 0:
        return 0.0
    ss_tot = float(np.sum((a - a.mean()) ** 2))
    if ss_tot <= 0:
        return 0.0
    ss_res = float(np.sum((a - p) ** 2))
    return float(min(1.0, max(0.0, 1.0 - ss_res / ss_tot)))


def mape(actual, predicted) -> float:
    """Mean absolute percentage error as a fraction (0.0 = perfect, 0.1 = 10%).

    Computed only over weeks where ``actual != 0`` to avoid divide-by-zero.
    Returns ``0.0`` if there are no usable weeks.
    """
    a = np.asarray(actual, dtype=float)
    p = np.asarray(predicted, dtype=float)
    n = min(a.size, p.size)
    a, p = a[:n], p[:n]
    mask = a != 0
    if not mask.any():
        return 0.0
    return float(np.mean(np.abs((a[mask] - p[mask]) / a[mask])))


def reduce_forward_pass_grid(grid_values: np.ndarray) -> np.ndarray:
    """Reduce a forward-pass grid to mean weekly contribution per (delta, channel).

    ``grid_values`` has dims ``(delta, chain, draw, date, channel)`` (the shape
    returned by pymc-marketing's ``get_channel_contributions_forward_pass_grid``).
    Returns a ``(delta, channel)`` array of posterior-mean weekly contributions.
    """
    arr = np.asarray(grid_values, dtype=float)
    if arr.ndim != 5:
        raise ValueError(
            f"expected a 5-D (delta, chain, draw, date, channel) grid, got shape {arr.shape}"
        )
    # Mean over chain, draw, date -> (delta, channel)
    return arr.mean(axis=(1, 2, 3))


def reduce_forward_pass_grid_with_bands(
    grid_values: np.ndarray,
    lower_pct: float = 3.0,
    upper_pct: float = 97.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Reduce a forward-pass grid to (mean, lower, upper) weekly contribution.

    Like :func:`reduce_forward_pass_grid` but also returns a posterior credible
    band. For each spend multiplier and channel we first average over weeks
    (``date``) within every posterior sample, then take the mean and the
    ``[lower_pct, upper_pct]`` percentiles across samples ``(chain, draw)``. The
    result is three ``(delta, channel)`` arrays: the expected response curve and
    the uncertainty ribbon around it.

    ``grid_values`` has dims ``(delta, chain, draw, date, channel)``.
    """
    arr = np.asarray(grid_values, dtype=float)
    if arr.ndim != 5:
        raise ValueError(
            f"expected a 5-D (delta, chain, draw, date, channel) grid, got shape {arr.shape}"
        )
    # Mean over weeks first -> (delta, chain, draw, channel): each posterior
    # sample's mean weekly contribution at that spend level.
    per_sample = arr.mean(axis=3)
    # Collapse chain+draw into one sample axis -> (delta, sample, channel).
    d, c, dr, ch = per_sample.shape
    per_sample = per_sample.reshape(d, c * dr, ch)
    mean = per_sample.mean(axis=1)
    lower = np.percentile(per_sample, lower_pct, axis=1)
    upper = np.percentile(per_sample, upper_pct, axis=1)
    return mean, lower, upper

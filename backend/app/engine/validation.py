"""Pure helpers for out-of-sample validation and posterior-predictive reduction.

These functions take plain numpy arrays / scalars so they can be unit-tested
without a fitted PyMC model. The engine feeds them the output of
pymc-marketing's ``sample_posterior_predictive`` (a posterior-predictive draw
array) and the chronological train/holdout geometry.

Why this exists: goodness-of-fit on the training data is *not* validation — a
model can memorise noise and report a flattering in-sample MAPE. The trust
metric is **out-of-sample** error: fit on all but the last few weeks, forecast
the tail, and compare to what actually happened. These helpers keep that split
honest (always chronological, never random) and reduce the posterior-predictive
draws to a mean + credible band.
"""

from __future__ import annotations

import numpy as np


def chronological_split_point(n_weeks: int, holdout_weeks: int) -> int:
    """Index that splits a series into train ``[:point]`` and holdout ``[point:]``.

    The split is always at the *end* of the series (the holdout is the most
    recent weeks) so validation mimics forecasting the future, never
    interpolating a random gap. Raises if the holdout would leave too little
    training data to fit a seasonal MMM.
    """
    if holdout_weeks <= 0:
        raise ValueError("holdout_weeks must be positive")
    point = n_weeks - holdout_weeks
    if point < 26:
        raise ValueError(
            f"holdout of {holdout_weeks}w leaves only {point} training weeks; "
            "need at least 26 to fit a model with seasonality"
        )
    return point


def expanding_window_splits(
    n_weeks: int,
    n_splits: int = 3,
    horizon: int = 8,
    min_train: int = 52,
) -> list[tuple[int, int]]:
    """Chronological (expanding-window) cross-validation folds.

    Returns a list of ``(train_end, test_end)`` index pairs. Fold *i* trains on
    ``[0:train_end]`` and tests on ``[train_end:test_end]`` (``test_end -
    train_end == horizon``). Successive folds grow the training window while
    sliding the test window forward — the time-series analogue of k-fold that
    never leaks the future into the past.

    Folds that cannot satisfy ``min_train`` are dropped; an empty list means the
    series is too short to cross-validate at this horizon.
    """
    if horizon <= 0:
        raise ValueError("horizon must be positive")
    if n_splits <= 0:
        raise ValueError("n_splits must be positive")

    # The last fold tests the final ``horizon`` weeks; earlier folds step back
    # one horizon at a time.
    splits: list[tuple[int, int]] = []
    last_test_end = n_weeks
    for _ in range(n_splits):
        test_end = last_test_end
        train_end = test_end - horizon
        if train_end < min_train:
            break
        splits.append((train_end, test_end))
        last_test_end = train_end
    splits.reverse()
    return splits


def posterior_predictive_summary(
    pp_values: np.ndarray,
    date_axis: int,
    lower_pct: float = 3.0,
    upper_pct: float = 97.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Reduce a posterior-predictive draw array to (mean, lower, upper) per date.

    ``pp_values`` is an N-D array of posterior-predictive draws with one axis
    (``date_axis``) indexing the weeks and every other axis indexing posterior
    samples (chain/draw, possibly stacked). Returns three 1-D arrays of length
    ``n_dates``: the posterior-predictive mean and the ``[lower_pct, upper_pct]``
    credible band.

    Pulled out as a pure function because the exact dim layout pymc-marketing
    returns (e.g. ``(date, sample)`` vs ``(sample, date)``) is easy to get
    wrong, and getting it wrong silently degrades the fit chart to a flat line.
    """
    arr = np.asarray(pp_values, dtype=float)
    if arr.ndim < 1:
        raise ValueError("pp_values must have at least one dimension")
    n_dims = arr.ndim
    if not (-n_dims <= date_axis < n_dims):
        raise ValueError(f"date_axis {date_axis} out of range for {n_dims}-D array")

    reduce_axes = tuple(a for a in range(n_dims) if a % n_dims != date_axis % n_dims)
    if not reduce_axes:
        # Only the date axis exists — nothing to reduce over.
        flat = arr.reshape(-1)
        return flat, flat.copy(), flat.copy()

    mean = arr.mean(axis=reduce_axes)
    lower = np.percentile(arr, lower_pct, axis=reduce_axes)
    upper = np.percentile(arr, upper_pct, axis=reduce_axes)
    return mean, lower, upper


def confidence_band_width(lower: np.ndarray, upper: np.ndarray, actual: np.ndarray) -> float:
    """Mean credible-band half-width as a fraction of the actual level.

    A compact "how uncertain is the forecast" scalar for the UI: 0.10 means the
    97%–3% band spans roughly ±10% of the typical weekly value.
    """
    lo = np.asarray(lower, dtype=float)
    hi = np.asarray(upper, dtype=float)
    a = np.asarray(actual, dtype=float)
    n = min(lo.size, hi.size, a.size)
    if n == 0:
        return 0.0
    level = np.mean(np.abs(a[:n]))
    if level == 0:
        return 0.0
    return float(np.mean(hi[:n] - lo[:n]) / (2 * level))

"""Tests for the pure out-of-sample validation helpers (numpy only)."""

import numpy as np
import pytest

from app.engine.validation import (
    chronological_split_point,
    confidence_band_width,
    expanding_window_splits,
    posterior_predictive_summary,
)


class TestChronologicalSplitPoint:
    def test_basic_split(self):
        assert chronological_split_point(104, 8) == 96

    def test_rejects_nonpositive_holdout(self):
        with pytest.raises(ValueError):
            chronological_split_point(104, 0)

    def test_rejects_too_little_training_data(self):
        # 30 weeks with a 8-week holdout leaves 22 train weeks (< 26 floor)
        with pytest.raises(ValueError):
            chronological_split_point(30, 8)


class TestExpandingWindowSplits:
    def test_three_folds_expanding(self):
        splits = expanding_window_splits(104, n_splits=3, horizon=8, min_train=52)
        assert splits == [(80, 88), (88, 96), (96, 104)]
        # Train windows grow; test windows are contiguous and forward-moving.
        for train_end, test_end in splits:
            assert test_end - train_end == 8
            assert train_end >= 52

    def test_drops_folds_that_violate_min_train(self):
        # Only room for the final fold before min_train bites.
        splits = expanding_window_splits(64, n_splits=3, horizon=8, min_train=52)
        assert splits == [(56, 64)]

    def test_empty_when_series_too_short(self):
        assert expanding_window_splits(50, n_splits=3, horizon=8, min_train=52) == []

    def test_rejects_bad_args(self):
        with pytest.raises(ValueError):
            expanding_window_splits(104, horizon=0)
        with pytest.raises(ValueError):
            expanding_window_splits(104, n_splits=0)


class TestPosteriorPredictiveSummary:
    def test_reduces_sample_axes_date_last(self):
        per_date = np.array([90.0, 100.0, 118.0, 140.0])
        # (chain=2, draw=3, date=4)
        arr = np.broadcast_to(per_date, (2, 3, 4)).copy()
        mean, lo, hi = posterior_predictive_summary(arr, date_axis=2)
        np.testing.assert_allclose(mean, per_date)
        np.testing.assert_allclose(lo, per_date)  # no spread -> band collapses
        np.testing.assert_allclose(hi, per_date)

    def test_reduces_sample_axes_date_first(self):
        per_date = np.array([10.0, 20.0, 30.0])
        # (date=3, sample=5)
        arr = np.repeat(per_date[:, None], 5, axis=1)
        mean, lo, hi = posterior_predictive_summary(arr, date_axis=0)
        np.testing.assert_allclose(mean, per_date)

    def test_band_widens_with_spread(self):
        rng = np.random.default_rng(0)
        # date=2, sample=2000; date 0 tight, date 1 wide
        arr = np.stack(
            [rng.normal(100, 1, 2000), rng.normal(100, 20, 2000)], axis=0
        )
        mean, lo, hi = posterior_predictive_summary(arr, date_axis=0)
        assert (hi[1] - lo[1]) > 5 * (hi[0] - lo[0])

    def test_negative_axis_index(self):
        per_date = np.array([5.0, 6.0])
        arr = np.broadcast_to(per_date, (4, 2)).copy()
        mean, _, _ = posterior_predictive_summary(arr, date_axis=-1)
        np.testing.assert_allclose(mean, per_date)

    def test_rejects_out_of_range_axis(self):
        with pytest.raises(ValueError):
            posterior_predictive_summary(np.zeros((2, 3)), date_axis=5)


class TestConfidenceBandWidth:
    def test_fraction_of_level(self):
        actual = np.array([100.0, 100.0])
        lower = np.array([90.0, 90.0])
        upper = np.array([110.0, 110.0])
        # half-width 10 / level 100 = 0.1
        assert confidence_band_width(lower, upper, actual) == pytest.approx(0.1)

    def test_zero_level_returns_zero(self):
        assert confidence_band_width([0.0], [0.0], [0.0]) == 0.0

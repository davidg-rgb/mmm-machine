"""Tests for the pure response-curve / saturation / MAPE helpers.

These run without pymc-marketing (numpy only), so they lock in the engine math
that the live integration test would otherwise be the only guard for.
"""

import numpy as np
import pytest

from app.engine.curves import (
    average_roas,
    build_channel_response_curve,
    mape,
    marginal_roas_from_curve,
    r_squared,
    reduce_forward_pass_grid,
    reduce_forward_pass_grid_with_bands,
    saturation_pct_from_curve,
)


class TestBuildChannelResponseCurve:
    def test_spend_levels_scale_by_current_spend(self):
        curve = build_channel_response_curve(
            deltas=[0.0, 1.0, 2.0],
            mean_contribution=[0.0, 100.0, 150.0],
            mean_weekly_spend=1000.0,
        )
        assert curve["spend_levels"] == [0.0, 1000.0, 2000.0]
        assert curve["predicted_contribution"] == [0.0, 100.0, 150.0]
        assert curve["current_spend"] == 1000.0

    def test_current_contribution_interpolated_at_delta_one(self):
        # delta=1.0 falls between grid points -> interpolate
        curve = build_channel_response_curve(
            deltas=[0.0, 0.5, 1.5],
            mean_contribution=[0.0, 50.0, 150.0],
            mean_weekly_spend=2000.0,
        )
        # at delta 1.0, halfway between (0.5, 50) and (1.5, 150) -> 100
        assert curve["current_contribution"] == pytest.approx(100.0)

    def test_zero_spend_channel(self):
        curve = build_channel_response_curve(
            deltas=[0.0, 1.0, 2.0],
            mean_contribution=[0.0, 0.0, 0.0],
            mean_weekly_spend=0.0,
        )
        assert curve["current_spend"] == 0.0
        assert curve["spend_levels"] == [0.0, 0.0, 0.0]


class TestSaturationPctFromCurve:
    def _grid(self, current_spend, fn, n=25, stop_mult=2.0):
        x = np.linspace(0, stop_mult * current_spend, n)
        y = fn(x)
        return x, y

    def test_linear_curve_is_unsaturated(self):
        # y = 3x -> constant marginal return -> ~0% saturated
        x, y = self._grid(1000.0, lambda s: 3.0 * s)
        assert saturation_pct_from_curve(x, y, 1000.0) == pytest.approx(0.0, abs=0.02)

    def test_concave_curve_is_partially_saturated(self):
        # sqrt curve: marginal return falls off -> between 0 and 1
        x, y = self._grid(1000.0, lambda s: np.sqrt(s))
        sat = saturation_pct_from_curve(x, y, 1000.0)
        assert 0.0 < sat < 1.0

    def test_flattened_curve_is_highly_saturated(self):
        # Logistic-style curve that has plateaued well before current spend.
        def logistic(s):
            return 1000.0 / (1.0 + np.exp(-0.02 * (s - 100.0)))

        x, y = self._grid(1000.0, logistic)
        sat = saturation_pct_from_curve(x, y, 1000.0)
        assert sat > 0.8

    def test_higher_spend_is_more_saturated(self):
        # Same curve, two operating points: further along => more saturated.
        def logistic(s):
            return 1000.0 / (1.0 + np.exp(-0.005 * (s - 400.0)))

        x = np.linspace(0, 2000, 40)
        y = logistic(x)
        low = saturation_pct_from_curve(x, y, 200.0)
        high = saturation_pct_from_curve(x, y, 1500.0)
        assert high > low

    def test_zero_or_negative_spend_returns_zero(self):
        x = np.linspace(0, 100, 25)
        y = np.sqrt(x)
        assert saturation_pct_from_curve(x, y, 0.0) == 0.0
        assert saturation_pct_from_curve(x, y, -5.0) == 0.0

    def test_too_few_points_returns_zero(self):
        assert saturation_pct_from_curve([0, 1], [0, 1], 1.0) == 0.0

    def test_result_always_in_unit_interval(self):
        x, y = self._grid(500.0, lambda s: np.log1p(s))
        sat = saturation_pct_from_curve(x, y, 500.0)
        assert 0.0 <= sat <= 1.0


class TestReduceForwardPassGrid:
    def test_reduces_to_delta_channel_means(self):
        rng = np.random.default_rng(0)
        # (delta=3, chain=2, draw=4, date=5, channel=2)
        grid = rng.normal(size=(3, 2, 4, 5, 2))
        reduced = reduce_forward_pass_grid(grid)
        assert reduced.shape == (3, 2)
        expected = grid.mean(axis=(1, 2, 3))
        np.testing.assert_allclose(reduced, expected)

    def test_rejects_wrong_dimensions(self):
        with pytest.raises(ValueError):
            reduce_forward_pass_grid(np.zeros((3, 2)))


class TestBuildCurveWithBands:
    def test_band_keys_present_and_interpolated(self):
        curve = build_channel_response_curve(
            deltas=[0.0, 0.5, 1.5],
            mean_contribution=[0.0, 50.0, 150.0],
            mean_weekly_spend=2000.0,
            lower_contribution=[0.0, 40.0, 120.0],
            upper_contribution=[0.0, 60.0, 180.0],
        )
        assert curve["predicted_contribution_lower"] == [0.0, 40.0, 120.0]
        assert curve["predicted_contribution_upper"] == [0.0, 60.0, 180.0]
        # at delta 1.0: lower halfway (40,120)->80, upper (60,180)->120
        assert curve["current_contribution_lower"] == pytest.approx(80.0)
        assert curve["current_contribution_upper"] == pytest.approx(120.0)

    def test_no_band_when_not_supplied(self):
        curve = build_channel_response_curve([0.0, 1.0, 2.0], [0.0, 1.0, 2.0], 100.0)
        assert "predicted_contribution_lower" not in curve


class TestMarginalRoas:
    def test_linear_curve_marginal_equals_slope(self):
        # contribution = 3 * spend -> marginal ROAS = 3 everywhere
        x = np.linspace(0, 2000, 25)
        y = 3.0 * x
        assert marginal_roas_from_curve(x, y, 1000.0) == pytest.approx(3.0, rel=0.02)

    def test_saturated_curve_marginal_below_average(self):
        # sqrt curve: marginal return < average return once past the origin
        x = np.linspace(0, 2000, 50)
        y = 100.0 * np.sqrt(x)
        cur = 1000.0
        marg = marginal_roas_from_curve(x, y, cur)
        avg = average_roas(float(np.interp(cur, x, y)), cur)
        assert 0 < marg < avg

    def test_non_positive_spend_returns_zero(self):
        x = np.linspace(0, 100, 25)
        y = np.sqrt(x)
        assert marginal_roas_from_curve(x, y, 0.0) == 0.0

    def test_average_roas_basic(self):
        assert average_roas(500.0, 1000.0) == pytest.approx(0.5)
        assert average_roas(500.0, 0.0) == 0.0


class TestReduceForwardPassGridWithBands:
    def test_bands_bracket_mean_and_shape(self):
        rng = np.random.default_rng(1)
        grid = rng.normal(loc=10.0, scale=2.0, size=(3, 2, 50, 5, 2))
        mean, lo, hi = reduce_forward_pass_grid_with_bands(grid)
        assert mean.shape == lo.shape == hi.shape == (3, 2)
        assert np.all(lo <= mean + 1e-9)
        assert np.all(mean <= hi + 1e-9)

    def test_mean_matches_plain_reducer(self):
        rng = np.random.default_rng(2)
        grid = rng.normal(size=(4, 2, 8, 6, 3))
        mean, _, _ = reduce_forward_pass_grid_with_bands(grid)
        np.testing.assert_allclose(mean, reduce_forward_pass_grid(grid), rtol=1e-10)

    def test_rejects_wrong_dimensions(self):
        with pytest.raises(ValueError):
            reduce_forward_pass_grid_with_bands(np.zeros((3, 2)))


class TestRSquared:
    def test_perfect_fit_is_one(self):
        assert r_squared([1.0, 2.0, 3.0, 4.0], [1.0, 2.0, 3.0, 4.0]) == pytest.approx(1.0)

    def test_predicting_the_mean_is_zero(self):
        actual = [1.0, 2.0, 3.0, 4.0]
        mean = sum(actual) / len(actual)
        assert r_squared(actual, [mean] * 4) == pytest.approx(0.0)

    def test_worse_than_mean_clamped_to_zero(self):
        # Wildly wrong predictions -> negative raw R², clamped to 0.
        assert r_squared([1.0, 2.0, 3.0], [100.0, -50.0, 80.0]) == 0.0

    def test_partial_fit_between_zero_and_one(self):
        r2 = r_squared([10.0, 12.0, 9.0, 11.0], [10.5, 11.5, 9.5, 10.5])
        assert 0.0 < r2 < 1.0

    def test_constant_actual_returns_zero(self):
        assert r_squared([5.0, 5.0, 5.0], [5.0, 5.0, 5.0]) == 0.0


class TestMape:
    def test_basic(self):
        assert mape([100.0, 100.0], [110.0, 90.0]) == pytest.approx(0.1)

    def test_perfect_fit_is_zero(self):
        assert mape([100.0, 200.0], [100.0, 200.0]) == 0.0

    def test_all_zero_actual_returns_zero(self):
        assert mape([0.0, 0.0], [5.0, -5.0]) == 0.0

    def test_skips_zero_actual_weeks(self):
        # second week ignored (actual 0); first week error is 10%
        assert mape([100.0, 0.0], [90.0, 999.0]) == pytest.approx(0.1)

    def test_length_mismatch_truncates(self):
        assert mape([100.0, 100.0, 100.0], [110.0, 90.0]) == pytest.approx(0.1)

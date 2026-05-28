"""Tests for the pure lift-test calibration helpers (no pymc needed)."""

import pytest

from app.engine.calibration import (
    build_lift_test_frame,
    decay_weight,
    effective_sigma,
    normalise_lift_test,
)


class TestDecayWeight:
    def test_today_is_full_weight(self):
        assert decay_weight(0.0, 26.0) == pytest.approx(1.0)

    def test_half_life_is_half_weight(self):
        assert decay_weight(26.0, 26.0) == pytest.approx(0.5)

    def test_older_is_less(self):
        assert decay_weight(52.0, 26.0) == pytest.approx(0.25)

    def test_negative_age_clamped(self):
        assert decay_weight(-10.0, 26.0) == pytest.approx(1.0)

    def test_rejects_bad_half_life(self):
        with pytest.raises(ValueError):
            decay_weight(10.0, 0.0)


class TestEffectiveSigma:
    def test_full_weight_keeps_sigma(self):
        assert effective_sigma(100.0, 1.0) == pytest.approx(100.0)

    def test_low_weight_inflates_sigma(self):
        # weaker (older) test -> larger sigma -> looser constraint
        assert effective_sigma(100.0, 0.5) == pytest.approx(200.0)

    def test_zero_weight_clamped_not_infinite(self):
        val = effective_sigma(100.0, 0.0)
        assert val == pytest.approx(100.0 / 1e-3)


class TestNormaliseLiftTest:
    def test_interval_to_sigma(self):
        spec = normalise_lift_test(
            {"channel": "tv", "spend_change": 1000, "observed_lift": 5000,
             "lift_lower": 4000, "lift_upper": 6000},
            reference_date="2024-12-30",
            current_spend={"tv": 800},
        )
        # 95% interval width 2000 -> sigma ~ 2000/(2*1.96) ~ 510
        assert spec.lift_std == pytest.approx(510.2, abs=2.0)
        assert spec.test_spend == 800  # defaulted to current spend

    def test_default_sigma_is_quarter_of_lift(self):
        spec = normalise_lift_test(
            {"channel": "tv", "spend_change": 1000, "observed_lift": 4000},
            reference_date="2024-12-30",
            current_spend={"tv": 800},
        )
        assert spec.lift_std == pytest.approx(1000.0)

    def test_age_from_test_date(self):
        spec = normalise_lift_test(
            {"channel": "tv", "spend_change": 1000, "observed_lift": 4000,
             "test_date": "2024-06-30"},
            reference_date="2024-12-29",  # ~26 weeks later
            current_spend={"tv": 800},
        )
        assert spec.age_weeks == pytest.approx(26.0, abs=0.3)

    def test_rejects_nonpositive_lift_or_spend(self):
        with pytest.raises(ValueError):
            normalise_lift_test(
                {"channel": "tv", "spend_change": -1, "observed_lift": 100},
                reference_date="2024-12-30", current_spend={},
            )
        with pytest.raises(ValueError):
            normalise_lift_test(
                {"channel": "tv", "spend_change": 100, "observed_lift": 0},
                reference_date="2024-12-30", current_spend={},
            )


class TestBuildLiftTestFrame:
    def test_frame_columns_and_decay_applied(self):
        df, applied = build_lift_test_frame(
            [
                {"channel": "tv", "spend_change": 1000, "observed_lift": 5000, "lift_std": 500},
                {"channel": "search", "spend_change": 500, "observed_lift": 2000,
                 "lift_std": 200, "test_date": "2024-06-30"},
            ],
            reference_date="2024-12-29",
            current_spend={"tv": 800, "search": 400},
            half_life_weeks=26.0,
            valid_channels=["tv", "search", "meta"],
        )
        assert list(df.columns) == ["channel", "x", "delta_x", "delta_y", "sigma"]
        assert len(df) == 2
        # Fresh tv test: sigma ~ unchanged. Older search test: sigma inflated.
        tv = df[df.channel == "tv"].iloc[0]
        search = df[df.channel == "search"].iloc[0]
        assert tv["sigma"] == pytest.approx(500.0, rel=0.01)
        assert search["sigma"] > 200.0 * 1.5  # ~26wk old -> ~2x inflation
        assert applied[0]["decay_weight"] == pytest.approx(1.0, abs=0.01)
        assert applied[1]["decay_weight"] < 0.6

    def test_unknown_channel_rejected(self):
        with pytest.raises(ValueError):
            build_lift_test_frame(
                [{"channel": "nope", "spend_change": 1, "observed_lift": 1}],
                reference_date="2024-12-30",
                current_spend={},
                valid_channels=["tv"],
            )

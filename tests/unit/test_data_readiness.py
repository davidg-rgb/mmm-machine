"""Tests for the data-readiness scoring service."""

import numpy as np
import pandas as pd
import pytest

from app.services.data_readiness import compute_readiness


def _dataset(n_weeks=104, n_channels=5, flat_channel=False, collinear=False,
             with_controls=True, seed=0):
    rng = np.random.default_rng(seed)
    dates = pd.date_range("2022-01-03", periods=n_weeks, freq="W-MON")
    df = pd.DataFrame({"week": dates, "revenue": rng.normal(50000, 5000, n_weeks)})
    chans = [f"ch{i}" for i in range(n_channels)]
    for i, c in enumerate(chans):
        if flat_channel and i == 0:
            df[c] = np.full(n_weeks, 1000.0)  # zero variation
        else:
            df[c] = rng.lognormal(8, 0.5, n_weeks)
    if collinear and n_channels >= 2:
        df[chans[1]] = df[chans[0]] * 1.01 + rng.normal(0, 1, n_weeks)
    controls = []
    if with_controls:
        df["holiday_flag"] = rng.binomial(1, 0.1, n_weeks).astype(float)
        controls = ["holiday_flag"]
    mapping = {
        "date_column": "week",
        "target_column": "revenue",
        "media_columns": {c: {} for c in chans},
        "control_columns": controls,
    }
    return df, mapping


class TestComputeReadiness:
    def test_strong_dataset_scores_high(self):
        df, mapping = _dataset()
        r = compute_readiness(df, mapping)
        assert r["score"] >= 80
        assert r["grade"] == "Ready"
        assert len(r["factors"]) == 6

    def test_short_history_penalised(self):
        long_df, m = _dataset(n_weeks=104)
        short_df, _ = _dataset(n_weeks=40)
        long_r = compute_readiness(long_df, m)
        short_r = compute_readiness(short_df, m)
        assert short_r["score"] < long_r["score"]
        hist = next(f for f in short_r["factors"] if f["name"] == "History length")
        assert hist["status"] == "critical"

    def test_flat_channel_dings_spend_variation(self):
        df, mapping = _dataset(flat_channel=True)
        r = compute_readiness(df, mapping)
        sv = next(f for f in r["factors"] if f["name"] == "Spend variation")
        assert sv["status"] == "warning"
        assert sv["earned"] < sv["max_points"]

    def test_collinear_channels_flagged(self):
        df, mapping = _dataset(collinear=True)
        r = compute_readiness(df, mapping)
        mc = next(f for f in r["factors"] if f["name"] == "Multicollinearity")
        assert mc["status"] in ("warning", "critical")

    def test_missing_controls_flagged(self):
        df, mapping = _dataset(with_controls=False)
        r = compute_readiness(df, mapping)
        ctrl = next(f for f in r["factors"] if f["name"] == "Control variables")
        assert ctrl["status"] == "warning"

    def test_score_bounded_0_100(self):
        df, mapping = _dataset(n_weeks=20, n_channels=1, with_controls=False)
        r = compute_readiness(df, mapping)
        assert 0 <= r["score"] <= 100

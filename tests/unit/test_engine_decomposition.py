"""Tests for PyMCMMMEngine._build_decomposition_ts.

These do NOT require pymc-marketing: the fitted model is replaced by a small
fake that returns a known posterior predictive. They lock in the fix that the
headline "predicted" series is the posterior-predictive MEAN (real model error),
not the additive reconstruction (which equals actual by construction).
"""

import numpy as np
import pandas as pd

from app.engine.pymc_engine import PyMCMMMEngine
from app.engine.types import PreparedData


class _FakeDataArray:
    """Stand-in for the xarray.DataArray that pymc-marketing 0.10 returns.

    ``sample_posterior_predictive`` returns a DataArray of draws with named dims
    (one of them ``date``), not an InferenceData group — this fake mirrors that
    so the engine's dim-finding + reduction is exercised exactly as in prod.
    """

    def __init__(self, values, dims):
        self.values = np.asarray(values, dtype=float)
        self.dims = tuple(dims)
        self.sizes = {d: self.values.shape[i] for i, d in enumerate(self.dims)}


class _FakeModel:
    """Minimal stand-in for a fitted pymc-marketing MMM."""

    def __init__(self, channel_columns, pp_values=None, pp_dims=None, raise_pp=False):
        self.channel_columns = channel_columns
        self._pp_values = pp_values
        self._pp_dims = pp_dims or ("chain", "draw", "date")
        self._raise_pp = raise_pp

    def sample_posterior_predictive(self, *args, **kwargs):
        if self._raise_pp:
            raise RuntimeError("posterior predictive unavailable")
        return _FakeDataArray(self._pp_values, self._pp_dims)


def _make_engine(pp_values=None, pp_dims=None, raise_pp=False):
    engine = PyMCMMMEngine({})
    dates = pd.date_range("2024-01-01", periods=4, freq="W")
    df = pd.DataFrame(
        {
            "week": dates,
            "y": [100.0, 110.0, 120.0, 130.0],
            "a": [1.0, 1.0, 1.0, 1.0],
            "b": [1.0, 1.0, 1.0, 1.0],
        }
    )
    engine._prepared_data = PreparedData(
        df=df,
        media_columns=["a", "b"],
        control_columns=[],
        target_column="y",
        date_column="week",
    )
    engine.model = _FakeModel(["a", "b"], pp_values=pp_values, pp_dims=pp_dims, raise_pp=raise_pp)
    return engine


def _contributions():
    # shape (samples=6, time=4, channels=2): channel a=10/wk, b=5/wk
    arr = np.zeros((6, 4, 2))
    arr[:, :, 0] = 10.0
    arr[:, :, 1] = 5.0
    return arr


class TestDecompositionPredicted:
    def test_predicted_is_posterior_predictive_mean_not_actual(self):
        # PP mean per date deliberately differs from actual [100,110,120,130]
        per_date = np.array([90.0, 100.0, 118.0, 140.0])
        pp_values = np.broadcast_to(per_date, (2, 3, 4)).copy()  # (chain, draw, date)
        engine = _make_engine(pp_values=pp_values)

        ts = engine._build_decomposition_ts(_contributions(), {"a": 10.0, "b": 5.0}, 85.0)

        assert ts.actual == [100.0, 110.0, 120.0, 130.0]
        assert ts.predicted == [90.0, 100.0, 118.0, 140.0]
        # The core regression guard: predictions must not equal actual.
        assert ts.predicted != ts.actual
        # Base = actual - channel contributions (15/wk), clipped >= 0.
        assert ts.base == [85.0, 95.0, 105.0, 115.0]
        # Healthy path adds no warning.
        assert engine._extraction_warnings == []

    def test_date_axis_found_regardless_of_dim_order(self):
        # pymc-marketing may return (date, sample) or (sample, date); the engine
        # must locate the date dim by name and reduce the rest either way.
        per_date = np.array([90.0, 100.0, 118.0, 140.0])
        pp_values = np.broadcast_to(per_date, (6, 4)).copy()  # (sample, date)
        engine = _make_engine(pp_values=pp_values, pp_dims=("sample", "date"))

        ts = engine._build_decomposition_ts(_contributions(), {"a": 10.0, "b": 5.0}, 85.0)

        assert ts.predicted == [90.0, 100.0, 118.0, 140.0]
        assert ts.predicted != ts.actual

    def test_falls_back_to_reconstruction_and_warns_when_pp_unavailable(self):
        engine = _make_engine(raise_pp=True)

        ts = engine._build_decomposition_ts(_contributions(), {"a": 10.0, "b": 5.0}, 85.0)

        # Fallback reconstruction equals actual by construction.
        assert ts.predicted == ts.actual
        assert len(engine._extraction_warnings) == 1
        assert "posterior predictive" in engine._extraction_warnings[0].lower()

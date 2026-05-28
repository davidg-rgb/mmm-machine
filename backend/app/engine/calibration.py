"""Pure helpers for experiment (lift-test) calibration.

MMM alone shows correlation; experiments supply causation. A geo holdout or
conversion-lift study measures the *incremental* effect of a spend change, and
feeding that into the model as a constraint "shrinks" the fitted response curve
toward causal ground truth for the tested channel — while leaving honest
uncertainty on the untested ones.

Two practitioner refinements live here:

* **Time-windowed weighting via decay.** An experiment is only ground truth for
  the market as it was when it ran. Older tests should count for less, because
  audiences, creative and competition drift. We implement this by *inflating the
  measurement's sigma* with age: a half-life of ``H`` weeks means a test from
  ``H`` weeks ago constrains the model half as tightly as a fresh one.

* **A user-friendly input shape.** Marketers know "we spent $X more and saw $Y
  more revenue, give or take" — not pymc-marketing's ``(x, delta_x, delta_y,
  sigma)`` quadruple. We translate the former into the latter.

These functions are pure (dicts + numbers in, DataFrame + records out) so the
decay maths and the column mapping are unit-tested without a fitted model.
"""

from __future__ import annotations

import math
from dataclasses import dataclass


@dataclass
class LiftTestSpec:
    """A lift test in marketer-friendly terms (validated, normalised)."""
    channel: str
    spend_change: float       # delta_x: extra spend applied during the test
    observed_lift: float      # delta_y: incremental outcome measured
    lift_std: float           # sigma of the measured lift (1 s.d.)
    test_spend: float         # x: baseline spend level the test ran at
    age_weeks: float          # how long ago the test ended (weeks)


def decay_weight(age_weeks: float, half_life_weeks: float) -> float:
    """Exponential time-decay weight in ``(0, 1]``.

    ``1.0`` for a test run today; ``0.5`` at exactly one half-life; approaching
    ``0`` for very old tests. Anchored to a half-life because that is how
    marketers reason about how fast a result goes stale ("a year-old test is
    worth about half").
    """
    if half_life_weeks <= 0:
        raise ValueError("half_life_weeks must be positive")
    age = max(0.0, float(age_weeks))
    return float(math.exp(-math.log(2.0) * age / half_life_weeks))


def effective_sigma(lift_std: float, weight: float) -> float:
    """Inflate a measurement's sigma by its (inverse) decay weight.

    A lower weight ⇒ larger effective sigma ⇒ a looser constraint on the model,
    which is exactly how an aged-out experiment should behave. ``weight`` near 0
    yields a very large sigma (effectively ignored) rather than infinity, so the
    likelihood term stays numerically well-behaved.
    """
    s = abs(float(lift_std))
    if s <= 0:
        s = 1e-6
    w = max(float(weight), 1e-3)
    return s / w


def normalise_lift_test(
    raw: dict,
    reference_date,
    current_spend: dict[str, float],
) -> LiftTestSpec:
    """Turn one user-supplied lift test into a validated :class:`LiftTestSpec`.

    ``raw`` keys: ``channel`` (required), ``spend_change`` (required),
    ``observed_lift`` (required), optional ``lift_std`` **or**
    ``lift_lower``/``lift_upper`` (a 95% interval, converted to sigma), optional
    ``test_spend`` (defaults to the channel's current mean spend), optional
    ``test_date`` (ISO ``YYYY-MM-DD``; defaults to ``reference_date`` ⇒ no decay).

    ``reference_date`` is the last week in the dataset (decay is measured back
    from "now" in model time, not wall-clock).
    """
    import pandas as pd

    channel = raw["channel"]
    spend_change = float(raw["spend_change"])
    observed_lift = float(raw["observed_lift"])

    if spend_change <= 0:
        raise ValueError(f"lift test for '{channel}': spend_change must be positive")
    if observed_lift <= 0:
        raise ValueError(
            f"lift test for '{channel}': observed_lift must be positive "
            "(the default Gamma calibration models incremental gains)"
        )

    # Uncertainty: explicit sigma, else from a 95% interval, else 25% of lift.
    if raw.get("lift_std") is not None:
        lift_std = abs(float(raw["lift_std"]))
    elif raw.get("lift_lower") is not None and raw.get("lift_upper") is not None:
        lo = float(raw["lift_lower"])
        hi = float(raw["lift_upper"])
        lift_std = abs(hi - lo) / (2 * 1.959963985)
    else:
        lift_std = 0.25 * observed_lift
    if lift_std <= 0:
        lift_std = 0.25 * observed_lift or 1e-6

    test_spend = raw.get("test_spend")
    if test_spend is None:
        test_spend = current_spend.get(channel, 0.0)
    test_spend = float(test_spend)

    test_date = raw.get("test_date")
    if test_date:
        ref = pd.to_datetime(reference_date)
        td = pd.to_datetime(test_date)
        age_weeks = max(0.0, (ref - td).days / 7.0)
    else:
        age_weeks = 0.0

    return LiftTestSpec(
        channel=channel,
        spend_change=spend_change,
        observed_lift=observed_lift,
        lift_std=lift_std,
        test_spend=test_spend,
        age_weeks=age_weeks,
    )


def build_lift_test_frame(
    raw_tests: list[dict],
    reference_date,
    current_spend: dict[str, float],
    half_life_weeks: float = 26.0,
    valid_channels: list[str] | None = None,
):
    """Build the pymc-marketing lift-test DataFrame + applied-test provenance.

    Returns ``(df, applied)`` where ``df`` has the columns
    ``add_lift_test_measurements`` expects — ``channel, x, delta_x, delta_y,
    sigma`` — with ``sigma`` already inflated by each test's time-decay weight,
    and ``applied`` is a list of dicts describing what was applied (for the
    :class:`CalibrationInfo` surfaced to the UI).

    Raises ``ValueError`` for malformed tests; skips tests whose channel is not
    in ``valid_channels`` (when provided) so a typo can't silently mis-calibrate.
    """
    import pandas as pd

    rows = []
    applied = []
    for raw in raw_tests:
        spec = normalise_lift_test(raw, reference_date, current_spend)
        if valid_channels is not None and spec.channel not in valid_channels:
            raise ValueError(
                f"lift test references unknown channel '{spec.channel}'"
            )
        w = decay_weight(spec.age_weeks, half_life_weeks)
        sigma = effective_sigma(spec.lift_std, w)
        rows.append(
            {
                "channel": spec.channel,
                "x": spec.test_spend,
                "delta_x": spec.spend_change,
                "delta_y": spec.observed_lift,
                "sigma": sigma,
            }
        )
        applied.append(
            {
                "channel": spec.channel,
                "spend_change": spec.spend_change,
                "observed_lift": spec.observed_lift,
                "age_weeks": round(spec.age_weeks, 1),
                "decay_weight": round(w, 3),
                "effective_sigma": sigma,
            }
        )

    df = pd.DataFrame(rows, columns=["channel", "x", "delta_x", "delta_y", "sigma"])
    return df, applied

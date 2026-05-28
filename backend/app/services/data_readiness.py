"""Data-readiness scoring for an MMM dataset.

MMM is "garbage in, garbage out" more than almost any model: the data decides
most of the outcome before a single sample is drawn. The validator already says
*is this loadable* (errors) and *watch out* (warnings). This goes further and
answers the question a marketer actually has — **"is my data good enough to
trust the model, and what would make it better?"** — as a single 0–100 score
broken into the factors that drive MMM quality, each with a concrete nudge.

Pure (DataFrame + mapping in, dict out) so the scoring is unit-tested directly.
"""

from __future__ import annotations

import numpy as np
import pandas as pd


def _grade(score: float) -> str:
    if score >= 80:
        return "Ready"
    if score >= 60:
        return "Usable"
    if score >= 40:
        return "Weak"
    return "Not ready"


def _factor(name, status, earned, max_points, message, detail=""):
    return {
        "name": name,
        "status": status,  # good | warning | critical
        "earned": round(float(earned), 1),
        "max_points": max_points,
        "message": message,
        "detail": detail,
    }


def compute_readiness(df: pd.DataFrame, mapping: dict) -> dict:
    """Score a dataset's MMM-readiness out of 100, factor by factor.

    Factors (weights): history length (30), weekly frequency (10), channel count
    (15), spend variation (20), multicollinearity (15), controls present (10).
    Returns ``{score, grade, factors[]}``; ``factors`` is ordered by weight so the
    UI leads with what matters most.
    """
    date_col = mapping.get("date_column")
    media_cols = [c for c in mapping.get("media_columns", {}).keys() if c in df.columns]
    control_cols = [c for c in mapping.get("control_columns", []) if c in df.columns]
    n = len(df)

    factors = []

    # --- History length (30) — 104+ weeks is the comfort zone, 52 the floor. ---
    if n >= 104:
        factors.append(_factor(
            "History length", "good", 30, 30,
            f"{n} weeks — 2+ years, the comfort zone for separating seasonality from media.",
        ))
    elif n >= 78:
        earned = 18 + 12 * (n - 78) / (104 - 78)
        factors.append(_factor(
            "History length", "warning", earned, 30,
            f"{n} weeks. Aim for 104+ (2 years) so yearly seasonality is well-identified.",
            detail=f"Add ~{104 - n} more weeks to reach the 2-year comfort zone.",
        ))
    elif n >= 52:
        earned = 8 + 10 * (n - 52) / (78 - 52)
        factors.append(_factor(
            "History length", "warning", earned, 30,
            f"Only {n} weeks (~1 year). Usable, but 104+ weeks gives far more stable estimates.",
            detail=f"Add ~{104 - n} more weeks to reach 2 years.",
        ))
    else:
        factors.append(_factor(
            "History length", "critical", max(0.0, 8 * n / 52), 30,
            f"Only {n} weeks. Below ~1 year the model can't separate seasonality from media.",
            detail="At least 52 weeks are required; 104+ recommended.",
        ))

    # --- Weekly frequency (10) ---
    freq_pts, freq = _frequency_points(df, date_col)
    if freq == "weekly":
        factors.append(_factor("Weekly frequency", "good", freq_pts, 10,
                               "Weekly data — the MMM standard."))
    else:
        factors.append(_factor("Weekly frequency", "warning", freq_pts, 10,
                               f"Data looks {freq}, not weekly. The model expects weekly granularity."))

    # --- Channel count (15) — 5–8 is the sweet spot. ---
    nc = len(media_cols)
    if 5 <= nc <= 8:
        factors.append(_factor("Channel count", "good", 15, 15,
                               f"{nc} channels — in the 5–8 sweet spot."))
    elif 3 <= nc <= 4 or 9 <= nc <= 10:
        msg = (f"{nc} channels. More detail would help." if nc < 5
               else f"{nc} channels. Consider aggregating — MMM is parameter-hungry.")
        factors.append(_factor("Channel count", "warning", 11, 15, msg))
    elif nc <= 2:
        factors.append(_factor("Channel count", "warning", 6, 15,
                               f"Only {nc} channel(s). Few channels give thin insight."))
    else:
        factors.append(_factor("Channel count", "warning", 7, 15,
                               f"{nc} channels — likely too many for ~{n} weeks. Aggregate collinear ones."))

    # --- Spend variation (20) — flat spend carries no identifying information. ---
    factors.append(_spend_variation_factor(df, media_cols))

    # --- Multicollinearity (15) — correlated spend destabilises coefficients. ---
    factors.append(_collinearity_factor(df, media_cols))

    # --- Controls present (10) — omitting price/promo/season biases media. ---
    if control_cols:
        seasonal = any("holiday" in c.lower() or "season" in c.lower() for c in control_cols)
        if seasonal:
            factors.append(_factor("Control variables", "good", 10, 10,
                                   f"{len(control_cols)} control(s) incl. seasonality/holidays."))
        else:
            factors.append(_factor("Control variables", "warning", 7, 10,
                                   f"{len(control_cols)} control(s), but no seasonality/holiday flag detected."))
    else:
        factors.append(_factor("Control variables", "warning", 2, 10,
                               "No control variables. Add price, promo and holidays so media isn't credited for them."))

    score = float(sum(f["earned"] for f in factors))
    score = max(0.0, min(100.0, score))
    return {"score": round(score, 1), "grade": _grade(score), "factors": factors}


def _frequency_points(df: pd.DataFrame, date_col) -> tuple[float, str]:
    if not date_col or date_col not in df.columns:
        return 5.0, "unknown"
    dates = pd.to_datetime(df[date_col], errors="coerce").dropna().sort_values()
    if len(dates) < 2:
        return 5.0, "unknown"
    median_days = dates.diff().dropna().dt.days.median()
    if 5 <= median_days <= 9:
        return 10.0, "weekly"
    if 1 <= median_days <= 2:
        return 4.0, "daily"
    if 26 <= median_days <= 35:
        return 4.0, "monthly"
    return 4.0, f"irregular (~{median_days:.0f}d)"


def _spend_variation_factor(df: pd.DataFrame, media_cols: list[str]) -> dict:
    if not media_cols:
        return _factor("Spend variation", "critical", 0, 20, "No media channels mapped.")
    cvs = {}
    flat = []
    for c in media_cols:
        vals = pd.to_numeric(df[c], errors="coerce").dropna()
        m = vals.mean()
        cv = (vals.std() / m) if m and m > 0 else 0.0
        cvs[c] = cv
        if cv < 0.1:
            flat.append(c)
    mean_cv = float(np.mean(list(cvs.values()))) if cvs else 0.0
    # Reward variation up to CV ~0.5 (plenty of fuel); penalise flat channels.
    base = 20 * min(1.0, mean_cv / 0.5)
    penalty = 4.0 * len(flat)
    earned = max(0.0, base - penalty)
    if flat:
        return _factor(
            "Spend variation", "warning", earned, 20,
            f"{len(flat)} channel(s) have near-flat spend ({', '.join(flat)}). "
            "Flat spend carries almost no information — stagger flighting to add variation.",
        )
    if mean_cv >= 0.3:
        return _factor("Spend variation", "good", earned, 20,
                       "Healthy spend variation across channels — good identifying signal.")
    return _factor("Spend variation", "warning", earned, 20,
                   "Spend is fairly steady. More variation (pulsing/flighting) sharpens estimates.")


def _collinearity_factor(df: pd.DataFrame, media_cols: list[str]) -> dict:
    if len(media_cols) < 2:
        return _factor("Multicollinearity", "good", 15, 15,
                       "Too few channels to be collinear.")
    numeric = df[media_cols].apply(pd.to_numeric, errors="coerce")
    valid = [c for c in numeric.columns if numeric[c].std() > 0]
    if len(valid) < 2:
        return _factor("Multicollinearity", "warning", 10, 15,
                       "Not enough varying channels to assess collinearity.")
    corr = numeric[valid].corr().abs()
    pairs = []
    max_r = 0.0
    for i in range(len(valid)):
        for j in range(i + 1, len(valid)):
            r = float(corr.iloc[i, j])
            max_r = max(max_r, r)
            if r > 0.7:
                pairs.append((valid[i], valid[j], r))
    if max_r > 0.85:
        return _factor("Multicollinearity", "critical", 4, 15,
                       f"Severe: {len(pairs)} channel pair(s) >70% correlated (max {max_r:.0%}). "
                       "ROAS estimates will be unstable — aggregate or add spend variation.")
    if pairs:
        return _factor("Multicollinearity", "warning", 9, 15,
                       f"{len(pairs)} channel pair(s) >70% correlated (max {max_r:.0%}). "
                       "Watch for unstable coefficients.")
    return _factor("Multicollinearity", "good", 15, 15,
                   f"No strong correlations between channels (max {max_r:.0%}).")

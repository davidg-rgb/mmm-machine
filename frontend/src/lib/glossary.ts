/**
 * Plain-language definitions for the MMM jargon shown in results.
 *
 * Single source of truth so every view explains a term the same way. Keep the
 * wording aimed at a non-technical marketer, not a statistician.
 */

export interface GlossaryEntry {
  /** Short display name (used as the tooltip heading). */
  term: string;
  /** One- or two-sentence plain-language explanation. */
  definition: string;
}

export const GLOSSARY = {
  roas: {
    term: "ROAS",
    definition:
      "Return on Ad Spend — the revenue generated for each $1 spent on this channel. A ROAS of 3 means about $3 back for every $1 in. Above 1 means the channel pays for itself.",
  },
  saturation: {
    term: "Saturation",
    definition:
      "How close a channel is to the point where extra spend stops adding much revenue. Low % means room to grow; high % means diminishing returns — each new dollar does less.",
  },
  adstock: {
    term: "Adstock (carryover)",
    definition:
      "Advertising keeps working after the week it runs. Adstock measures how much of an ad's effect carries into the following weeks — TV tends to linger, search fades fast.",
  },
  contribution: {
    term: "Contribution",
    definition:
      "The share of revenue this channel is estimated to have actually driven (incremental), as opposed to sales you would have made anyway.",
  },
  baseSales: {
    term: "Base sales",
    definition:
      "Revenue you'd expect with zero marketing — driven by brand strength, organic demand and seasonality. Everything above this is what marketing added.",
  },
  modelConfidence: {
    term: "Model confidence",
    definition:
      "How much to trust this model. It combines goodness-of-fit (how well it explains past revenue) with whether the model converged reliably during fitting.",
  },
  rSquared: {
    term: "R² (R-squared)",
    definition:
      "The share of your week-to-week revenue swings the model can explain, from 0 to 100%. Above ~80% is strong; below ~50% means treat the numbers with caution.",
  },
  mape: {
    term: "MAPE",
    definition:
      "Mean Absolute Percentage Error — on average, how far the model's predicted revenue sits from actual revenue each week. Lower is better; under ~10% is good.",
  },
  hdi: {
    term: "94% credible interval",
    definition:
      "The range the true value most likely falls within. A narrow range means the estimate is precise; a wide range means there's more uncertainty.",
  },
  rhat: {
    term: "R-hat",
    definition:
      "A convergence check for the model's sampling. It should be under ~1.05. Higher means the sampling chains disagreed and the results may be unreliable.",
  },
  ess: {
    term: "Effective Sample Size",
    definition:
      "Roughly how many independent samples the model effectively drew. Higher is better (over ~400 is healthy); low values mean noisier estimates.",
  },
  divergences: {
    term: "Divergences",
    definition:
      "Sampler errors during fitting. Zero is ideal. More than a few suggests the model struggled and the estimates may be unstable.",
  },
  responseCurve: {
    term: "Response curve",
    definition:
      "How predicted revenue from a channel grows as you spend more. The flattening shows diminishing returns; the marked point is your current spend.",
  },
  marginalRoas: {
    term: "Marginal ROAS",
    definition:
      "The return on the NEXT dollar you'd spend on this channel right now — the slope of the response curve at current spend. This is the number to act on: a channel can have great average ROAS but a poor marginal ROAS once it's saturated.",
  },
  averageRoas: {
    term: "Average ROAS",
    definition:
      "Total revenue this channel drove divided by total spend. It looks backward at the whole spend; it tends to overstate the value of the next dollar on a saturated channel — use Marginal ROAS for budget moves.",
  },
  outOfSample: {
    term: "Out-of-sample accuracy",
    definition:
      "The real trust test: the model is retrained without the most recent weeks, then asked to predict them. Out-of-sample error under ~10% is strong, under ~15% acceptable. A great in-sample fit with poor out-of-sample error means the model memorised noise (overfitting).",
  },
  calibration: {
    term: "Experiment calibration",
    definition:
      "When you feed in a lift or geo experiment, the model's estimate for that channel is anchored to the measured causal effect instead of relying on correlation alone. Calibrated channels are the ones you can defend as experimentally validated. Older experiments count for less.",
  },
  dataReadiness: {
    term: "Data readiness",
    definition:
      "How well-suited your data is to MMM, scored 0–100 across history length, weekly frequency, channel count, spend variation, multicollinearity and controls. Higher means more trustworthy results — MMM is garbage-in, garbage-out.",
  },
  scenario: {
    term: "What-if scenario",
    definition:
      "A simulation of moving spend between channels using the fitted response curves, showing the predicted revenue and an uncertainty band before you commit real budget.",
  },
} as const satisfies Record<string, GlossaryEntry>;

export type GlossaryTerm = keyof typeof GLOSSARY;

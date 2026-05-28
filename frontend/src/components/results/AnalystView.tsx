import { useState } from "react";
import {
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
} from "recharts";
import { CheckCircle2, AlertCircle, ChevronDown, ChevronUp } from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  Badge,
  InfoTooltip,
} from "@/components/shared";
import type { GlossaryTerm } from "@/lib/glossary";
import type { ModelResults, ChannelResult } from "@/types";
import { formatCurrency, formatChannelName, formatSmallCurrency } from "@/lib/utils";
import OutOfSampleCard from "./OutOfSampleCard";
import CalibrationCard from "./CalibrationCard";

interface AnalystViewProps {
  results: ModelResults;
}

const POSTERIOR_COLORS = [
  "#4c6ef5",
  "#f59f00",
  "#40c057",
  "#e64980",
  "#7950f2",
  "#15aabf",
  "#fab005",
  "#82c91e",
];

const TOP_N = 6;

/** Generate approximate normal density curve from mean and HDI bounds. */
function generatePosteriorData(mean: number, std: number) {
  const points: { x: number; density: number }[] = [];
  const lo = mean - 3 * std;
  const hi = mean + 3 * std;
  const step = std * 0.1;
  for (let x = lo; x <= hi; x += step) {
    const density =
      (1 / (std * Math.sqrt(2 * Math.PI))) *
      Math.exp(-0.5 * Math.pow((x - mean) / std, 2));
    points.push({
      x: parseFloat(x.toFixed(4)),
      density: parseFloat(density.toFixed(6)),
    });
  }
  return points;
}

/**
 * Compute convergence status locally from row-level pass/fail.
 *
 * - All 5 pass -> "good" (green)
 * - R-hat, ESS, Divergences pass but R-squared or MAPE fail -> "acceptable" (yellow)
 * - R-hat or ESS or Divergences fail -> "poor" (red)
 */
function computeConvergenceStatus(diagnostics: ModelResults["diagnostics"]): {
  status: "good" | "acceptable" | "poor";
  label: string;
} {
  const rHatPass = diagnostics.r_hat_max < 1.05;
  const essPass = diagnostics.ess_min > 400;
  const divPass = diagnostics.divergences === 0;
  const r2Pass = diagnostics.r_squared > 0.8;
  const mapePass = diagnostics.mape < 0.1;

  const samplerPass = rHatPass && essPass && divPass;
  const fitPass = r2Pass && mapePass;

  if (samplerPass && fitPass) {
    return { status: "good", label: "good" };
  }
  if (samplerPass && !fitPass) {
    return { status: "acceptable", label: "converged, poor fit" };
  }
  return { status: "poor", label: "poor" };
}

export default function AnalystView({ results }: AnalystViewProps) {
  const { diagnostics, decomposition_ts, channel_results } = results;
  const [showAllPosteriors, setShowAllPosteriors] = useState(false);

  // ---------------------------------------------------------------------------
  // Convergence Diagnostics
  // ---------------------------------------------------------------------------
  const convergenceRows: {
    metric: string;
    term: GlossaryTerm;
    value: string;
    threshold: string;
    pass: boolean;
  }[] = [
    {
      metric: "R-hat (max)",
      term: "rhat",
      value: diagnostics.r_hat_max.toFixed(3),
      threshold: "< 1.05",
      pass: diagnostics.r_hat_max < 1.05,
    },
    {
      metric: "ESS (min)",
      term: "ess",
      value: diagnostics.ess_min.toLocaleString(),
      threshold: "> 400",
      pass: diagnostics.ess_min > 400,
    },
    {
      metric: "Divergences",
      term: "divergences",
      value: diagnostics.divergences.toString(),
      threshold: "0",
      pass: diagnostics.divergences === 0,
    },
    {
      metric: "R-squared",
      term: "rSquared",
      value: diagnostics.r_squared.toFixed(3),
      threshold: "> 0.80",
      pass: diagnostics.r_squared > 0.8,
    },
    {
      metric: "MAPE",
      term: "mape",
      value: `${(diagnostics.mape * 100).toFixed(2)}%`,
      threshold: "< 10%",
      pass: diagnostics.mape < 0.1,
    },
  ];

  const convergence = computeConvergenceStatus(diagnostics);

  // ---------------------------------------------------------------------------
  // Actual vs Predicted with HDI
  // ---------------------------------------------------------------------------
  const tsLength = decomposition_ts.dates.length;
  const step = Math.max(1, Math.floor(tsLength / 60));
  const tsData = decomposition_ts.dates
    .filter((_, i) => i % step === 0)
    .map((date, idx) => {
      const i = idx * step;
      const actual = decomposition_ts.actual[i] ?? 0;
      const predicted = decomposition_ts.predicted[i] ?? 0;
      return {
        date: date.slice(5),
        actual,
        predicted,
        hdi_lower: decomposition_ts.predicted_hdi_lower[i] ?? 0,
        hdi_upper: decomposition_ts.predicted_hdi_upper[i] ?? 0,
        residual: actual - predicted,
      };
    });

  // ---------------------------------------------------------------------------
  // Residuals
  // ---------------------------------------------------------------------------
  const residualData = tsData.map((d) => ({
    date: d.date,
    residual: d.residual,
  }));

  // ---------------------------------------------------------------------------
  // Posterior Distributions - top 6 by absolute ROAS mean (with toggle)
  // ---------------------------------------------------------------------------
  const sortedByAbsRoas = [...channel_results].sort(
    (a, b) => Math.abs(b.roas.mean) - Math.abs(a.roas.mean),
  );

  const visiblePosteriors: ChannelResult[] = showAllPosteriors
    ? sortedByAbsRoas
    : sortedByAbsRoas.slice(0, TOP_N);

  const totalChannels = channel_results.length;
  const canToggle = totalChannels > TOP_N;

  // ---------------------------------------------------------------------------
  // Channel Parameters Table - sorted by ROAS descending
  // ---------------------------------------------------------------------------
  const sortedByRoas = [...channel_results].sort(
    (a, b) => b.roas.mean - a.roas.mean,
  );

  return (
    <div className="space-y-6">
      {/* ------------------------------------------------------------------ */}
      {/* Out-of-sample validation (the real trust metric, when available)   */}
      {/* ------------------------------------------------------------------ */}
      {results.oos_validation && <OutOfSampleCard oos={results.oos_validation} />}

      {/* Experiment calibration provenance (when lift tests were applied)   */}
      {results.calibration && results.calibration.n_tests > 0 && (
        <CalibrationCard calibration={results.calibration} />
      )}

      {/* ------------------------------------------------------------------ */}
      {/* Convergence Diagnostics                                            */}
      {/* ------------------------------------------------------------------ */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Convergence Diagnostics
            <Badge
              variant={
                convergence.status === "good"
                  ? "success"
                  : convergence.status === "acceptable"
                    ? "warning"
                    : "error"
              }
            >
              {convergence.label}
            </Badge>
          </CardTitle>
          <CardDescription>
            MCMC sampler convergence and model quality metrics
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-hidden rounded-lg border border-gray-200">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                    Metric
                  </th>
                  <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                    Value
                  </th>
                  <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                    Threshold
                  </th>
                  <th className="px-4 py-2 text-center text-xs font-medium uppercase tracking-wider text-gray-500">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {convergenceRows.map((row) => (
                  <tr key={row.metric}>
                    <td className="px-4 py-2 font-medium text-gray-900">
                      <InfoTooltip term={row.term}>
                        <span>{row.metric}</span>
                      </InfoTooltip>
                    </td>
                    <td className="px-4 py-2 font-mono text-gray-700">
                      {row.value}
                    </td>
                    <td className="px-4 py-2 text-gray-500">{row.threshold}</td>
                    <td className="px-4 py-2 text-center">
                      {row.pass ? (
                        <CheckCircle2 className="mx-auto h-4 w-4 text-emerald-500" />
                      ) : (
                        <AlertCircle className="mx-auto h-4 w-4 text-red-500" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ------------------------------------------------------------------ */}
      {/* Actual vs Predicted with HDI band                                  */}
      {/* ------------------------------------------------------------------ */}
      <Card>
        <CardHeader>
          <CardTitle>Actual vs Predicted (with 94% HDI)</CardTitle>
          <CardDescription>
            Model predictions overlaid with highest density interval
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={tsData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                <YAxis tickFormatter={(v: number) => `$${(v / 1000).toFixed(0)}k`} />
                <Tooltip
                  formatter={(v: number, name: string) => [
                    formatCurrency(v),
                    name,
                  ]}
                />
                <Area
                  type="monotone"
                  dataKey="hdi_upper"
                  stroke="none"
                  fill="#bac8ff"
                  fillOpacity={0.3}
                  name="HDI Upper"
                />
                <Area
                  type="monotone"
                  dataKey="hdi_lower"
                  stroke="none"
                  fill="#ffffff"
                  fillOpacity={1}
                  name="HDI Lower"
                />
                <Line
                  type="monotone"
                  dataKey="actual"
                  stroke="#1e293b"
                  strokeWidth={1.5}
                  dot={false}
                  name="Actual"
                />
                <Line
                  type="monotone"
                  dataKey="predicted"
                  stroke="#4c6ef5"
                  strokeWidth={2}
                  dot={false}
                  name="Predicted"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* ------------------------------------------------------------------ */}
      {/* Residuals                                                          */}
      {/* ------------------------------------------------------------------ */}
      <Card>
        <CardHeader>
          <CardTitle>Residuals</CardTitle>
          <CardDescription>
            Actual minus predicted — check for systematic bias
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={residualData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                <YAxis tickFormatter={(v: number) => `$${(v / 1000).toFixed(0)}k`} />
                <Tooltip
                  formatter={(v: number) => [formatCurrency(v), "Residual"]}
                />
                <Area
                  type="monotone"
                  dataKey="residual"
                  stroke="#4c6ef5"
                  fill="#bac8ff"
                  fillOpacity={0.3}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* ------------------------------------------------------------------ */}
      {/* Posterior Distributions (ROAS) - top 6 with toggle                 */}
      {/* ------------------------------------------------------------------ */}
      <Card>
        <CardHeader>
          <CardTitle>Posterior Distributions (ROAS)</CardTitle>
          <CardDescription>
            Bayesian posterior density estimates for channel ROAS
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2">
            {visiblePosteriors.map((ch, i) => {
              const mean = ch.roas.mean;
              const std = Math.max(
                (ch.roas.hdi_97 - ch.roas.hdi_3) / 4,
                Math.abs(mean) * 0.01 || 0.001,
              );
              const data = generatePosteriorData(mean, std);
              const color = POSTERIOR_COLORS[i % POSTERIOR_COLORS.length];
              return (
                <div key={ch.channel}>
                  <p className="mb-1 text-sm font-medium text-gray-700">
                    {formatChannelName(ch.channel)}{" "}
                    <span className="font-normal text-gray-400">
                      (mean: {formatSmallCurrency(mean)})
                    </span>
                  </p>
                  <div className="h-32">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={data}>
                        <XAxis
                          dataKey="x"
                          tick={{ fontSize: 10 }}
                          tickFormatter={(v: number) => formatSmallCurrency(v)}
                          tickCount={5}
                        />
                        <YAxis hide />
                        <Tooltip
                          formatter={(v: number) => [v.toFixed(4), "Density"]}
                          labelFormatter={(v: number) =>
                            `ROAS: ${formatSmallCurrency(v)}`
                          }
                        />
                        <Area
                          type="monotone"
                          dataKey="density"
                          stroke={color}
                          fill={color}
                          fillOpacity={0.15}
                          strokeWidth={2}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              );
            })}
          </div>

          {canToggle && (
            <div className="mt-4 flex justify-center">
              <button
                type="button"
                onClick={() => setShowAllPosteriors((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 shadow-sm transition-colors hover:bg-gray-50"
              >
                {showAllPosteriors ? (
                  <>
                    Show top 6
                    <ChevronUp className="h-4 w-4" />
                  </>
                ) : (
                  <>
                    Show all {totalChannels} channels
                    <ChevronDown className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ------------------------------------------------------------------ */}
      {/* Channel Parameters Table - sorted by ROAS descending              */}
      {/* ------------------------------------------------------------------ */}
      <Card>
        <CardHeader>
          <CardTitle>Channel Parameters</CardTitle>
          <CardDescription>
            Estimated adstock and saturation parameters
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                    Channel
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                    Adstock
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                    Alpha
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                    Lag (wks)
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                    Saturation
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                    <InfoTooltip term="saturation"><span>Sat. %</span></InfoTooltip>
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                    <InfoTooltip term="hdi"><span>ROAS [94% HDI]</span></InfoTooltip>
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                    <InfoTooltip term="marginalRoas"><span>Marginal</span></InfoTooltip>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {sortedByRoas.map((ch, idx) => (
                  <tr
                    key={ch.channel}
                    className={idx % 2 === 0 ? "bg-white" : "bg-gray-50"}
                  >
                    <td className="whitespace-nowrap px-3 py-2 font-medium text-gray-900">
                      <span className="inline-flex items-center gap-1.5">
                        {formatChannelName(ch.channel)}
                        {ch.calibrated && (
                          <span
                            title="Calibrated with an experiment"
                            className="rounded bg-emerald-100 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-emerald-700"
                          >
                            cal
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-gray-600">
                      {ch.adstock_params.type}
                    </td>
                    <td className="px-3 py-2 font-mono text-gray-600">
                      {ch.adstock_params.alpha?.toFixed(2) ?? "N/A"}
                    </td>
                    <td className="px-3 py-2 font-mono text-gray-600">
                      {ch.adstock_params.mean_lag_weeks.toFixed(1)}
                    </td>
                    <td className="px-3 py-2 text-gray-600">
                      {ch.saturation_params.type}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`font-mono ${
                          ch.saturation_pct >= 0.8
                            ? "text-red-600"
                            : ch.saturation_pct >= 0.6
                              ? "text-amber-600"
                              : "text-emerald-600"
                        }`}
                      >
                        {(ch.saturation_pct * 100).toFixed(0)}%
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-gray-600">
                      {formatSmallCurrency(ch.roas.mean)} [{formatSmallCurrency(ch.roas.hdi_3)},{" "}
                      {formatSmallCurrency(ch.roas.hdi_97)}]
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono">
                      {ch.roas.marginal != null ? (
                        <span
                          className={
                            ch.roas.marginal >= 1 ? "text-emerald-600" : "text-red-600"
                          }
                        >
                          {formatSmallCurrency(ch.roas.marginal)}
                        </span>
                      ) : (
                        <span className="text-gray-400">N/A</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

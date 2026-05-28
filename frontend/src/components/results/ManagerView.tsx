import { useState } from "react";
import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ErrorBar,
  LineChart,
  Line,
  Area,
  AreaChart,
  Legend,
} from "recharts";
import Plot from "@/lib/plotly";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  InfoTooltip,
} from "@/components/shared";
import type { ModelResults } from "@/types";
import {
  formatCurrency,
  formatChannelName,
  formatSmallCurrency,
  formatCompactCurrency,
} from "@/lib/utils";
import BudgetOptimizer from "./BudgetOptimizer";
import ScenarioSimulator from "./ScenarioSimulator";
import { ChevronDown, ChevronUp } from "lucide-react";

/** Hex color -> rgba string for translucent uncertainty bands. */
function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const COLORS = [
  "#4c6ef5",
  "#f59f00",
  "#40c057",
  "#e64980",
  "#7950f2",
  "#15aabf",
  "#fab005",
  "#82c91e",
];

function getColor(index: number): string {
  return COLORS[index % COLORS.length]!;
}

function getSaturationColor(pct: number): string {
  if (pct >= 0.8) return "#ef4444";
  if (pct >= 0.6) return "#f59e0b";
  return "#22c55e";
}

interface ManagerViewProps {
  results: ModelResults;
  runId: string;
}

export default function ManagerView({ results, runId }: ManagerViewProps) {
  const { channel_results, decomposition_ts, base_sales } = results;

  const [visibleCurves, setVisibleCurves] = useState<number>(5);
  const [showAllAdstock, setShowAllAdstock] = useState<boolean>(false);

  // --- Sorted channel lists ---

  // Sorted by absolute ROAS descending
  const channelsByRoas = [...channel_results].sort(
    (a, b) => Math.abs(b.roas.mean) - Math.abs(a.roas.mean)
  );

  // Sorted by weekly contribution descending
  const channelsByContribution = [...channel_results].sort(
    (a, b) => b.weekly_contribution_mean - a.weekly_contribution_mean
  );

  // Sorted by saturation descending
  const channelsBySaturation = [...channel_results].sort(
    (a, b) => b.saturation_pct - a.saturation_pct
  );

  // Sorted by mean_lag_weeks descending (longest-lasting first)
  const channelsByAdstock = [...channel_results].sort(
    (a, b) => b.adstock_params.mean_lag_weeks - a.adstock_params.mean_lag_weeks
  );

  // =============================================
  // 1. ROAS Bar Chart Data (top 10 by abs ROAS)
  // =============================================
  const roasTop10 = channelsByRoas.slice(0, 10);
  const roasData = roasTop10.map((ch) => ({
    channel: formatChannelName(ch.channel),
    roas: ch.roas.mean,
    low: ch.roas.mean - ch.roas.hdi_3,
    high: ch.roas.hdi_97 - ch.roas.mean,
  }));

  // =============================================
  // 2. Weekly Contribution Data (channels only, top 10 + "Other")
  // =============================================
  const contributionTop10 = channelsByContribution.slice(0, 10);
  const contributionRest = channelsByContribution.slice(10);
  const otherContribution = contributionRest.reduce(
    (sum, ch) => sum + ch.weekly_contribution_mean,
    0
  );

  const contributionData = [
    ...contributionTop10.map((ch, i) => ({
      name: formatChannelName(ch.channel),
      value: ch.weekly_contribution_mean,
      fill: getColor(i),
    })),
    ...(otherContribution > 0
      ? [
          {
            name: "Other",
            value: otherContribution,
            fill: "#94a3b8",
          },
        ]
      : []),
  ];

  // Total weekly revenue for base sales percentage display
  const totalWeekly =
    base_sales.weekly_mean +
    channel_results.reduce((s, ch) => s + ch.weekly_contribution_mean, 0);
  const basePct =
    totalWeekly > 0 ? (base_sales.weekly_mean / totalWeekly) * 100 : 0;

  // =============================================
  // 3. Response Curves (top N by ROAS)
  // =============================================
  const totalResponseChannels = channelsByRoas.filter(
    (ch) => results.response_curves?.[ch.channel]
  ).length;
  const visibleResponseChannels = channelsByRoas
    .filter((ch) => results.response_curves?.[ch.channel])
    .slice(0, visibleCurves);

  const responseCurveTraces = [
    // Uncertainty ribbons first so the mean lines + current markers sit on top.
    ...visibleResponseChannels.flatMap((ch, i) => {
      const curve = results.response_curves[ch.channel]!;
      if (!curve.predicted_contribution_lower || !curve.predicted_contribution_upper) return [];
      return [
        {
          x: curve.spend_levels,
          y: curve.predicted_contribution_lower,
          type: "scatter" as const,
          mode: "lines" as const,
          line: { width: 0 },
          hoverinfo: "skip" as const,
          showlegend: false,
        },
        {
          x: curve.spend_levels,
          y: curve.predicted_contribution_upper,
          type: "scatter" as const,
          mode: "lines" as const,
          line: { width: 0 },
          fill: "tonexty" as const,
          fillcolor: hexToRgba(getColor(i), 0.12),
          hoverinfo: "skip" as const,
          showlegend: false,
        },
      ];
    }),
    ...visibleResponseChannels.map((ch, i) => {
      const curve = results.response_curves[ch.channel]!;
      return {
        x: curve.spend_levels,
        y: curve.predicted_contribution,
        type: "scatter" as const,
        mode: "lines" as const,
        name: formatChannelName(ch.channel),
        line: { color: getColor(i), width: 2.5 },
      };
    }),
    ...visibleResponseChannels.map((ch, i) => {
      const curve = results.response_curves[ch.channel]!;
      return {
        x: [curve.current_spend],
        y: [curve.current_contribution],
        type: "scatter" as const,
        mode: "markers" as const,
        name: `${formatChannelName(ch.channel)} (current)`,
        marker: {
          color: getColor(i),
          size: 10,
          symbol: "circle" as const,
        },
        showlegend: false,
      };
    }),
  ];

  // =============================================
  // 4. Saturation Horizontal Bar Data (top 10)
  // =============================================
  const saturationTop10 = channelsBySaturation.slice(0, 10);
  const saturationData = saturationTop10.map((ch) => ({
    channel: formatChannelName(ch.channel),
    saturation: Math.round(ch.saturation_pct * 100),
    rawPct: ch.saturation_pct,
  }));

  // =============================================
  // 5. Adstock Decay Curves (top 5 or all)
  // =============================================
  const adstockDefaultCount = 5;
  const adstockChannels = showAllAdstock
    ? channelsByAdstock
    : channelsByAdstock.slice(0, adstockDefaultCount);

  const adstockData = (() => {
    const curves = results.adstock_decay_curves;
    if (curves && Object.keys(curves).length > 0) {
      const firstChannel = Object.values(curves)[0];
      return (firstChannel?.weeks || []).map((week: number, idx: number) => {
        const point: Record<string, number | string> = { week: `W${week}` };
        for (const ch of adstockChannels) {
          const chCurve = curves[ch.channel];
          point[ch.channel] = chCurve
            ? Math.round((chCurve.decay_weights[idx] ?? 0) * 100)
            : 0;
        }
        return point;
      });
    }
    return Array.from({ length: 12 }, (_, week) => {
      const point: Record<string, number | string> = { week: `W${week}` };
      for (const ch of adstockChannels) {
        const alpha = ch.adstock_params.alpha ?? 0.5;
        point[ch.channel] = Math.round(Math.pow(alpha, week) * 100);
      }
      return point;
    });
  })();

  // =============================================
  // 6. Decomposition Time Series (unchanged)
  // =============================================
  const tsLength = decomposition_ts.dates.length;
  const step = Math.max(1, Math.floor(tsLength / 52));
  const tsData = decomposition_ts.dates
    .filter((_, i) => i % step === 0)
    .map((date, idx) => {
      const i = idx * step;
      return {
        date: date.slice(5),
        actual: decomposition_ts.actual[i] ?? 0,
        predicted: decomposition_ts.predicted[i] ?? 0,
        base: decomposition_ts.base[i] ?? 0,
      };
    });

  // Dynamic height for ROAS chart based on number of bars
  const roasChartHeight = Math.max(280, roasData.length * 36);

  return (
    <div className="space-y-6">
      {/* ========== 1. ROAS Bar Chart (Top 10) ========== */}
      <Card>
        <CardHeader>
          <CardTitle>
            Return on Ad Spend (ROAS) by Channel{" "}
            <InfoTooltip term="roas" />
          </CardTitle>
          <CardDescription>
            Top {roasTop10.length} channels by absolute ROAS with 94% credible
            intervals
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div style={{ height: roasChartHeight }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={roasData}
                layout="vertical"
                margin={{ left: 160, right: 30, top: 10, bottom: 10 }}
              >
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis
                  type="number"
                  tickFormatter={(v: number) =>
                    formatSmallCurrency(v)
                  }
                />
                <YAxis
                  type="category"
                  dataKey="channel"
                  width={150}
                  tick={{ fontSize: 12 }}
                />
                <Tooltip
                  formatter={(value: number) => [
                    formatSmallCurrency(value),
                    "ROAS",
                  ]}
                />
                <Bar dataKey="roas" fill="#4c6ef5" radius={[0, 4, 4, 0]}>
                  {roasData.map((_, i) => (
                    <Cell key={i} fill={getColor(i)} />
                  ))}
                  <ErrorBar
                    dataKey="high"
                    width={8}
                    stroke="#364fc7"
                    strokeWidth={1.5}
                    direction="x"
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* ========== 2. Weekly Revenue Contribution ========== */}
      <Card>
        <CardHeader>
          <CardTitle>Weekly Revenue Contribution</CardTitle>
          <CardDescription>
            Average weekly contribution by channel (top 10)
          </CardDescription>
        </CardHeader>
        <CardContent>
          {/* Base Sales callout */}
          <div className="mb-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
            <InfoTooltip term="baseSales" className="text-sm text-gray-500">
              <span>Base Sales:</span>
            </InfoTooltip>{" "}
            <span className="text-lg font-semibold text-gray-700">
              {formatCompactCurrency(base_sales.weekly_mean)}/week
            </span>
            <span className="ml-2 text-sm text-gray-400">
              ({basePct.toFixed(1)}% of total)
            </span>
          </div>

          {/* Channel contributions only */}
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={contributionData}
                margin={{ left: 10, right: 10, top: 10, bottom: 40 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 11 }}
                  interval={0}
                  angle={-25}
                  textAnchor="end"
                  height={60}
                />
                <YAxis
                  tickFormatter={(v: number) =>
                    formatCompactCurrency(v)
                  }
                />
                <Tooltip
                  formatter={(value: number) => [
                    formatCurrency(value),
                    "Weekly Avg.",
                  ]}
                />
                <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                  {contributionData.map((d, i) => (
                    <Cell key={i} fill={d.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* ========== 3. Response Curves (Plotly) ========== */}
        <Card>
          <CardHeader>
            <CardTitle>
              Response Curves <InfoTooltip term="responseCurve" />
            </CardTitle>
            <CardDescription>
              Spend vs predicted contribution — showing{" "}
              {visibleCurves >= totalResponseChannels
                ? "all"
                : `top ${visibleCurves}`}{" "}
              of {totalResponseChannels} channels by ROAS
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-80">
              <Plot
                data={responseCurveTraces as any[]}
                layout={{
                  autosize: true,
                  margin: { l: 70, r: 20, t: 10, b: 50 },
                  xaxis: {
                    title: "Weekly Spend ($)",
                    tickprefix: "$",
                    tickformat: ",.0f",
                  },
                  yaxis: {
                    title: "Predicted Contribution ($)",
                    tickprefix: "$",
                    tickformat: ",.0f",
                  },
                  legend: {
                    orientation: "h",
                    y: -0.2,
                    font: { size: 11 },
                  },
                  plot_bgcolor: "white",
                  paper_bgcolor: "white",
                  font: {
                    family: "Inter, system-ui, sans-serif",
                    size: 12,
                  },
                }}
                config={{ displayModeBar: false, responsive: true }}
                useResizeHandler
                style={{ width: "100%", height: "100%" }}
              />
            </div>
            {totalResponseChannels > 5 && (
              <button
                type="button"
                onClick={() =>
                  setVisibleCurves((prev) =>
                    prev >= totalResponseChannels
                      ? 5
                      : totalResponseChannels
                  )
                }
                className="mt-3 flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-800 transition-colors"
              >
                {visibleCurves >= totalResponseChannels ? (
                  <>
                    <ChevronUp className="h-4 w-4" />
                    Show top 5
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-4 w-4" />
                    Show all {totalResponseChannels} channels
                  </>
                )}
              </button>
            )}
          </CardContent>
        </Card>

        {/* ========== 4. Saturation Indicators (Horizontal Bar) ========== */}
        <Card>
          <CardHeader>
            <CardTitle>
              Channel Saturation <InfoTooltip term="saturation" />
            </CardTitle>
            <CardDescription>
              How saturated each channel is — top {saturationTop10.length}{" "}
              channels
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div style={{ height: Math.max(280, saturationData.length * 36) }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={saturationData}
                  layout="vertical"
                  margin={{ left: 140, right: 30, top: 10, bottom: 10 }}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis
                    type="number"
                    domain={[0, 100]}
                    tickFormatter={(v: number) => `${v}%`}
                  />
                  <YAxis
                    type="category"
                    dataKey="channel"
                    width={130}
                    tick={{ fontSize: 12 }}
                  />
                  <Tooltip
                    formatter={(value: number) => [`${value}%`, "Saturation"]}
                  />
                  <Bar dataKey="saturation" radius={[0, 4, 4, 0]}>
                    {saturationData.map((d, i) => (
                      <Cell key={i} fill={getSaturationColor(d.rawPct)} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            {/* Saturation legend */}
            <div className="mt-3 flex items-center gap-4 text-xs text-gray-500">
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded-sm bg-green-500" />
                &lt; 60% (Room to grow)
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded-sm bg-amber-500" />
                60-80% (Approaching limit)
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded-sm bg-red-500" />
                &gt; 80% (Saturated)
              </span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ========== 4b. Marginal vs Average ROAS ========== */}
      {channel_results.some((ch) => ch.roas.marginal != null) && (
        <Card>
          <CardHeader>
            <CardTitle>
              Marginal vs Average ROAS <InfoTooltip term="marginalRoas" />
            </CardTitle>
            <CardDescription>
              The return on your <strong>next</strong> dollar (marginal) vs the average over all
              spend. Where marginal sits well below average, the channel is saturated — the next
              dollar does less than the history suggests.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div
              style={{
                height: Math.max(
                  260,
                  channel_results.filter((c) => c.roas.marginal != null).length * 38
                ),
              }}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={[...channel_results]
                    .filter((c) => c.roas.marginal != null)
                    .sort((a, b) => (b.roas.marginal ?? 0) - (a.roas.marginal ?? 0))
                    .map((ch) => ({
                      channel: formatChannelName(ch.channel),
                      average: ch.roas.average ?? 0,
                      marginal: ch.roas.marginal ?? 0,
                    }))}
                  layout="vertical"
                  margin={{ left: 150, right: 30, top: 10, bottom: 10 }}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tickFormatter={(v: number) => formatSmallCurrency(v)} />
                  <YAxis type="category" dataKey="channel" width={140} tick={{ fontSize: 12 }} />
                  <Tooltip formatter={(v: number, name: string) => [formatSmallCurrency(v), name]} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="average" name="Average ROAS" fill="#cbd5e1" radius={[0, 4, 4, 0]} />
                  <Bar dataKey="marginal" name="Marginal ROAS" fill="#4c6ef5" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-3 text-xs text-gray-500">
              Tip: shift budget away from channels whose marginal ROAS has dropped below ~1, toward
              those with the highest marginal return — that's where the next dollar works hardest.
            </p>
          </CardContent>
        </Card>
      )}

      {/* ========== 5. Adstock Decay Curves ========== */}
      <Card>
        <CardHeader>
          <CardTitle>
            Adstock Decay Curves <InfoTooltip term="adstock" />
          </CardTitle>
          <CardDescription>
            How advertising effects carry over across weeks —{" "}
            {showAllAdstock
              ? `all ${channelsByAdstock.length}`
              : `top ${Math.min(adstockDefaultCount, channelsByAdstock.length)}`}{" "}
            by carryover duration
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={adstockData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="week" />
                <YAxis
                  tickFormatter={(v: number) => `${v}%`}
                  domain={[0, 100]}
                />
                <Tooltip
                  formatter={(v: number, name: string) => [
                    `${v}%`,
                    formatChannelName(name),
                  ]}
                />
                <Legend
                  formatter={(value: string) => formatChannelName(value)}
                  wrapperStyle={{ fontSize: 12 }}
                />
                {adstockChannels.map((ch, i) => (
                  <Line
                    key={ch.channel}
                    type="monotone"
                    dataKey={ch.channel}
                    stroke={getColor(i)}
                    strokeWidth={2}
                    dot={false}
                    name={ch.channel}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          {channelsByAdstock.length > adstockDefaultCount && (
            <button
              type="button"
              onClick={() => setShowAllAdstock((prev) => !prev)}
              className="mt-3 flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-800 transition-colors"
            >
              {showAllAdstock ? (
                <>
                  <ChevronUp className="h-4 w-4" />
                  Show top {adstockDefaultCount}
                </>
              ) : (
                <>
                  <ChevronDown className="h-4 w-4" />
                  Show all {channelsByAdstock.length} channels
                </>
              )}
            </button>
          )}
        </CardContent>
      </Card>

      {/* ========== 6. Actual vs Predicted (unchanged) ========== */}
      <Card>
        <CardHeader>
          <CardTitle>Actual vs Predicted Revenue</CardTitle>
          <CardDescription>Weekly time series comparison</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={tsData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                <YAxis
                  tickFormatter={(v: number) =>
                    `$${(v / 1000).toFixed(0)}k`
                  }
                />
                <Tooltip
                  formatter={(v: number) => [formatCurrency(v), ""]}
                />
                <Area
                  type="monotone"
                  dataKey="base"
                  stackId="1"
                  fill="#e2e8f0"
                  stroke="#94a3b8"
                  fillOpacity={0.5}
                  name="Base"
                />
                <Line
                  type="monotone"
                  dataKey="actual"
                  stroke="#1e293b"
                  strokeWidth={2}
                  dot={false}
                  name="Actual"
                />
                <Line
                  type="monotone"
                  dataKey="predicted"
                  stroke="#4c6ef5"
                  strokeWidth={2}
                  dot={false}
                  strokeDasharray="4 2"
                  name="Predicted"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* ========== 7. Budget Optimizer (unchanged) ========== */}
      {results.response_curves &&
        Object.keys(results.response_curves).length > 0 && (
          <BudgetOptimizer
            runId={runId}
            channelNames={channel_results.map((ch) => ch.channel)}
            currentSpend={Object.fromEntries(
              channel_results.map((ch) => [
                ch.channel,
                results.response_curves[ch.channel]?.current_spend ?? 0,
              ])
            )}
          />
        )}

      {/* ========== 8. What-If Scenario Simulator ========== */}
      {results.response_curves &&
        Object.keys(results.response_curves).length > 0 && (
          <ScenarioSimulator runId={runId} results={results} />
        )}
    </div>
  );
}

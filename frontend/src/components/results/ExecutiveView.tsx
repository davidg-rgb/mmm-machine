import { useMemo } from "react";
import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { TrendingUp, DollarSign, ShieldCheck, ShieldAlert, Lightbulb, Copy } from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  InfoTooltip,
  MarkdownLite,
} from "@/components/shared";
import type { ModelResults, ChannelResult } from "@/types";
import {
  formatPercent,
  formatChannelName,
  formatSmallCurrency,
} from "@/lib/utils";
import { copyToClipboard } from "@/lib/export";
import toast from "react-hot-toast";

interface ExecutiveViewProps {
  results: ModelResults;
}

const MAX_BAR_CHANNELS = 10;

const CHANNEL_COLORS = [
  "#4c6ef5",
  "#f59f00",
  "#40c057",
  "#e64980",
  "#7950f2",
  "#15aabf",
  "#fd7e14",
  "#20c997",
  "#d6336c",
  "#845ef7",
];
const BASE_SALES_COLOR = "#94a3b8";
const OTHER_COLOR = "#cbd5e1";

interface BarDatum {
  name: string;
  value: number;
  color: string;
}

function buildBarData(
  channelResults: ChannelResult[],
  baseSalesShare: number,
): BarDatum[] {
  // Sort channels by contribution descending
  const sorted = [...channelResults].sort(
    (a, b) => b.contribution_share - a.contribution_share,
  );

  const items: BarDatum[] = [
    {
      name: "Base Sales",
      value: baseSalesShare,
      color: BASE_SALES_COLOR,
    },
  ];

  if (sorted.length <= MAX_BAR_CHANNELS) {
    sorted.forEach((ch, i) => {
      items.push({
        name: formatChannelName(ch.channel),
        value: ch.contribution_share,
        color: CHANNEL_COLORS[i % CHANNEL_COLORS.length] ?? "#4c6ef5",
      });
    });
  } else {
    const top = sorted.slice(0, MAX_BAR_CHANNELS);
    const rest = sorted.slice(MAX_BAR_CHANNELS);
    const otherShare = rest.reduce((sum, ch) => sum + ch.contribution_share, 0);

    top.forEach((ch, i) => {
      items.push({
        name: formatChannelName(ch.channel),
        value: ch.contribution_share,
        color: CHANNEL_COLORS[i % CHANNEL_COLORS.length] ?? "#4c6ef5",
      });
    });

    items.push({
      name: `Other (${rest.length} channels)`,
      value: otherShare,
      color: OTHER_COLOR,
    });
  }

  return items;
}

function BarLabel(props: {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  value?: number;
}) {
  const { x = 0, y = 0, width = 0, height = 0, value = 0 } = props;
  if (value < 0.005) return null;
  return (
    <text
      x={x + width + 6}
      y={y + height / 2}
      fill="#374151"
      fontSize={12}
      dominantBaseline="central"
    >
      {(value * 100).toFixed(1)}%
    </text>
  );
}

export default function ExecutiveView({ results }: ExecutiveViewProps) {
  const {
    channel_results,
    base_sales,
    summary_text,
    top_recommendation,
    diagnostics,
    oos_validation,
    calibration,
  } = results;

  const barData = useMemo(
    () => buildBarData(channel_results, base_sales.share_of_total),
    [channel_results, base_sales.share_of_total],
  );

  const bestRoas = useMemo(() => {
    if (channel_results.length === 0) return null;
    return [...channel_results].sort(
      (a, b) => b.roas.mean - a.roas.mean,
    )[0];
  }, [channel_results]);

  const highestContrib = useMemo(() => {
    if (channel_results.length === 0) return null;
    return [...channel_results].sort(
      (a, b) => b.contribution_share - a.contribution_share,
    )[0];
  }, [channel_results]);

  const sortedByRoas = useMemo(
    () => [...channel_results].sort((a, b) => b.roas.mean - a.roas.mean),
    [channel_results],
  );

  const barChartHeight = barData.length * 36 + 24;

  async function handleCopySummary() {
    const text = `${summary_text}\n\nTop Recommendation:\n${top_recommendation}`;
    const success = await copyToClipboard(text);
    if (success) {
      toast.success("Summary copied to clipboard!");
    } else {
      toast.error("Failed to copy to clipboard");
    }
  }

  return (
    <div className="space-y-6">
      {/* Hero metrics */}
      <div className="grid gap-4 sm:grid-cols-3">
        {(() => {
          const r2 = diagnostics.r_squared;
          const convergedPoorly =
            diagnostics.r_hat_max > 1.1 || diagnostics.divergences > 0;
          let level =
            r2 >= 0.9 ? { label: "Excellent", color: "emerald", pct: 100 } :
            r2 >= 0.8 ? { label: "High", color: "emerald", pct: 85 } :
            r2 >= 0.6 ? { label: "Moderate", color: "amber", pct: 65 } :
            r2 >= 0.4 ? { label: "Low", color: "amber", pct: 40 } :
                        { label: "Not reliable", color: "red", pct: Math.max(5, r2 * 100) };
          // If the sampler itself didn't converge, fit quality is moot — cap
          // confidence so a high R² can't mask an unreliable model.
          if (convergedPoorly) {
            level = {
              label: "Not reliable",
              color: "red",
              pct: Math.max(5, Math.min(level.pct, 30)),
            };
          }
          // Out-of-sample error is the real trust signal — a great in-sample R²
          // means little if the model can't forecast unseen weeks. Let a weak
          // holdout cap confidence, and a strong holdout lift a borderline one.
          if (oos_validation) {
            if (oos_validation.status === "weak") {
              level = {
                label: "Low (poor out-of-sample)",
                color: "amber",
                pct: Math.min(level.pct, 45),
              };
            } else if (oos_validation.status === "strong" && level.color === "amber" && !convergedPoorly) {
              level = { label: "Validated out-of-sample", color: "emerald", pct: Math.max(level.pct, 80) };
            }
          }
          const isGood = level.color === "emerald";
          const isWarn = level.color === "amber";
          return (
            <Card className={!isGood ? (isWarn ? "border-amber-200" : "border-red-200") : ""}>
              <CardContent className="p-5">
                <div className="flex items-start gap-3">
                  <div className={`rounded-lg p-2 ${
                    isGood ? "bg-emerald-50" : isWarn ? "bg-amber-50" : "bg-red-50"
                  }`}>
                    {isGood ? (
                      <ShieldCheck className="h-5 w-5 text-emerald-600" />
                    ) : (
                      <ShieldAlert className={`h-5 w-5 ${isWarn ? "text-amber-600" : "text-red-600"}`} />
                    )}
                  </div>
                  <div className="flex-1">
                    <InfoTooltip
                      term="modelConfidence"
                      className="text-sm text-gray-500"
                    >
                      <span>Model Confidence</span>
                    </InfoTooltip>
                    <p className={`mt-0.5 text-xl font-bold ${
                      isGood ? "text-emerald-700" : isWarn ? "text-amber-700" : "text-red-700"
                    }`}>
                      {level.label}
                    </p>
                    {/* Confidence meter */}
                    <div className="mt-2 h-2 w-full rounded-full bg-gray-100">
                      <div
                        className={`h-2 rounded-full transition-all ${
                          isGood ? "bg-emerald-500" : isWarn ? "bg-amber-500" : "bg-red-500"
                        }`}
                        style={{ width: `${level.pct}%` }}
                      />
                    </div>
                    <div className="mt-1 flex justify-between text-[10px] text-gray-400">
                      <span>R² {(r2 * 100).toFixed(1)}%</span>
                      {oos_validation ? (
                        <span>Out-of-sample {(oos_validation.oos_mape * 100).toFixed(1)}%</span>
                      ) : (
                        <span>MAPE {(diagnostics.mape * 100).toFixed(1)}%</span>
                      )}
                    </div>
                    {!isGood && (
                      <p className="mt-1.5 text-[11px] leading-tight text-gray-500">
                        {convergedPoorly
                          ? "The model didn't converge (high R-hat or divergences), so these results are unreliable. Re-run in Full mode or with cleaner data."
                          : level.color === "red"
                          ? "Results are not statistically significant. Re-run with fewer channels or more data."
                          : "Results should be interpreted with caution."}
                      </p>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })()}
        <Card>
          <CardContent className="p-5">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-brand-50 p-2">
                <DollarSign className="h-5 w-5 text-brand-600" />
              </div>
              <div>
                <InfoTooltip term="roas" className="text-sm text-gray-500">
                  <span>Best ROAS</span>
                </InfoTooltip>
                <p className="mt-0.5 text-2xl font-bold text-gray-900">
                  ${bestRoas?.roas.mean.toFixed(2) ?? "N/A"}
                </p>
                <p className="text-xs text-gray-400">
                  {bestRoas ? formatChannelName(bestRoas.channel) : ""} channel
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-amber-50 p-2">
                <TrendingUp className="h-5 w-5 text-amber-600" />
              </div>
              <div>
                <InfoTooltip term="contribution" className="text-sm text-gray-500">
                  <span>Top Contributor</span>
                </InfoTooltip>
                <p className="mt-0.5 text-2xl font-bold text-gray-900">
                  {formatPercent(highestContrib?.contribution_share ?? 0)}
                </p>
                <p className="text-xs text-gray-400">
                  {highestContrib
                    ? formatChannelName(highestContrib.channel)
                    : ""}{" "}
                  of incremental revenue
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Revenue Decomposition Bar Chart */}
      <Card>
        <CardHeader>
          <CardTitle>Revenue Decomposition</CardTitle>
          <CardDescription>
            Share of total revenue by channel (top {MAX_BAR_CHANNELS} shown
            {channel_results.length > MAX_BAR_CHANNELS
              ? `, ${channel_results.length - MAX_BAR_CHANNELS} grouped as Other`
              : ""}
            )
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div style={{ height: barChartHeight }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={barData}
                layout="vertical"
                margin={{ top: 0, right: 60, bottom: 0, left: 200 }}
              >
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis
                  type="number"
                  domain={[0, "auto"]}
                  tickFormatter={(v: number) => `${(v * 100).toFixed(0)}%`}
                  fontSize={12}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={190}
                  tick={{ fontSize: 12 }}
                />
                <Tooltip
                  formatter={(value: number) => [
                    formatPercent(value),
                    "Contribution",
                  ]}
                  labelFormatter={(label: string) => label}
                />
                <Bar
                  dataKey="value"
                  radius={[0, 4, 4, 0]}
                  label={<BarLabel />}
                >
                  {barData.map((entry, index) => (
                    <Cell key={`bar-${index}`} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* Channel Recommendations Table */}
      <Card>
        <CardHeader>
          <CardTitle>Channel Recommendations</CardTitle>
          <CardDescription>
            Sorted by ROAS descending across all {channel_results.length}{" "}
            channels
            {calibration && calibration.n_tests > 0 && (
              <>
                {" · "}
                <span className="font-medium text-emerald-700">
                  {calibration.calibrated_channels.length} channel
                  {calibration.calibrated_channels.length === 1 ? "" : "s"} experimentally validated
                </span>
              </>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 border-b border-gray-200 bg-gray-50">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium text-gray-600">
                    Channel
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium text-gray-600">
                    Share
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium text-gray-600">
                    <InfoTooltip term="roas"><span>ROAS</span></InfoTooltip>
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium text-gray-600">
                    <InfoTooltip term="saturation"><span>Sat. %</span></InfoTooltip>
                  </th>
                  <th className="px-4 py-2.5 text-left font-medium text-gray-600">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedByRoas.map((ch, index) => (
                  <tr
                    key={ch.channel}
                    className={
                      index % 2 === 0 ? "bg-white" : "bg-gray-50/60"
                    }
                  >
                    <td className="whitespace-nowrap px-4 py-2 font-medium text-gray-900">
                      <span className="inline-flex items-center gap-1.5">
                        {formatChannelName(ch.channel)}
                        {ch.calibrated && (
                          <span
                            title="ROAS anchored to an experiment (causal, not just correlational)"
                            className="rounded bg-emerald-100 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-emerald-700"
                          >
                            cal
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right text-gray-700">
                      {formatPercent(ch.contribution_share)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right text-gray-700">
                      {formatSmallCurrency(ch.roas.mean)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right text-gray-700">
                      {(ch.saturation_pct * 100).toFixed(0)}%
                    </td>
                    <td
                      className="max-w-[260px] truncate px-4 py-2 text-gray-500"
                      title={ch.recommendation}
                    >
                      {ch.recommendation.length > 80
                        ? `${ch.recommendation.slice(0, 80)}...`
                        : ch.recommendation}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* NL Summary */}
      <Card className="border-brand-100 bg-brand-50/20">
        <CardContent className="flex items-start gap-4 p-5">
          <div className="rounded-lg bg-brand-100 p-2">
            <Lightbulb className="h-5 w-5 text-brand-600" />
          </div>
          <div className="flex-1">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-gray-900">AI Summary</p>
              <button
                onClick={handleCopySummary}
                className="rounded-md p-1.5 text-gray-400 hover:bg-brand-100 hover:text-brand-600 transition-colors"
                title="Copy summary to clipboard"
              >
                <Copy className="h-4 w-4" />
              </button>
            </div>
            <MarkdownLite content={summary_text} className="mt-1" />
            <div className="mt-3 rounded-lg bg-white/60 p-3">
              <p className="text-xs font-medium text-gray-700">
                Top Recommendation
              </p>
              <p className="mt-0.5 text-sm text-gray-600">
                {top_recommendation}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

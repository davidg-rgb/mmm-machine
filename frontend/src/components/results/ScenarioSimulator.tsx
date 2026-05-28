import { useState, useEffect, useMemo, useRef } from "react";
import Plot from "@/lib/plotly";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  Button,
  InfoTooltip,
} from "@/components/shared";
import type { ModelResults, ScenarioResult } from "@/types";
import { simulateScenario } from "@/services/api";
import {
  formatCompactCurrency,
  formatChannelName,
  formatSmallCurrency,
} from "@/lib/utils";
import { RotateCcw, TrendingUp, TrendingDown, AlertTriangle } from "lucide-react";

interface ScenarioSimulatorProps {
  runId: string;
  results: ModelResults;
}

/**
 * What-if budget simulator. The user drags each channel's weekly spend and sees
 * the model's predicted revenue (with an uncertainty band) versus today —
 * driven by the same fitted response curves as the optimiser, so the two never
 * disagree. The marginal ROAS shown next to each slider is the decision signal:
 * keep feeding a channel while its next-dollar return stays high.
 */
export default function ScenarioSimulator({ runId, results }: ScenarioSimulatorProps) {
  const curves = results.response_curves;
  const channels = useMemo(
    () => Object.keys(curves).sort((a, b) => (curves[b]!.current_spend) - (curves[a]!.current_spend)),
    [curves],
  );

  const currentSpend = useMemo(() => {
    const m: Record<string, number> = {};
    for (const ch of channels) m[ch] = curves[ch]!.current_spend;
    return m;
  }, [channels, curves]);

  const [allocations, setAllocations] = useState<Record<string, number>>(currentSpend);
  const [result, setResult] = useState<ScenarioResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const totalCurrent = useMemo(
    () => Object.values(currentSpend).reduce((s, v) => s + v, 0),
    [currentSpend],
  );
  const totalAllocated = useMemo(
    () => Object.values(allocations).reduce((s, v) => s + v, 0),
    [allocations],
  );

  // Debounced simulation as sliders move (the curves live server-side).
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await simulateScenario(runId, allocations);
        setResult(res);
      } catch {
        setError("Could not simulate this scenario. Please try again.");
      } finally {
        setLoading(false);
      }
    }, 350);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [allocations, runId]);

  function setChannel(ch: string, value: number) {
    setAllocations((prev) => ({ ...prev, [ch]: Math.max(0, value) }));
  }

  function reset() {
    setAllocations(currentSpend);
  }

  const delta = result?.delta_contribution ?? 0;
  const deltaPct = result?.delta_pct ?? 0;
  const positive = delta >= 0;
  const budgetDiff = totalAllocated - totalCurrent;

  // Current vs scenario contribution per channel (Plotly grouped bars + band).
  const chartData = useMemo(() => {
    if (!result) return [];
    const names = result.channels.map((c) => formatChannelName(c.channel));
    return [
      {
        x: names,
        y: result.current_channels.map((c) => c.predicted_contribution),
        type: "bar" as const,
        name: "Current",
        marker: { color: "#cbd5e1" },
      },
      {
        x: names,
        y: result.channels.map((c) => c.predicted_contribution),
        type: "bar" as const,
        name: "Scenario",
        marker: { color: "#4c6ef5" },
        error_y: {
          type: "data" as const,
          symmetric: false,
          array: result.channels.map((c) => c.predicted_contribution_upper - c.predicted_contribution),
          arrayminus: result.channels.map((c) => c.predicted_contribution - c.predicted_contribution_lower),
          color: "#364fc7",
          thickness: 1.2,
          width: 3,
        },
      },
    ];
  }, [result]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          What-If Scenario Simulator <InfoTooltip term="scenario" />
        </CardTitle>
        <CardDescription>
          Drag each channel's weekly spend to see predicted revenue and its uncertainty band, before
          committing budget. Watch the marginal ROAS — keep spending while the next dollar pays back.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/* Outcome summary */}
        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
            <p className="text-xs text-gray-500">Predicted weekly revenue</p>
            <p className="mt-0.5 text-xl font-bold text-gray-900">
              {result ? formatCompactCurrency(result.predicted_total_revenue) : "—"}
            </p>
            {result && (
              <p className="mt-0.5 text-[11px] text-gray-400">
                band {formatCompactCurrency(result.base_weekly_mean + result.total_contribution_lower)} –{" "}
                {formatCompactCurrency(result.base_weekly_mean + result.total_contribution_upper)}
              </p>
            )}
          </div>
          <div
            className={`rounded-lg border p-4 ${
              positive ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"
            }`}
          >
            <p className="text-xs text-gray-500">Change in marketing contribution</p>
            <p
              className={`mt-0.5 flex items-center gap-1 text-xl font-bold ${
                positive ? "text-emerald-700" : "text-red-700"
              }`}
            >
              {positive ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
              {positive ? "+" : ""}
              {formatCompactCurrency(delta)}/wk
            </p>
            <p className="mt-0.5 text-[11px] text-gray-400">
              {positive ? "+" : ""}
              {deltaPct.toFixed(1)}% vs current allocation
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
            <p className="text-xs text-gray-500">Total weekly spend</p>
            <p className="mt-0.5 text-xl font-bold text-gray-900">
              {formatCompactCurrency(totalAllocated)}
            </p>
            <p className="mt-0.5 text-[11px] text-gray-400">
              {budgetDiff === 0
                ? "same budget"
                : `${budgetDiff > 0 ? "+" : ""}${formatCompactCurrency(budgetDiff)} vs current`}
            </p>
          </div>
        </div>

        {result?.any_extrapolated && (
          <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              One or more channels are set beyond the spend range the model observed. The curve is
              extrapolated there, so those predictions are less reliable.
            </span>
          </div>
        )}

        {/* Sliders */}
        <div className="space-y-4">
          {channels.map((ch) => {
            const cur = currentSpend[ch]!;
            const max = Math.max(cur * 2, 1);
            const val = allocations[ch] ?? cur;
            const point = result?.channels.find((c) => c.channel === ch);
            const changed = Math.abs(val - cur) > 0.01;
            return (
              <div key={ch} className="rounded-lg border border-gray-100 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium text-gray-800">{formatChannelName(ch)}</span>
                  <div className="flex items-center gap-3 text-xs">
                    {point && (
                      <span className="text-gray-500">
                        marginal ROAS{" "}
                        <span
                          className={`font-semibold ${
                            point.marginal_roas >= 1 ? "text-emerald-600" : "text-red-600"
                          }`}
                        >
                          {formatSmallCurrency(point.marginal_roas)}
                        </span>
                      </span>
                    )}
                    <span className={changed ? "font-semibold text-brand-600" : "text-gray-500"}>
                      {formatCompactCurrency(val)}/wk
                    </span>
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={max}
                  step={Math.max(1, Math.round(max / 200))}
                  value={Math.min(val, max)}
                  onChange={(e) => setChannel(ch, Number(e.target.value))}
                  className="h-2 w-full cursor-pointer appearance-none rounded-full bg-gray-200 accent-brand-600"
                  aria-label={`${formatChannelName(ch)} weekly spend`}
                />
                <div className="mt-1 flex justify-between text-[10px] text-gray-400">
                  <span>$0</span>
                  <span>current {formatCompactCurrency(cur)}</span>
                  <span>{formatCompactCurrency(max)}</span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex items-center justify-between">
          <Button variant="ghost" size="sm" onClick={reset}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            Reset to current
          </Button>
          {loading && <span className="text-xs text-gray-400">Simulating…</span>}
          {error && <span className="text-xs text-red-500">{error}</span>}
        </div>

        {/* Per-channel comparison chart */}
        {result && (
          <div className="mt-5 h-72">
            <Plot
              data={chartData as any[]}
              layout={{
                autosize: true,
                barmode: "group",
                margin: { l: 60, r: 20, t: 10, b: 60 },
                yaxis: { title: "Weekly contribution ($)", tickprefix: "$", tickformat: ",.0f" },
                xaxis: { tickangle: -25 },
                legend: { orientation: "h", y: -0.25, font: { size: 11 } },
                plot_bgcolor: "white",
                paper_bgcolor: "white",
                font: { family: "Inter, system-ui, sans-serif", size: 12 },
              }}
              config={{ displayModeBar: false, responsive: true }}
              useResizeHandler
              style={{ width: "100%", height: "100%" }}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

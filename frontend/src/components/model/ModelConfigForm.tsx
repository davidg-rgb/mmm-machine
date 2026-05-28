import { useState } from "react";
import { Zap, FlaskConical, Info, Plus, Trash2, ShieldCheck } from "lucide-react";
import { Button, Card, CardContent } from "@/components/shared";
import { useModelStore } from "@/store/model";
import { cn, formatChannelName } from "@/lib/utils";
import type { ModelRunConfig, LiftTestInput } from "@/types";

interface ModelConfigFormProps {
  datasetId: string;
  channels?: string[];
  onSubmit: (config: ModelRunConfig) => void;
}

export default function ModelConfigForm({
  datasetId,
  channels = [],
  onSubmit,
}: ModelConfigFormProps) {
  const { config, setConfig } = useModelStore();
  const [name, setName] = useState("");
  const [validateHoldout, setValidateHoldout] = useState(false);
  const [holdoutWeeks, setHoldoutWeeks] = useState(8);
  const [crossValidate, setCrossValidate] = useState(false);
  const [liftTests, setLiftTests] = useState<LiftTestInput[]>([]);

  function addLiftTest() {
    setLiftTests((prev) => [
      ...prev,
      {
        channel: channels[0] ?? "",
        spend_change: 0,
        observed_lift: 0,
        test_date: "",
      },
    ]);
  }

  function updateLiftTest(i: number, patch: Partial<LiftTestInput>) {
    setLiftTests((prev) => prev.map((t, idx) => (idx === i ? { ...t, ...patch } : t)));
  }

  function removeLiftTest(i: number) {
    setLiftTests((prev) => prev.filter((_, idx) => idx !== i));
  }

  function handleSubmit() {
    // Only send well-formed lift tests (a channel + positive spend & lift).
    const cleanLiftTests = liftTests
      .filter((t) => t.channel && t.spend_change > 0 && t.observed_lift > 0)
      .map((t) => ({
        channel: t.channel,
        spend_change: t.spend_change,
        observed_lift: t.observed_lift,
        test_date: t.test_date || null,
      }));

    const runConfig: ModelRunConfig = {
      dataset_id: datasetId,
      name: name || `Run ${new Date().toLocaleDateString()}`,
      adstock_type: config.adstock_type,
      saturation_type: config.saturation_type,
      n_samples: config.mode === "quick" ? 500 : 2000,
      n_chains: config.mode === "quick" ? 2 : 4,
      target_accept: 0.9,
      yearly_seasonality: config.yearly_seasonality,
      mode: config.mode,
      holdout_weeks: validateHoldout ? holdoutWeeks : 0,
      cross_validate: validateHoldout && crossValidate,
      lift_tests: cleanLiftTests,
    };
    onSubmit(runConfig);
  }

  return (
    <div className="space-y-5">
      {/* Run Name */}
      <div>
        <label htmlFor="run-name" className="mb-1.5 block text-sm font-medium text-gray-700">
          Run Name
        </label>
        <input
          id="run-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={`Run ${new Date().toLocaleDateString()}`}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
        />
      </div>

      {/* Mode Toggle */}
      <div>
        <p className="mb-2 block text-sm font-medium text-gray-700">
          Run Mode
        </p>
        <div className="grid grid-cols-2 gap-3">
          <button
            onClick={() => setConfig({ mode: "quick" })}
            className={cn(
              "flex items-center gap-3 rounded-xl border-2 p-4 text-left transition-colors",
              config.mode === "quick"
                ? "border-brand-500 bg-brand-50"
                : "border-gray-200 hover:border-gray-300",
            )}
            aria-label="Select quick mode - 3 minutes, 500 samples"
            aria-pressed={config.mode === "quick"}
          >
            <div
              className={cn(
                "rounded-lg p-2",
                config.mode === "quick" ? "bg-brand-100" : "bg-gray-100",
              )}
            >
              <Zap
                className={cn(
                  "h-5 w-5",
                  config.mode === "quick" ? "text-brand-600" : "text-gray-400",
                )}
              />
            </div>
            <div>
              <p className="text-sm font-medium text-gray-900">Quick</p>
              <p className="text-xs text-gray-500">~3 min, 500 samples</p>
            </div>
          </button>
          <button
            onClick={() => setConfig({ mode: "full" })}
            className={cn(
              "flex items-center gap-3 rounded-xl border-2 p-4 text-left transition-colors",
              config.mode === "full"
                ? "border-brand-500 bg-brand-50"
                : "border-gray-200 hover:border-gray-300",
            )}
            aria-label="Select full mode - 12 minutes, 2000 samples"
            aria-pressed={config.mode === "full"}
          >
            <div
              className={cn(
                "rounded-lg p-2",
                config.mode === "full" ? "bg-brand-100" : "bg-gray-100",
              )}
            >
              <FlaskConical
                className={cn(
                  "h-5 w-5",
                  config.mode === "full" ? "text-brand-600" : "text-gray-400",
                )}
              />
            </div>
            <div>
              <p className="text-sm font-medium text-gray-900">Full</p>
              <p className="text-xs text-gray-500">~12 min, 2000 samples</p>
            </div>
          </button>
        </div>
      </div>

      {/* Adstock Type */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-gray-900">Adstock Type</p>
              <p className="text-xs text-gray-500">
                How advertising effects decay over time
              </p>
            </div>
            <div className="flex rounded-lg border border-gray-200 p-0.5">
              <button
                onClick={() => setConfig({ adstock_type: "geometric" })}
                className={cn(
                  "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                  config.adstock_type === "geometric"
                    ? "bg-brand-600 text-white"
                    : "text-gray-500 hover:text-gray-700",
                )}
                aria-label="Select geometric adstock type"
                aria-pressed={config.adstock_type === "geometric"}
              >
                Geometric
              </button>
              <button
                onClick={() => setConfig({ adstock_type: "weibull" })}
                className={cn(
                  "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                  config.adstock_type === "weibull"
                    ? "bg-brand-600 text-white"
                    : "text-gray-500 hover:text-gray-700",
                )}
                aria-label="Select weibull adstock type"
                aria-pressed={config.adstock_type === "weibull"}
              >
                Weibull
              </button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Saturation Type */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-gray-900">
                Saturation Type
              </p>
              <p className="text-xs text-gray-500">
                How channels reach diminishing returns
              </p>
            </div>
            <div className="flex rounded-lg border border-gray-200 p-0.5">
              <button
                onClick={() => setConfig({ saturation_type: "logistic" })}
                className={cn(
                  "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                  config.saturation_type === "logistic"
                    ? "bg-brand-600 text-white"
                    : "text-gray-500 hover:text-gray-700",
                )}
                aria-label="Select logistic saturation type"
                aria-pressed={config.saturation_type === "logistic"}
              >
                Logistic
              </button>
              <button
                onClick={() => setConfig({ saturation_type: "hill" })}
                className={cn(
                  "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                  config.saturation_type === "hill"
                    ? "bg-brand-600 text-white"
                    : "text-gray-500 hover:text-gray-700",
                )}
                aria-label="Select hill saturation type"
                aria-pressed={config.saturation_type === "hill"}
              >
                Hill
              </button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Seasonality */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-gray-900">
                Yearly Seasonality
              </p>
              <p className="text-xs text-gray-500">
                Account for seasonal patterns in your data
              </p>
            </div>
            <button
              onClick={() =>
                setConfig({ yearly_seasonality: config.yearly_seasonality > 0 ? 0 : 2 })
              }
              className={cn(
                "relative h-6 w-11 rounded-full transition-colors",
                config.yearly_seasonality > 0 ? "bg-brand-600" : "bg-gray-300",
              )}
              aria-label="Toggle yearly seasonality"
              aria-pressed={config.yearly_seasonality > 0}
            >
              <span
                className={cn(
                  "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform",
                  config.yearly_seasonality > 0 && "translate-x-5",
                )}
              />
            </button>
          </div>
        </CardContent>
      </Card>

      {/* Out-of-sample validation */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 text-emerald-600" />
              <div>
                <p className="text-sm font-medium text-gray-900">Validate out-of-sample</p>
                <p className="text-xs text-gray-500">
                  Refit without the last few weeks and forecast them — the real accuracy test.
                  Roughly doubles run time.
                </p>
              </div>
            </div>
            <button
              onClick={() => setValidateHoldout((v) => !v)}
              className={cn(
                "relative h-6 w-11 shrink-0 rounded-full transition-colors",
                validateHoldout ? "bg-brand-600" : "bg-gray-300",
              )}
              aria-label="Toggle out-of-sample validation"
              aria-pressed={validateHoldout}
            >
              <span
                className={cn(
                  "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform",
                  validateHoldout && "translate-x-5",
                )}
              />
            </button>
          </div>
          {validateHoldout && (
            <div className="mt-3 space-y-3 border-t border-gray-100 pt-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-gray-700">Holdout weeks</label>
                <select
                  value={holdoutWeeks}
                  onChange={(e) => setHoldoutWeeks(Number(e.target.value))}
                  className="rounded-md border border-gray-300 px-2 py-1 text-xs focus:border-brand-500 focus:outline-none"
                >
                  {[4, 6, 8, 12].map((w) => (
                    <option key={w} value={w}>
                      {w} weeks
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs text-gray-600">
                <input
                  type="checkbox"
                  checked={crossValidate}
                  onChange={(e) => setCrossValidate(e.target.checked)}
                  className="rounded border-gray-300 text-brand-600 focus:ring-brand-500"
                />
                Also run chronological cross-validation (3 folds — slower, more robust)
              </label>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Experiment calibration */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-start gap-2">
            <FlaskConical className="mt-0.5 h-4 w-4 text-emerald-600" />
            <div className="flex-1">
              <p className="text-sm font-medium text-gray-900">Experiment calibration</p>
              <p className="text-xs text-gray-500">
                Add lift / geo-test results to anchor channels to measured causal effect. Optional
                but the strongest way to make ROAS defensible.
              </p>
            </div>
          </div>

          {liftTests.length > 0 && (
            <div className="mt-3 space-y-3">
              {liftTests.map((t, i) => (
                <div key={i} className="rounded-lg border border-gray-100 p-3">
                  <div className="flex items-center justify-between">
                    <select
                      value={t.channel}
                      onChange={(e) => updateLiftTest(i, { channel: e.target.value })}
                      className="rounded-md border border-gray-300 px-2 py-1 text-xs focus:border-brand-500 focus:outline-none"
                    >
                      {channels.length === 0 && <option value="">No channels</option>}
                      {channels.map((c) => (
                        <option key={c} value={c}>
                          {formatChannelName(c)}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => removeLiftTest(i)}
                      className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-500"
                      title="Remove"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] text-gray-500">Extra spend ($/wk)</label>
                      <input
                        type="number"
                        min={0}
                        value={t.spend_change || ""}
                        onChange={(e) => updateLiftTest(i, { spend_change: Number(e.target.value) })}
                        className="w-full rounded-md border border-gray-300 px-2 py-1 text-xs focus:border-brand-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-gray-500">Observed lift ($)</label>
                      <input
                        type="number"
                        min={0}
                        value={t.observed_lift || ""}
                        onChange={(e) => updateLiftTest(i, { observed_lift: Number(e.target.value) })}
                        className="w-full rounded-md border border-gray-300 px-2 py-1 text-xs focus:border-brand-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-gray-500">Test ended (opt.)</label>
                      <input
                        type="date"
                        value={t.test_date ?? ""}
                        onChange={(e) => updateLiftTest(i, { test_date: e.target.value })}
                        className="w-full rounded-md border border-gray-300 px-2 py-1 text-xs focus:border-brand-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <button
            onClick={addLiftTest}
            disabled={channels.length === 0}
            className="mt-3 flex items-center gap-1.5 text-xs font-medium text-brand-600 hover:text-brand-700 disabled:cursor-not-allowed disabled:text-gray-300"
          >
            <Plus className="h-3.5 w-3.5" />
            Add lift test
          </button>
        </CardContent>
      </Card>

      {/* Info note */}
      <div className="flex items-start gap-2 rounded-lg bg-blue-50 p-3 text-xs text-blue-700">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <p>
          {config.mode === "quick"
            ? "Quick mode uses fewer samples (500) and chains (2) for faster iteration. Good for initial exploration."
            : "Full mode uses 2000 samples across 4 chains for publication-quality results. Recommended for final analysis."}
        </p>
      </div>

      <Button onClick={handleSubmit} className="w-full">
        Start Model Run
      </Button>
    </div>
  );
}

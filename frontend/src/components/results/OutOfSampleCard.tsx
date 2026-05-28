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
import { ShieldCheck, ShieldAlert, AlertTriangle } from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  Badge,
  InfoTooltip,
} from "@/components/shared";
import type { OOSValidation } from "@/types";
import { formatCurrency } from "@/lib/utils";

interface OutOfSampleCardProps {
  oos: OOSValidation;
}

const STATUS_META = {
  strong: { label: "Strong", variant: "success" as const, color: "text-emerald-700" },
  acceptable: { label: "Acceptable", variant: "warning" as const, color: "text-amber-700" },
  weak: { label: "Weak", variant: "error" as const, color: "text-red-700" },
};

export default function OutOfSampleCard({ oos }: OutOfSampleCardProps) {
  const meta = STATUS_META[oos.status];
  const oosPct = oos.oos_mape * 100;
  const inPct = oos.in_sample_mape * 100;
  // Overfitting signature: fits the training weeks far better than the holdout.
  const gap = oosPct - inPct;
  const overfit = gap > 7 && oos.oos_mape > 0.15;

  const chartData = oos.dates.map((date, i) => ({
    date: date.slice(5),
    actual: oos.actual[i] ?? 0,
    predicted: oos.predicted[i] ?? 0,
    hdi_lower: oos.predicted_hdi_lower[i] ?? 0,
    hdi_upper: oos.predicted_hdi_upper[i] ?? 0,
  }));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Out-of-Sample Accuracy <InfoTooltip term="outOfSample" />
          <Badge variant={meta.variant}>{meta.label}</Badge>
        </CardTitle>
        <CardDescription>
          The model was retrained without the last {oos.holdout_weeks} weeks, then asked to forecast
          them — the real test of whether it generalises.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-gray-200 p-4">
            <div className="flex items-center gap-2">
              {oos.status === "strong" ? (
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
              ) : (
                <ShieldAlert className={`h-4 w-4 ${oos.status === "weak" ? "text-red-600" : "text-amber-600"}`} />
              )}
              <p className="text-xs text-gray-500">Out-of-sample error</p>
            </div>
            <p className={`mt-0.5 text-2xl font-bold ${meta.color}`}>{oosPct.toFixed(1)}%</p>
            <p className="mt-0.5 text-[11px] text-gray-400">
              under 10% strong · under 15% acceptable
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 p-4">
            <p className="text-xs text-gray-500">In-sample error</p>
            <p className="mt-0.5 text-2xl font-bold text-gray-700">{inPct.toFixed(1)}%</p>
            <p className="mt-0.5 text-[11px] text-gray-400">on the training weeks</p>
          </div>
          <div className="rounded-lg border border-gray-200 p-4">
            <p className="text-xs text-gray-500">Forecast uncertainty</p>
            <p className="mt-0.5 text-2xl font-bold text-gray-700">
              ±{(oos.band_width * 100).toFixed(0)}%
            </p>
            <p className="mt-0.5 text-[11px] text-gray-400">typical credible band width</p>
          </div>
        </div>

        {overfit && (
          <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              The model fits the training weeks much better than the held-out weeks (
              {inPct.toFixed(1)}% vs {oosPct.toFixed(1)}%) — a sign of overfitting. Consider fewer
              channels, more history, or stronger priors before trusting the forecasts.
            </span>
          </div>
        )}

        {/* Holdout forecast vs actual */}
        <p className="mb-2 text-sm font-medium text-gray-700">Holdout forecast vs actual</p>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} />
              <YAxis tickFormatter={(v: number) => `$${(v / 1000).toFixed(0)}k`} />
              <Tooltip formatter={(v: number, name: string) => [formatCurrency(v), name]} />
              <Area
                type="monotone"
                dataKey="hdi_upper"
                stroke="none"
                fill="#bac8ff"
                fillOpacity={0.3}
                name="Forecast band (high)"
              />
              <Area
                type="monotone"
                dataKey="hdi_lower"
                stroke="none"
                fill="#ffffff"
                fillOpacity={1}
                name="Forecast band (low)"
              />
              <Line
                type="monotone"
                dataKey="actual"
                stroke="#1e293b"
                strokeWidth={2}
                dot={{ r: 2 }}
                name="Actual"
              />
              <Line
                type="monotone"
                dataKey="predicted"
                stroke="#4c6ef5"
                strokeWidth={2}
                strokeDasharray="4 2"
                dot={false}
                name="Forecast"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* Cross-validation folds */}
        {oos.cv_folds.length > 0 && (
          <div className="mt-5">
            <p className="mb-2 text-sm font-medium text-gray-700">
              Chronological cross-validation
              {oos.cv_mape_mean != null && (
                <span className="ml-2 font-normal text-gray-400">
                  mean OOS-MAPE {(oos.cv_mape_mean * 100).toFixed(1)}%
                </span>
              )}
            </p>
            <div className="overflow-hidden rounded-lg border border-gray-200">
              <table className="min-w-full divide-y divide-gray-200 text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                      Fold
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                      Train weeks
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                      Horizon
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                      OOS-MAPE
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {oos.cv_folds.map((f, i) => (
                    <tr key={i}>
                      <td className="px-4 py-2 text-gray-700">{i + 1}</td>
                      <td className="px-4 py-2 font-mono text-gray-600">{f.train_weeks}</td>
                      <td className="px-4 py-2 font-mono text-gray-600">{f.horizon_weeks}w</td>
                      <td className="px-4 py-2 font-mono text-gray-700">
                        {(f.oos_mape * 100).toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

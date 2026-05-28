import { FlaskConical } from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  Badge,
  InfoTooltip,
} from "@/components/shared";
import type { Calibration } from "@/types";
import { formatChannelName, formatCompactCurrency } from "@/lib/utils";

interface CalibrationCardProps {
  calibration: Calibration;
}

/**
 * Shows which channels were anchored to experiment results and how much each
 * test still counts after time-decay. This is the "causal evidence" that turns
 * a correlational MMM into one an executive can defend.
 */
export default function CalibrationCard({ calibration }: CalibrationCardProps) {
  return (
    <Card className="border-emerald-100">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FlaskConical className="h-5 w-5 text-emerald-600" />
          Experiment Calibration <InfoTooltip term="calibration" />
        </CardTitle>
        <CardDescription>
          {calibration.n_tests} experiment{calibration.n_tests === 1 ? "" : "s"} anchored this model
          to measured causal lift. Calibrated channels are experimentally validated, not just
          correlational. Tests decay with a {calibration.half_life_weeks.toFixed(0)}-week half-life.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="mb-4 flex flex-wrap gap-1.5">
          {calibration.calibrated_channels.map((ch) => (
            <Badge key={ch} variant="success">
              {formatChannelName(ch)}
            </Badge>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                  Channel
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                  Spend change
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                  Observed lift
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                  Test age
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                  Weight
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 bg-white">
              {calibration.applied_tests.map((t, i) => (
                <tr key={i}>
                  <td className="px-4 py-2 font-medium text-gray-900">
                    {formatChannelName(t.channel)}
                  </td>
                  <td className="px-4 py-2 font-mono text-gray-600">
                    +{formatCompactCurrency(t.spend_change)}
                  </td>
                  <td className="px-4 py-2 font-mono text-gray-600">
                    +{formatCompactCurrency(t.observed_lift)}
                  </td>
                  <td className="px-4 py-2 text-gray-600">
                    {t.age_weeks === 0 ? "current" : `${t.age_weeks.toFixed(0)}w ago`}
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-16 rounded-full bg-gray-100">
                        <div
                          className="h-1.5 rounded-full bg-emerald-500"
                          style={{ width: `${Math.round(t.decay_weight * 100)}%` }}
                        />
                      </div>
                      <span className="font-mono text-xs text-gray-500">
                        {Math.round(t.decay_weight * 100)}%
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

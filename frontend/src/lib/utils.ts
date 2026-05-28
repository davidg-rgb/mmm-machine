import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatCompactCurrency(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}k`;
  return `${sign}$${Math.round(abs)}`;
}

export function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

/** "google_display_clicks" → "Google Display Clicks" */
export function formatChannelName(raw: string): string {
  return raw
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** Format very small currency values without "$0 $0 $0" repetition */
export function formatSmallCurrency(value: number): string {
  const abs = Math.abs(value);
  if (abs === 0) return "$0.00";
  if (abs < 0.01) return `$${value.toFixed(4)}`;
  if (abs < 1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(2)}`;
}

export function getStatusBadgeVariant(
  status: string,
): "success" | "warning" | "error" | "info" | "brand" | "default" {
  switch (status) {
    case "completed":
      return "success";
    case "fitting":
    case "preprocessing":
    case "postprocessing":
      return "brand";
    case "queued":
      return "info";
    case "failed":
      return "error";
    case "validated":
      return "success";
    case "uploaded":
      return "info";
    case "validation_error":
      return "error";
    default:
      return "default";
  }
}

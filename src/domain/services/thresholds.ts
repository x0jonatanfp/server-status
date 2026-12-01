import type { DisplayColors, MetricThreshold } from "../entities/inventory.ts";
import type { ServiceState } from "../entities/service-status.ts";

export type Level = "ok" | "warning" | "critical" | "unknown";

const RANK: Record<Level, number> = { unknown: 0, ok: 1, warning: 2, critical: 3 };

function levelFrom(value: number, warn: number, crit: number): Level {
  if (value >= crit) return "critical";
  if (value >= warn) return "warning";
  return "ok";
}

export function levelFromThreshold(
  value: number | null,
  threshold: MetricThreshold | undefined,
): Level {
  if (value === null || threshold === undefined) return "unknown";
  return levelFrom(value, threshold.warn, threshold.crit);
}

export function levelFromTemperature(
  celsius: number | null,
  warn: number,
  crit: number,
): Level {
  if (celsius === null) return "unknown";
  return levelFrom(celsius, warn, crit);
}

export function levelFromServiceState(state: ServiceState): Level {
  switch (state) {
    case "active":
    case "reloading":
      return "ok";
    case "failed":
      return "critical";
    default:
      return "warning";
  }
}

export function levelFromWebsite(up: boolean): Level {
  return up ? "ok" : "warning";
}

export function worstLevel(levels: Level[]): Level {
  const known = levels.filter((level) => level !== "unknown");
  if (known.length === 0) return levels.length > 0 ? "warning" : "ok";
  return known.reduce((worst, level) => (RANK[level] > RANK[worst] ? level : worst), "ok");
}

export function levelMark(level: Level): string {
  switch (level) {
    case "critical":
      return "❌";
    case "warning":
      return "⚠️";
    case "unknown":
      return "❔";
    default:
      return "✅";
  }
}

export function stateMark(state: ServiceState): string {
  switch (state) {
    case "active":
    case "reloading":
      return "✅";
    case "failed":
      return "❌";
    case "unknown":
      return "❔";
    default:
      return "⚠️";
  }
}

export function accentColorFromHex(hex: string): number {
  return Number.parseInt(hex.slice(1), 16);
}

export function accentColor(level: Level, colors: DisplayColors): number {
  const hex =
    level === "critical" ? colors.critical : level === "warning" ? colors.warning : colors.ok;
  return accentColorFromHex(hex);
}

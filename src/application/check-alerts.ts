import type { Alert, AlertSeverity } from "../domain/entities/alert.ts";
import type { AlertSettings, MetricKey, MetricThreshold } from "../domain/entities/inventory.ts";
import type { StatusSnapshot } from "../domain/entities/status-snapshot.ts";
import type { DiskUsage } from "../domain/entities/system-metrics.ts";
import { formatCelsius, formatMilliseconds, formatPercent } from "../domain/services/format.ts";

export interface AlertCheckerOptions {
  settings: AlertSettings;
  now?: () => number;
}

const METRIC_LABELS: Record<MetricKey, string> = {
  cpu_percent: "🧠 CPU",
  memory_percent: "💾 RAM",
  disk_percent: "💽 Disco",
  ping_ms: "📡 Latencia del bot",
};

interface MetricReading {
  key: MetricKey;
  value: number | null;
  mount?: string;
}

export class AlertChecker {
  private readonly options: AlertCheckerOptions;
  private readonly lastSentAt = new Map<string, number>();

  constructor(options: AlertCheckerOptions) {
    this.options = options;
  }

  check(snapshot: StatusSnapshot): Alert[] {
    const now = this.now();
    const cooldownMs = this.options.settings.cooldownMinutes * 60_000;
    const emitted: Alert[] = [];

    for (const alert of collectAlerts(snapshot, this.options.settings.thresholds)) {
      const cooldownKey = `${alert.key}:${alert.severity}`;
      const lastSent = this.lastSentAt.get(cooldownKey);
      if (lastSent !== undefined && now - lastSent < cooldownMs) continue;
      this.lastSentAt.set(cooldownKey, now);
      emitted.push(alert);
    }

    return emitted;
  }

  reset(): void {
    this.lastSentAt.clear();
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }
}

function collectAlerts(
  snapshot: StatusSnapshot,
  thresholds: Record<MetricKey, MetricThreshold>,
): Alert[] {
  const alerts: Alert[] = [];

  const fullest = fullestDisk(snapshot.system.disks);
  const metrics: MetricReading[] = [
    { key: "cpu_percent", value: snapshot.system.cpuPercent },
    { key: "memory_percent", value: snapshot.system.memory?.percent ?? null },
    {
      key: "disk_percent",
      value: fullest?.percent ?? null,
      ...(fullest === null ? {} : { mount: fullest.mount }),
    },
    { key: "ping_ms", value: snapshot.bot.pingMs },
  ];

  for (const metric of metrics) {
    const threshold = thresholds[metric.key];
    if (metric.value === null || threshold === undefined) continue;
    const severity = severityOf(metric.value, threshold);
    if (severity === null) continue;

    alerts.push({
      key: `metric:${metric.key}`,
      severity,
      title: `${METRIC_LABELS[metric.key]}${metric.mount === undefined ? "" : ` ${metric.mount}`} fuera de rango`,
      detail: `${formatByMetric(metric.key, metric.value)} (aviso a partir de ${formatByMetric(metric.key, threshold.warn)}, crítico a partir de ${formatByMetric(metric.key, threshold.crit)})`,
    });
  }

  for (const reading of snapshot.temperatures) {
    if (reading.celsius === null) continue;
    const severity = severityOf(reading.celsius, { warn: reading.warn, crit: reading.crit });
    if (severity === null) continue;

    alerts.push({
      key: `temperature:${reading.name}`,
      severity,
      title: `🌡️ ${reading.name} caliente`,
      detail: `${formatCelsius(reading.celsius)} (aviso a partir de ${formatCelsius(reading.warn)}, crítico a partir de ${formatCelsius(reading.crit)})`,
    });
  }

  return alerts;
}

function fullestDisk(disks: DiskUsage[]): DiskUsage | null {
  return disks.reduce<DiskUsage | null>(
    (worst, disk) => (worst === null || disk.percent > worst.percent ? disk : worst),
    null,
  );
}

function severityOf(value: number, threshold: MetricThreshold): AlertSeverity | null {
  if (value >= threshold.crit) return "critical";
  if (value >= threshold.warn) return "warning";
  return null;
}

function formatByMetric(key: MetricKey, value: number): string {
  return key === "ping_ms" ? formatMilliseconds(value) : formatPercent(value);
}

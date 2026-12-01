import type { SystemMetrics } from "../entities/system-metrics.ts";

export interface MetricsPort {
  collect(): Promise<SystemMetrics>;
}

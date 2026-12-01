import si from "systeminformation";

import type { SystemMetrics } from "../../domain/entities/system-metrics.ts";
import type { MetricsPort } from "../../domain/ports/metrics.ts";
import { createGpuUsageReader, type GpuUsageReader } from "./gpu-usage.ts";

export interface SystemInformationApi {
  currentLoad(): Promise<{ currentLoad: number }>;
  mem(): Promise<{ total: number; available: number }>;
  fsSize(): Promise<Array<{ mount: string; size: number; used: number }>>;
  time(): { uptime: number } | Promise<{ uptime: number }>;
  osInfo(): Promise<{ hostname: string; distro: string; release: string; kernel: string }>;
}

export interface SystemMetricsOptions {
  mounts: string[];
  gpuBusyPercentPath?: string | null;
  api?: SystemInformationApi;
  gpu?: GpuUsageReader;
}

export function createSystemMetricsPort(options: SystemMetricsOptions): MetricsPort {
  const api: SystemInformationApi = options.api ?? si;
  const gpu = options.gpu ?? createGpuUsageReader();
  return {
    collect: () => collectSystemMetrics({ ...options, api, gpu }),
  };
}

export async function collectSystemMetrics(
  options: SystemMetricsOptions,
): Promise<SystemMetrics> {
  const api: SystemInformationApi = options.api ?? si;
  const gpu = options.gpu ?? createGpuUsageReader();

  const [load, memory, filesystems, time, os] = await Promise.all([
    safe(() => api.currentLoad()),
    safe(() => api.mem()),
    safe(() => api.fsSize()),
    safe(() => api.time()),
    safe(() => api.osInfo()),
  ]);

  const memoryUsage =
    memory === null
      ? null
      : {
          percent: percentage(memory.total - memory.available, memory.total),
          usedBytes: memory.total - memory.available,
          totalBytes: memory.total,
        };

  return {
    cpuPercent: load ? load.currentLoad : null,
    gpuPercent: gpu.read(options.gpuBusyPercentPath ?? null),
    memory: memoryUsage,
    disks: selectDisks(filesystems ?? [], options.mounts),
    uptimeSeconds: time ? time.uptime : null,
    os: os
      ? { hostname: os.hostname, distro: os.distro, release: os.release, kernel: os.kernel }
      : null,
  };
}

function percentage(used: number, total: number): number {
  if (total <= 0) return 0;
  return (used / total) * 100;
}

function selectDisks(
  entries: Array<{ mount: string; size: number; used: number }>,
  mounts: string[],
): SystemMetrics["disks"] {
  const disks: SystemMetrics["disks"] = [];
  for (const entry of entries) {
    if (!mounts.includes(entry.mount)) continue;
    if (disks.some((disk) => disk.mount === entry.mount)) continue;
    disks.push({
      mount: entry.mount,
      percent: percentage(entry.used, entry.size),
      usedBytes: entry.used,
      totalBytes: entry.size,
    });
  }
  return disks;
}

async function safe<T>(run: () => T | Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch {
    return null;
  }
}

export interface ResourceUsage {
  percent: number;
  usedBytes: number;
  totalBytes: number;
}

export interface DiskUsage extends ResourceUsage {
  mount: string;
}

export interface OperatingSystemInfo {
  hostname: string;
  distro: string;
  release: string;
  kernel: string;
}

export interface SystemMetrics {
  cpuPercent: number | null;
  gpuPercent: number | null;
  memory: ResourceUsage | null;
  disks: DiskUsage[];
  uptimeSeconds: number | null;
  os: OperatingSystemInfo | null;
}

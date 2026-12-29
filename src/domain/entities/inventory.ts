import type { TemperatureSource } from "./temperature-reading.ts";

export interface WebsiteTarget {
  url: string;
  label: string;
}

export interface ServiceGroup {
  group: string;
  units: string[];
  userUnits?: string[];
}

export interface TemperatureSensor {
  source: TemperatureSource;
  name: string;
  warn: number;
  crit: number;
  chip?: string;
  label?: string;
  index?: number;
  device?: string;
}

export interface ResourceRowSettings {
  label: string;
  icon: string;
  temperature: string | null;
}

export interface GpuResourceSettings extends ResourceRowSettings {
  busyPercentPath: string | null;
}

export interface DiskResourceSettings extends ResourceRowSettings {
  mount: string;
}

export interface ResourceSettings {
  cpu: ResourceRowSettings;
  gpu: GpuResourceSettings;
  memory: ResourceRowSettings;
  disks: DiskResourceSettings[];
}

export interface DisplayColors {
  ok: string;
  warning: string;
  critical: string;
  info: string;
}

export interface ImageFonts {
  sans: string;
  sansBold: string;
  mono: string;
}

export interface ImageTheme {
  background: string;
  text: string;
  muted: string;
  faint: string;
  line: string;
  ok: string;
  highlight: string;
  barGradient: string[];
}

export interface ImageDisplaySettings {
  title: string;
  subtitle: string | null;
  logo: string | null;
  fonts: ImageFonts;
  theme: ImageTheme;
  width: number;
}

export interface DisplaySettings {
  showGroups: boolean;
  showFail2banBreakdown: boolean;
  showPing: boolean;
  progressBarBlocks: number;
  colors: DisplayColors;
  image: ImageDisplaySettings | null;
}

export type MetricKey = "cpu_percent" | "memory_percent" | "disk_percent" | "ping_ms";

export interface MetricThreshold {
  warn: number;
  crit: number;
}

export interface AlertSettings {
  cooldownMinutes: number;
  thresholds: Record<MetricKey, MetricThreshold>;
}

export interface Inventory {
  websites: WebsiteTarget[];
  services: ServiceGroup[];
  temperatures: TemperatureSensor[];
  resources: ResourceSettings;
  display: DisplaySettings;
  alerts: AlertSettings;
}

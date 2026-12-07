import type {
  DisplaySettings,
  MetricKey,
  MetricThreshold,
  ResourceRowSettings,
  ResourceSettings,
} from "../entities/inventory.ts";
import type { ServiceState } from "../entities/service-status.ts";
import type { StatusSnapshot } from "../entities/status-snapshot.ts";
import type { DiskUsage } from "../entities/system-metrics.ts";
import type { TemperatureReading } from "../entities/temperature-reading.ts";
import type { WebsiteStatus } from "../entities/website-status.ts";
import {
  formatBytes,
  formatCelsius,
  formatInterval,
  formatMilliseconds,
  formatPercent,
  formatShortClock,
  formatUptime,
  NOT_AVAILABLE,
} from "./format.ts";
import {
  accentColor,
  levelFromServiceState,
  levelFromTemperature,
  levelFromThreshold,
  levelFromWebsite,
  worstLevel,
  type Level,
} from "./thresholds.ts";

export interface StatusPanelOptions {
  display: DisplaySettings;
  resources: ResourceSettings;
  thresholds: Record<MetricKey, MetricThreshold>;
  updateIntervalSeconds: number;
  version: string;
}

export interface PanelResourceRow {
  icon: string;
  label: string;
  percent: number | null;
  usage: string;
  percentColumn: boolean;
  detail: string;
  temperature: string;
  level: Level;
}

export interface PanelServiceUnit {
  unit: string;
  state: ServiceState;
  level: Level;
}

export interface PanelServiceGroup {
  group: string;
  units: PanelServiceUnit[];
}

export interface PanelWebsite {
  label: string;
  up: boolean;
  detail: string;
  level: Level;
}

export interface PanelJail {
  name: string;
  banned: number | null;
}

export interface StatusPanel {
  level: Level;
  accentColor: number;
  title: string;
  resources: PanelResourceRow[];
  services: { groups: PanelServiceGroup[]; running: number; total: number } | null;
  websites: { items: PanelWebsite[]; up: number; total: number } | null;
  network: { pingMs: number | null } | null;
  fail2ban: { available: boolean; totalBanned: number; jails: PanelJail[] };
  footer: { system: string; updated: string };
}

export function panelLevelLabel(level: Level): string {
  switch (level) {
    case "critical":
      return "crítico";
    case "warning":
      return "hay avisos";
    case "unknown":
      return "sin datos";
    default:
      return "todo en orden";
  }
}

export function buildStatusPanel(
  snapshot: StatusSnapshot,
  options: StatusPanelOptions,
): StatusPanel {
  const { rows, levels: resourceLevels } = buildResources(snapshot, options);
  const services = buildServices(snapshot);
  const websites = buildWebsites(snapshot);

  const temperatureLevels = snapshot.temperatures.map((reading) =>
    levelFromTemperature(reading.celsius, reading.warn, reading.crit),
  );

  const level = worstLevel([
    ...resourceLevels,
    ...temperatureLevels,
    ...(services?.groups.flatMap((group) => group.units.map((unit) => unit.level)) ?? []),
    ...(websites?.items.map((website) => website.level) ?? []),
  ]);

  return {
    level,
    accentColor: accentColor(level, options.display.colors),
    title: panelLevelLabel(level),
    resources: rows,
    services,
    websites,
    network: options.display.showPing ? { pingMs: snapshot.bot.pingMs } : null,
    fail2ban: buildFail2ban(snapshot, options.display),
    footer: buildFooter(snapshot, options),
  };
}

function buildResources(
  snapshot: StatusSnapshot,
  options: StatusPanelOptions,
): { rows: PanelResourceRow[]; levels: Level[] } {
  const { resources, thresholds } = options;
  const readings = temperatureByName(snapshot.temperatures);
  const diskByMount = new Map(snapshot.system.disks.map((disk) => [disk.mount, disk]));

  const cpuLevel = levelFromThreshold(snapshot.system.cpuPercent, thresholds.cpu_percent);
  const memoryLevel = levelFromThreshold(
    snapshot.system.memory?.percent ?? null,
    thresholds.memory_percent,
  );

  const rows: PanelResourceRow[] = [];
  const levels: Level[] = [cpuLevel, memoryLevel];

  rows.push(
    resourceRow(resources.cpu, readings, {
      percent: snapshot.system.cpuPercent,
      usage: formatPercent(snapshot.system.cpuPercent),
      percentColumn: true,
      level: cpuLevel,
    }),
  );

  const gpuHasData = snapshot.system.gpuPercent !== null;
  const gpuTemperature = temperatureDetail(readingOf(resources.gpu, readings));
  rows.push(
    resourceRow(resources.gpu, readings, {
      percent: snapshot.system.gpuPercent,
      usage: gpuHasData ? formatPercent(snapshot.system.gpuPercent) : "",
      percentColumn: gpuHasData,
      level: gpuHasData ? "ok" : "unknown",
      detail: gpuHasData ? undefined : gpuTemperature === "" ? NOT_AVAILABLE : gpuTemperature,
    }),
  );

  rows.push(
    resourceRow(resources.memory, readings, {
      percent: snapshot.system.memory?.percent ?? null,
      usage: formatPercent(snapshot.system.memory?.percent ?? null),
      percentColumn: true,
      detail: formatMemory(snapshot),
      level: memoryLevel,
    }),
  );

  for (const disk of resources.disks) {
    const usage: DiskUsage | null = diskByMount.get(disk.mount) ?? null;
    const level = levelFromThreshold(usage?.percent ?? null, thresholds.disk_percent);
    levels.push(level);
    rows.push(
      resourceRow(disk, readings, {
        percent: usage?.percent ?? null,
        usage: formatDiskUsage(usage),
        percentColumn: false,
        level,
      }),
    );
  }

  return { rows, levels };
}

function resourceRow(
  settings: ResourceRowSettings,
  readings: Map<string, TemperatureReading>,
  fields: {
    percent: number | null;
    usage: string;
    percentColumn: boolean;
    level: Level;
    detail?: string;
  },
): PanelResourceRow {
  const reading = readingOf(settings, readings);
  const temperature = temperatureDetail(reading);
  const temperatureLevel =
    reading === undefined
      ? "unknown"
      : levelFromTemperature(reading.celsius, reading.warn, reading.crit);

  return {
    icon: settings.icon,
    label: settings.label.toUpperCase(),
    percent: fields.percent,
    usage: fields.usage,
    percentColumn: fields.percentColumn,
    detail: fields.detail ?? temperature,
    temperature,
    level: mergeLevels(fields.level, temperatureLevel),
  };
}

function readingOf(
  settings: ResourceRowSettings,
  readings: Map<string, TemperatureReading>,
): TemperatureReading | undefined {
  return settings.temperature === null ? undefined : readings.get(settings.temperature);
}

function temperatureDetail(reading: TemperatureReading | undefined): string {
  return reading === undefined ? "" : formatCelsius(reading.celsius);
}

function formatMemory(snapshot: StatusSnapshot): string {
  const memory = snapshot.system.memory;
  if (memory === null) return "";
  return `${formatBytes(memory.usedBytes)} / ${formatBytes(memory.totalBytes)}`;
}

function formatDiskUsage(usage: DiskUsage | null): string {
  if (usage === null) return NOT_AVAILABLE;
  return `${formatBytes(usage.usedBytes)} / ${formatBytes(usage.totalBytes)}`;
}

function mergeLevels(usage: Level, temperature: Level): Level {
  if (usage === "unknown") return temperature;
  if (temperature === "unknown") return usage;
  return worstLevel([usage, temperature]);
}

function temperatureByName(readings: TemperatureReading[]): Map<string, TemperatureReading> {
  const map = new Map<string, TemperatureReading>();
  for (const reading of readings) {
    if (!map.has(reading.name)) map.set(reading.name, reading);
  }
  return map;
}

function buildServices(snapshot: StatusSnapshot): StatusPanel["services"] {
  const groups = snapshot.services
    .map((group) => ({
      group: group.group,
      units: group.units.map((unit) => ({
        unit: unit.unit,
        state: unit.state,
        level: levelFromServiceState(unit.state),
      })),
    }))
    .filter((group) => group.units.length > 0);

  const total = groups.reduce((sum, group) => sum + group.units.length, 0);
  if (total === 0) return null;

  const running = groups
    .flatMap((group) => group.units)
    .filter((unit) => unit.level === "ok").length;

  return { groups, running, total };
}

function websiteDetail(website: WebsiteStatus): string {
  if (website.up) return formatMilliseconds(website.latencyMs);
  if (website.statusCode === null) return website.error ?? NOT_AVAILABLE;
  return `${website.statusCode} · ${formatMilliseconds(website.latencyMs)}`;
}

function buildWebsites(snapshot: StatusSnapshot): StatusPanel["websites"] {
  if (snapshot.websites.length === 0) return null;

  const items = snapshot.websites.map((website) => ({
    label: website.label,
    up: website.up,
    detail: websiteDetail(website),
    level: levelFromWebsite(website.up),
  }));

  return { items, up: items.filter((item) => item.up).length, total: items.length };
}

function buildFail2ban(
  snapshot: StatusSnapshot,
  display: DisplaySettings,
): StatusPanel["fail2ban"] {
  const fail2ban = snapshot.fail2ban;
  if (!fail2ban.available) return { available: false, totalBanned: 0, jails: [] };

  const jails = display.showFail2banBreakdown
    ? fail2ban.jails.filter((jail) => (jail.banned ?? 0) > 0 || jail.banned === null)
    : [];

  return { available: true, totalBanned: fail2ban.totalBanned, jails };
}

function buildFooter(
  snapshot: StatusSnapshot,
  options: StatusPanelOptions,
): StatusPanel["footer"] {
  const { os, uptimeSeconds } = snapshot.system;
  const system = [
    formatDistribution(os) ?? NOT_AVAILABLE,
    os?.kernel ?? NOT_AVAILABLE,
    formatUptime(uptimeSeconds),
  ].join(" · ");
  const updated = [
    `Actualizado cada ${formatInterval(options.updateIntervalSeconds)}`,
    `última ${formatShortClock(snapshot.collectedAt)}`,
    `v${options.version}`,
  ].join(" · ");

  return { system, updated };
}

function formatDistribution(os: StatusSnapshot["system"]["os"]): string | null {
  if (os === null) return null;
  const version = /^\d+(\.\d+)?/.exec(os.release)?.[0] ?? os.release;
  return [os.distro, version].filter((part) => part !== "").join(" ");
}

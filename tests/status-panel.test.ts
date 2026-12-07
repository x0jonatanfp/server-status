import { describe, expect, it } from "vitest";

import type {
  DisplaySettings,
  MetricKey,
  MetricThreshold,
  ResourceSettings,
} from "../src/domain/entities/inventory.ts";
import type { StatusSnapshot } from "../src/domain/entities/status-snapshot.ts";
import { buildStatusPanel, panelLevelLabel } from "../src/domain/services/status-panel.ts";

const DISPLAY: DisplaySettings = {
  showGroups: true,
  showFail2banBreakdown: true,
  showPing: true,
  progressBarBlocks: 10,
  colors: { ok: "#00FF41", warning: "#FFAA00", critical: "#FF0040", info: "#A159FF" },
  image: null,
};

const THRESHOLDS: Record<MetricKey, MetricThreshold> = {
  cpu_percent: { warn: 70, crit: 90 },
  memory_percent: { warn: 70, crit: 90 },
  disk_percent: { warn: 80, crit: 95 },
  ping_ms: { warn: 100, crit: 500 },
};

const RESOURCES: ResourceSettings = {
  cpu: { label: "CPU", icon: "🧠", temperature: "CPU" },
  gpu: {
    label: "GPU",
    icon: "🎮",
    temperature: "GPU",
    busyPercentPath: "/sys/class/drm/card*/device/gpu_busy_percent",
  },
  memory: { label: "RAM", icon: "💾", temperature: null },
  disks: [
    { label: "NVME", icon: "💽", mount: "/", temperature: "NVMe" },
    { label: "SSD", icon: "📀", mount: "/mnt/ssd", temperature: "SSD" },
  ],
};

function snapshot(overrides: Partial<StatusSnapshot> = {}): StatusSnapshot {
  return {
    collectedAt: new Date(2026, 8, 14, 14, 32, 10),
    system: {
      cpuPercent: 23.1,
      gpuPercent: 0,
      memory: { percent: 22.6, usedBytes: 7.1 * 1024 ** 3, totalBytes: 31.3 * 1024 ** 3 },
      disks: [
        { mount: "/", percent: 37, usedBytes: 169.2 * 1024 ** 3, totalBytes: 456.9 * 1024 ** 3 },
        { mount: "/mnt/ssd", percent: 67.2, usedBytes: 78 * 1024 ** 3, totalBytes: 116 * 1024 ** 3 },
      ],
      uptimeSeconds: 2 * 86_400 + 3600 + 48 * 60,
      os: { hostname: "void", distro: "Ubuntu", release: "24.04", kernel: "7.0.0-31-generic" },
    },
    temperatures: [
      { source: "hwmon", name: "CPU", celsius: 45.1, warn: 75, crit: 90, detail: "k10temp Tctl" },
      { source: "hwmon", name: "GPU", celsius: 42, warn: 80, crit: 91, detail: "amdgpu edge" },
      { source: "hwmon", name: "NVMe", celsius: 36.9, warn: 70, crit: 79, detail: "nvme Composite" },
      { source: "smartctl", name: "SSD", celsius: 34, warn: 60, crit: 70, detail: "/dev/sda" },
    ],
    services: [
      {
        group: "Infra",
        units: [
          { unit: "nginx", state: "active" },
          { unit: "fail2ban", state: "active" },
        ],
      },
      { group: "Bots", units: [{ unit: "server-status", state: "active" }] },
    ],
    websites: [
      { label: "uno", url: "https://uno.example", up: true, statusCode: 200, latencyMs: 118, error: null },
      { label: "dos", url: "https://dos.example", up: true, statusCode: 200, latencyMs: 105, error: null },
    ],
    fail2ban: {
      available: true,
      totalBanned: 69,
      jails: [
        { name: "dovecot", banned: 0 },
        { name: "postfix", banned: 4 },
        { name: "recidive", banned: 65 },
      ],
      error: null,
    },
    bot: { pingMs: 42, uptimeSeconds: 3600 },
    ...overrides,
  };
}

const OPTIONS = {
  display: DISPLAY,
  resources: RESOURCES,
  thresholds: THRESHOLDS,
  updateIntervalSeconds: 300,
  version: "1.0.0",
};

describe("buildStatusPanel", () => {
  it("compone el modelo con los datos de un ciclo en orden", () => {
    const panel = buildStatusPanel(snapshot(), OPTIONS);

    expect(panel.level).toBe("ok");
    expect(panel.accentColor).toBe(0x00ff41);
    expect(panel.title).toBe("todo en orden");
    expect(panel.resources).toHaveLength(5);
    expect(panel.services).toEqual({ groups: expect.any(Array), running: 3, total: 3 });
    expect(panel.websites).toEqual({ items: expect.any(Array), up: 2, total: 2 });
    expect(panel.network).toEqual({ pingMs: 42 });
    expect(panel.fail2ban).toEqual({
      available: true,
      totalBanned: 69,
      jails: [
        { name: "postfix", banned: 4 },
        { name: "recidive", banned: 65 },
      ],
    });
    expect(panel.footer).toEqual({
      system: "Ubuntu 24.04 · 7.0.0-31-generic · 2d 01h 48m",
      updated: "Actualizado cada 5 min · última 14:32 · v1.0.0",
    });
  });

  it("separa el valor del recurso, su detalle y su temperatura", () => {
    const rows = buildStatusPanel(snapshot(), OPTIONS).resources;

    expect(rows[0]).toMatchObject({
      label: "CPU",
      percent: 23.1,
      usage: "23.1%",
      percentColumn: true,
      detail: "45.1 °C",
      temperature: "45.1 °C",
      level: "ok",
    });
    expect(rows[2]).toMatchObject({
      label: "RAM",
      usage: "22.6%",
      detail: "7.1 GB / 31.3 GB",
      temperature: "",
    });
    expect(rows[3]).toMatchObject({
      label: "NVME",
      percent: 37,
      usage: "169.2 GB / 456.9 GB",
      percentColumn: false,
      temperature: "36.9 °C",
    });
  });

  it("un aviso de una web sube el nivel y cambia el acento", () => {
    const panel = buildStatusPanel(
      snapshot({
        websites: [
          { label: "uno", url: "https://uno.example", up: false, statusCode: 503, latencyMs: 12, error: null },
        ],
      }),
      OPTIONS,
    );

    expect(panel.level).toBe("warning");
    expect(panel.accentColor).toBe(0xffaa00);
    expect(panel.title).toBe("hay avisos");
    expect(panel.websites?.items[0]).toMatchObject({ detail: "503 · 12 ms", level: "warning" });
  });

  it("un servicio caido y una temperatura fuera de rango dan critico", () => {
    const panel = buildStatusPanel(
      snapshot({
        services: [{ group: "Infra", units: [{ unit: "nginx", state: "failed" }] }],
        temperatures: [
          { source: "hwmon", name: "CPU", celsius: 95, warn: 75, crit: 90, detail: "k10temp Tctl" },
        ],
      }),
      OPTIONS,
    );

    expect(panel.level).toBe("critical");
    expect(panel.accentColor).toBe(0xff0040);
    expect(panel.title).toBe("crítico");
    expect(panel.services?.groups[0]?.units[0]?.level).toBe("critical");
    expect(panel.resources[0]?.level).toBe("critical");
  });

  it("sin datos deja el modelo vacio en vez de romperse", () => {
    const panel = buildStatusPanel(
      snapshot({
        system: {
          cpuPercent: null,
          gpuPercent: null,
          memory: null,
          disks: [],
          uptimeSeconds: null,
          os: null,
        },
        temperatures: [],
        services: [],
        websites: [],
        fail2ban: { available: false, totalBanned: 0, jails: [], error: "sin permisos" },
        bot: { pingMs: null, uptimeSeconds: 0 },
      }),
      { ...OPTIONS, display: { ...DISPLAY, showPing: false } },
    );

    expect(panel.services).toBeNull();
    expect(panel.websites).toBeNull();
    expect(panel.network).toBeNull();
    expect(panel.fail2ban).toEqual({ available: false, totalBanned: 0, jails: [] });
    expect(panel.footer.system).toContain("N/A");
    expect(panel.resources[0]?.level).toBe("unknown");
    expect(panel.resources[1]?.detail).toBe("N/A");
    expect(panel.level).toBe("warning");
  });

  it("respeta el desglose de fail2ban y el ping del inventario", () => {
    const panel = buildStatusPanel(snapshot(), {
      ...OPTIONS,
      display: { ...DISPLAY, showFail2banBreakdown: false, showPing: false },
    });

    expect(panel.fail2ban.jails).toEqual([]);
    expect(panel.fail2ban.totalBanned).toBe(69);
    expect(panel.network).toBeNull();
  });
});

describe("panelLevelLabel", () => {
  it("traduce los cuatro niveles", () => {
    expect(panelLevelLabel("ok")).toBe("todo en orden");
    expect(panelLevelLabel("warning")).toBe("hay avisos");
    expect(panelLevelLabel("critical")).toBe("crítico");
    expect(panelLevelLabel("unknown")).toBe("sin datos");
  });
});

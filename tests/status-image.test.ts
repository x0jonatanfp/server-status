import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type {
  DisplayColors,
  DisplaySettings,
  ImageDisplaySettings,
  MetricKey,
  MetricThreshold,
  ResourceSettings,
} from "../src/domain/entities/inventory.ts";
import type { StatusSnapshot } from "../src/domain/entities/status-snapshot.ts";
import { buildStatusPanel } from "../src/domain/services/status-panel.ts";
import { buildPanelTree, type PanelNode } from "../src/infrastructure/image/panel-tree.ts";
import { createPanelImageRenderer, imageAltText } from "../src/infrastructure/image/status-image.ts";

const FONT = "tests/fixtures/fonts/LiberationSans-Regular.ttf";

const DISPLAY: DisplaySettings = {
  showGroups: true,
  showFail2banBreakdown: true,
  showPing: true,
  progressBarBlocks: 10,
  colors: { ok: "#00FF41", warning: "#FFAA00", critical: "#FF0040", info: "#A159FF" },
  image: null,
};

const COLORS: DisplayColors = DISPLAY.colors;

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
  disks: [{ label: "NVME", icon: "💽", mount: "/", temperature: "NVMe" }],
};

const IMAGE: ImageDisplaySettings = {
  title: "ServerStatus",
  subtitle: "example.com",
  logo: null,
  fonts: { sans: FONT, sansBold: FONT, mono: FONT },
  theme: {
    background: "#0e0e12",
    text: "#f3f3f5",
    muted: "#a5a5b0",
    faint: "#77777f",
    line: "#24242c",
    ok: "#34d399",
    highlight: "#a78bfa",
    barGradient: ["#6366f1", "#a78bfa", "#ec4899"],
  },
  width: 640,
};

const OPTIONS = {
  display: DISPLAY,
  resources: RESOURCES,
  thresholds: THRESHOLDS,
  updateIntervalSeconds: 300,
  version: "1.0.0",
};

function snapshot(overrides: Partial<StatusSnapshot> = {}): StatusSnapshot {
  return {
    collectedAt: new Date(2026, 8, 14, 14, 32, 10),
    system: {
      cpuPercent: 23.1,
      gpuPercent: 0,
      memory: { percent: 76, usedBytes: 23.8 * 1024 ** 3, totalBytes: 31.3 * 1024 ** 3 },
      disks: [
        { mount: "/", percent: 45.2, usedBytes: 206.2 * 1024 ** 3, totalBytes: 456.9 * 1024 ** 3 },
      ],
      uptimeSeconds: 2 * 86_400 + 3600 + 48 * 60,
      os: { hostname: "void", distro: "Ubuntu", release: "24.04", kernel: "7.0.0-31-generic" },
    },
    temperatures: [
      { source: "hwmon", name: "CPU", celsius: 45.1, warn: 75, crit: 90, detail: "k10temp Tctl" },
      { source: "hwmon", name: "GPU", celsius: 42, warn: 80, crit: 91, detail: "amdgpu edge" },
      { source: "hwmon", name: "NVMe", celsius: 36.9, warn: 70, crit: 79, detail: "nvme Composite" },
    ],
    services: [
      {
        group: "Infra",
        units: [
          { unit: "nginx", state: "active" },
          { unit: "fail2ban", state: "failed" },
        ],
      },
      { group: "Bots", units: [{ unit: "server-status", state: "active" }] },
    ],
    websites: [
      { label: "uno", url: "https://uno.example", up: true, statusCode: 200, latencyMs: 118, error: null },
    ],
    fail2ban: {
      available: true,
      totalBanned: 1381,
      jails: [{ name: "postfix", banned: 1374 }],
      error: null,
    },
    bot: { pingMs: 106, uptimeSeconds: 3600 },
    ...overrides,
  };
}

function flatten(node: PanelNode): Array<PanelNode | string> {
  const children = node.props.children ?? [];
  return [node, ...children.flatMap((child) => (typeof child === "string" ? [child] : flatten(child)))];
}

function texts(node: PanelNode): string[] {
  return flatten(node).filter((entry): entry is string => typeof entry === "string");
}

function styles(node: PanelNode): Array<Record<string, string | number>> {
  return flatten(node)
    .filter((entry): entry is PanelNode => typeof entry !== "string")
    .map((entry) => entry.props.style ?? {});
}

describe("buildPanelTree", () => {
  it("usa el ancho y el fondo del tema", () => {
    const panel = buildStatusPanel(snapshot(), OPTIONS);
    const { tree, width } = buildPanelTree({ panel, image: IMAGE, colors: COLORS, logo: null });

    expect(width).toBe(640);
    expect(tree.props.style?.width).toBe(640);
    expect(tree.props.style?.background).toBe("#0e0e12");
  });

  it("cabecera con subtitulo, titulo y estado global", () => {
    const panel = buildStatusPanel(snapshot(), OPTIONS);
    const { tree } = buildPanelTree({ panel, image: IMAGE, colors: COLORS, logo: null });
    const content = texts(tree);

    expect(content).toContain("$");
    expect(content).toContain("EXAMPLE.COM");
    expect(content).toContain("ServerStatus");
    expect(content).toContain("crítico");
  });

  it("agrupa los servicios en el orden del inventario, con su contador", () => {
    const panel = buildStatusPanel(
      snapshot({
        services: [
          {
            group: "Sistema",
            units: [
              { unit: "redis-server", state: "active" },
              { unit: "fail2ban", state: "failed" },
              { unit: "nginx", state: "active" },
            ],
          },
          {
            group: "Propios",
            units: [
              { unit: "server-status", state: "active" },
              { unit: "auth-service", state: "inactive" },
            ],
          },
        ],
      }),
      OPTIONS,
    );
    const { tree } = buildPanelTree({ panel, image: IMAGE, colors: COLORS, logo: null });
    const content = texts(tree);

    expect(content).toContain("SISTEMA");
    expect(content).toContain("PROPIOS");
    expect(content).toContain("2/3");
    expect(content).toContain("1/2");
    expect(content.indexOf("SISTEMA")).toBeLessThan(content.indexOf("nginx"));
    expect(content.indexOf("nginx")).toBeLessThan(content.indexOf("PROPIOS"));
  });

  it("ordena las unidades alfabeticamente dentro de su grupo, sin distinguir mayusculas", () => {
    const panel = buildStatusPanel(
      snapshot({
        services: [
          {
            group: "Sistema",
            units: [
              { unit: "nginx", state: "active" },
              { unit: "Apache2", state: "active" },
              { unit: "fail2ban", state: "active" },
              { unit: "postgresql@18-main", state: "active" },
            ],
          },
        ],
      }),
      OPTIONS,
    );
    const { tree } = buildPanelTree({ panel, image: IMAGE, colors: COLORS, logo: null });
    const content = texts(tree);
    const order = ["Apache2", "fail2ban", "nginx", "postgresql@18-main"].map((unit) =>
      content.indexOf(unit),
    );

    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((left, right) => left - right)).toEqual(order);
  });

  it("un grupo con un servicio caido lleva su chip en critico", () => {
    const panel = buildStatusPanel(
      snapshot({
        services: [
          { group: "Sistema", units: [{ unit: "nginx", state: "active" }] },
          { group: "Propios", units: [{ unit: "auth-service", state: "failed" }] },
        ],
      }),
      OPTIONS,
    );
    const { tree } = buildPanelTree({ panel, image: IMAGE, colors: COLORS, logo: null });
    const content = texts(tree);

    expect(content).toContain("SISTEMA");
    expect(content).toContain("PROPIOS");
    expect(content).toContain("0/1");
    expect(styles(tree).some((style) => style.background === "rgba(255, 0, 64, 0.08)")).toBe(true);
  });

  it("pinta un chip por servicio con el color de su nivel", () => {
    const panel = buildStatusPanel(snapshot(), OPTIONS);
    const { tree } = buildPanelTree({ panel, image: IMAGE, colors: COLORS, logo: null });
    const content = texts(tree);

    expect(content).toContain("nginx");
    expect(content).toContain("fail2ban");
    expect(content).toContain("server-status");
    expect(styles(tree).some((style) => style.background === "rgba(255, 0, 64, 0.08)")).toBe(true);
    expect(styles(tree).some((style) => style.background === "rgba(52, 211, 153, 0.08)")).toBe(true);
  });

  it("las barras llevan el degradado del tema y el porcentaje", () => {
    const panel = buildStatusPanel(snapshot(), OPTIONS);
    const { tree } = buildPanelTree({ panel, image: IMAGE, colors: COLORS, logo: null });
    const content = texts(tree);

    expect(content).toContain("23.1%");
    expect(content).toContain("76.0%");
    const gradient = styles(tree).find((style) =>
      String(style.backgroundImage ?? "").startsWith("linear-gradient"),
    );
    expect(String(gradient?.backgroundImage)).toContain("linear-gradient(90deg, #6366f1 0%");
    expect(String(gradient?.backgroundImage)).toContain("#ec4899 100%");
  });

  it("una fila por encima del umbral cambia de color", () => {
    const panel = buildStatusPanel(snapshot(), OPTIONS);
    const { tree, width } = buildPanelTree({ panel, image: IMAGE, colors: COLORS, logo: null });

    expect(width).toBe(640);
    expect(styles(tree).some((style) => style.color === "#FFAA00")).toBe(true);
  });

  it("dos columnas con webs, red y fail2ban, y el pie con sistema y version", () => {
    const panel = buildStatusPanel(snapshot(), OPTIONS);
    const { tree } = buildPanelTree({ panel, image: IMAGE, colors: COLORS, logo: null });
    const content = texts(tree);

    expect(content).toContain("WEBS");
    expect(content).toContain("RED");
    expect(content).toContain("FAIL2BAN");
    expect(content).toContain("postfix");
    expect(content).toContain("1374");
    expect(content.some((text) => text.includes("Ubuntu 24.04"))).toBe(true);
    expect(content.some((text) => text.includes("v1.0.0"))).toBe(true);
  });

  it("mete el logo en la cabecera solo si existe", () => {
    const panel = buildStatusPanel(snapshot(), OPTIONS);
    const withLogo = buildPanelTree({
      panel,
      image: { ...IMAGE, logo: "logo.svg" },
      colors: COLORS,
      logo: "data:image/svg+xml;base64,PHN2Zy8+",
    });
    const withoutLogo = buildPanelTree({ panel, image: IMAGE, colors: COLORS, logo: null });

    expect(flatten(withLogo.tree).some((entry) => typeof entry !== "string" && entry.type === "img")).toBe(
      true,
    );
    expect(flatten(withoutLogo.tree).some((entry) => typeof entry !== "string" && entry.type === "img")).toBe(
      false,
    );
  });

  it("es una funcion pura: el mismo modelo da el mismo arbol", () => {
    const panel = buildStatusPanel(snapshot(), OPTIONS);
    const first = buildPanelTree({ panel, image: IMAGE, colors: COLORS, logo: null });
    const second = buildPanelTree({ panel, image: IMAGE, colors: COLORS, logo: null });

    expect(second).toEqual(first);
  });
});

describe("imageAltText", () => {
  it("resume nivel, servicios y webs", () => {
    const panel = buildStatusPanel(snapshot(), OPTIONS);
    expect(imageAltText(panel)).toBe("Panel de estado: crítico · servicios 2/3 · webs 1/1");
  });
});

describe("createPanelImageRenderer", () => {
  it("genera un PNG real al doble de ancho", async () => {
    const renderer = createPanelImageRenderer({ panel: OPTIONS, image: IMAGE, colors: COLORS });
    const image = await renderer.render(snapshot());

    expect(image.fileName).toBe("status.png");
    expect(image.altText).toContain("servicios 2/3");
    expect(image.png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(image.png.readUInt32BE(16)).toBe(1280);
    expect(image.png.readUInt32BE(20)).toBeGreaterThan(400);
  });

  it("incrusta un logo SVG en la cabecera", async () => {
    const dir = mkdtempSync(join(tmpdir(), "server-status-logo-"));
    try {
      const logo = join(dir, "logo.svg");
      writeFileSync(
        logo,
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'><rect width='48' height='48' fill='#a78bfa'/></svg>",
      );
      const renderer = createPanelImageRenderer({
        panel: OPTIONS,
        image: { ...IMAGE, logo },
        colors: COLORS,
      });

      const image = await renderer.render(snapshot());

      expect(image.png.readUInt32BE(16)).toBe(1280);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("crece en alto cuando hay mas contenido", async () => {
    const renderer = createPanelImageRenderer({ panel: OPTIONS, image: IMAGE, colors: COLORS });
    const small = await renderer.render(snapshot());
    const manyUnits = Array.from({ length: 24 }, (_, index) => ({
      unit: `servicio-${index}`,
      state: "active" as const,
    }));
    const large = await renderer.render(
      snapshot({ services: [{ group: "Infra", units: manyUnits }] }),
    );

    expect(large.png.readUInt32BE(20)).toBeGreaterThan(small.png.readUInt32BE(20));
  });
});

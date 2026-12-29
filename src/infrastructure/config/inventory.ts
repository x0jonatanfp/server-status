import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";

import { load as loadYaml } from "js-yaml";

import type {
  AlertSettings,
  DiskResourceSettings,
  DisplayColors,
  DisplaySettings,
  GpuResourceSettings,
  ImageDisplaySettings,
  ImageFonts,
  ImageTheme,
  Inventory,
  MetricKey,
  MetricThreshold,
  ResourceRowSettings,
  ResourceSettings,
  ServiceGroup,
  TemperatureSensor,
  WebsiteTarget,
} from "../../domain/entities/inventory.ts";
import {
  expectArray,
  expectBoolean,
  expectKnownKeys,
  expectNumber,
  expectObject,
  expectString,
  fail,
} from "./validation.ts";

const KNOWN_TOP_LEVEL_KEYS = [
  "websites",
  "services",
  "temperatures",
  "resources",
  "display",
  "alerts",
] as const;

const DEFAULT_DISPLAY: DisplaySettings = {
  showGroups: true,
  showFail2banBreakdown: true,
  showPing: true,
  progressBarBlocks: 10,
  colors: { ok: "#00FF41", warning: "#FFAA00", critical: "#FF0040", info: "#A159FF" },
  image: null,
};

const DEFAULT_IMAGE_WIDTH = 640;

const DEFAULT_IMAGE_THEME: ImageTheme = {
  background: "#0e0e12",
  text: "#f3f3f5",
  muted: "#a5a5b0",
  faint: "#77777f",
  line: "#24242c",
  ok: "#34d399",
  highlight: "#a78bfa",
  barGradient: ["#6366f1", "#a78bfa", "#ec4899"],
};

const IMAGE_THEME_KEYS = [
  "background",
  "text",
  "muted",
  "faint",
  "line",
  "ok",
  "highlight",
  "bar_gradient",
] as const;

const HEX_COLOR = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

function defaultResources(): ResourceSettings {
  return {
    cpu: { label: "CPU", icon: "🧠", temperature: null },
    gpu: {
      label: "GPU",
      icon: "🎮",
      temperature: null,
      busyPercentPath: "/sys/class/drm/card*/device/gpu_busy_percent",
    },
    memory: { label: "RAM", icon: "💾", temperature: null },
    disks: [{ label: "Disco", icon: "💽", temperature: null, mount: "/" }],
  };
}

const METRIC_KEYS: readonly MetricKey[] = [
  "cpu_percent",
  "memory_percent",
  "disk_percent",
  "ping_ms",
];

const DEFAULT_ALERT_THRESHOLDS: Record<MetricKey, MetricThreshold> = {
  cpu_percent: { warn: 70, crit: 90 },
  memory_percent: { warn: 70, crit: 90 },
  disk_percent: { warn: 80, crit: 95 },
  ping_ms: { warn: 100, crit: 500 },
};

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function parseWebsites(value: unknown): WebsiteTarget[] {
  return expectArray(value, "inventory.websites").map((entry, i) => {
    const path = `inventory.websites[${i}]`;
    const object = expectObject(entry, path);
    expectKnownKeys(object, ["url", "label"], path);
    const url = expectString(object["url"], `${path}.url`);
    if (!/^https?:\/\//.test(url)) {
      fail(`${path}.url debe empezar por http:// o https:// (recibido: ${JSON.stringify(url)})`);
    }
    const label =
      object["label"] === undefined ? hostOf(url) : expectString(object["label"], `${path}.label`);
    return { url, label };
  });
}

function parseUnits(value: unknown, path: string): string[] {
  const units = expectArray(value, path).map((unit, i) => expectString(unit, `${path}[${i}]`));
  if (units.length === 0) fail(`${path} no puede estar vacio`);
  return units;
}

function parseServices(value: unknown): ServiceGroup[] {
  const groups = expectArray(value, "inventory.services").map((entry, i) => {
    const path = `inventory.services[${i}]`;
    const object = expectObject(entry, path);
    expectKnownKeys(object, ["group", "units", "user_units"], path);
    const group = expectString(object["group"], `${path}.group`);
    if (object["user_units"] === undefined) {
      return { group, units: parseUnits(object["units"], `${path}.units`) };
    }
    const userUnits = parseUnits(object["user_units"], `${path}.user_units`);
    const units =
      object["units"] === undefined ? [] : parseUnits(object["units"], `${path}.units`);
    return { group, units, userUnits };
  });
  if (groups.length === 0) fail("inventory.services no puede estar vacio");
  return groups;
}

function parseTemperatures(value: unknown): TemperatureSensor[] {
  return expectArray(value, "inventory.temperatures").map((entry, i) => {
    const path = `inventory.temperatures[${i}]`;
    const object = expectObject(entry, path);
    expectKnownKeys(
      object,
      ["source", "name", "warn", "crit", "chip", "label", "index", "device"],
      path,
    );

    const source = expectString(object["source"], `${path}.source`);
    if (source !== "hwmon" && source !== "smartctl") {
      fail(`${path}.source debe ser "hwmon" o "smartctl" (recibido: ${JSON.stringify(source)})`);
    }
    const name = expectString(object["name"], `${path}.name`);
    const warn = expectNumber(object["warn"], `${path}.warn`, { min: 1, max: 120 });
    const crit = expectNumber(object["crit"], `${path}.crit`, { min: 1, max: 120 });
    if (warn >= crit) {
      fail(`${path}.warn (${warn}) debe ser menor que ${path}.crit (${crit})`);
    }

    const sensor: TemperatureSensor = { source, name, warn, crit };
    if (source === "hwmon") {
      sensor.chip = expectString(object["chip"], `${path}.chip`);
      if (object["label"] !== undefined) {
        sensor.label = expectString(object["label"], `${path}.label`);
      }
      if (object["index"] !== undefined) {
        sensor.index = expectNumber(object["index"], `${path}.index`, { min: 1 });
      }
      if (object["device"] !== undefined) {
        fail(`${path}.device solo vale con source "smartctl"`);
      }
    } else {
      sensor.device = expectString(object["device"], `${path}.device`);
      if (object["chip"] !== undefined || object["label"] !== undefined) {
        fail(`${path}.chip y ${path}.label solo valen con source "hwmon"`);
      }
    }
    return sensor;
  });
}

function parseResourceRow(
  object: Record<string, unknown>,
  path: string,
  extraKeys: readonly string[] = [],
): ResourceRowSettings {
  expectKnownKeys(object, ["label", "icon", "temperature", ...extraKeys], path);
  return {
    label: expectString(object["label"], `${path}.label`),
    icon: expectString(object["icon"], `${path}.icon`),
    temperature:
      object["temperature"] === undefined || object["temperature"] === null
        ? null
        : expectString(object["temperature"], `${path}.temperature`),
  };
}

function parseGpu(object: Record<string, unknown>, path: string): GpuResourceSettings {
  return {
    ...parseResourceRow(object, path, ["busy_percent_path"]),
    busyPercentPath:
      object["busy_percent_path"] === undefined || object["busy_percent_path"] === null
        ? null
        : expectString(object["busy_percent_path"], `${path}.busy_percent_path`),
  };
}

function parseDisks(value: unknown, path: string): DiskResourceSettings[] {
  return expectArray(value, path).map((entry, i) => {
    const diskPath = `${path}[${i}]`;
    const object = expectObject(entry, diskPath);
    return {
      ...parseResourceRow(object, diskPath, ["mount"]),
      mount: expectString(object["mount"], `${diskPath}.mount`),
    };
  });
}

function parseResources(value: unknown): ResourceSettings {
  const defaults = defaultResources();
  if (value === undefined) return defaults;

  const object = expectObject(value, "inventory.resources");
  expectKnownKeys(object, ["cpu", "gpu", "memory", "disks"], "inventory.resources");

  return {
    cpu:
      object["cpu"] === undefined
        ? defaults.cpu
        : parseResourceRow(
            expectObject(object["cpu"], "inventory.resources.cpu"),
            "inventory.resources.cpu",
          ),
    gpu:
      object["gpu"] === undefined
        ? defaults.gpu
        : parseGpu(expectObject(object["gpu"], "inventory.resources.gpu"), "inventory.resources.gpu"),
    memory:
      object["memory"] === undefined
        ? defaults.memory
        : parseResourceRow(
            expectObject(object["memory"], "inventory.resources.memory"),
            "inventory.resources.memory",
          ),
    disks:
      object["disks"] === undefined
        ? defaults.disks
        : parseDisks(object["disks"], "inventory.resources.disks"),
  };
}

function parseColors(value: unknown): DisplayColors {
  const object = expectObject(value, "inventory.display.colors");
  expectKnownKeys(object, ["ok", "warning", "critical", "info"], "inventory.display.colors");
  const colors = { ...DEFAULT_DISPLAY.colors };
  for (const key of ["ok", "warning", "critical", "info"] as const) {
    if (object[key] === undefined) continue;
    const color = expectString(object[key], `inventory.display.colors.${key}`);
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
      fail(
        `inventory.display.colors.${key} debe ser un color hex #RRGGBB (recibido: ${JSON.stringify(color)})`,
      );
    }
    colors[key] = color;
  }
  return colors;
}

function expectHexColor(value: unknown, path: string): string {
  const color = expectString(value, path);
  if (!HEX_COLOR.test(color)) {
    fail(`${path} debe ser un color hex #RRGGBB o #RRGGBBAA (recibido: ${JSON.stringify(color)})`);
  }
  return color;
}

function expectImageFile(value: unknown, path: string, extensions: readonly string[]): string {
  const file = expectString(value, path);
  const lower = file.toLowerCase();
  if (!extensions.some((extension) => lower.endsWith(extension))) {
    fail(`${path} debe ser ${extensions.join(" o ")} (recibido: ${JSON.stringify(file)})`);
  }
  return file;
}

function parseImageFonts(value: unknown): ImageFonts {
  const object = expectObject(value, "inventory.display.image.fonts");
  expectKnownKeys(object, ["sans", "sans_bold", "mono"], "inventory.display.image.fonts");
  const fonts: ImageFonts = {
    sans: expectImageFile(object["sans"], "inventory.display.image.fonts.sans", [".ttf", ".otf"]),
    sansBold: expectImageFile(object["sans_bold"], "inventory.display.image.fonts.sans_bold", [
      ".ttf",
      ".otf",
    ]),
    mono: expectImageFile(object["mono"], "inventory.display.image.fonts.mono", [".ttf", ".otf"]),
  };
  return fonts;
}

function parseImageTheme(value: unknown): ImageTheme {
  const object = expectObject(value, "inventory.display.image.theme");
  expectKnownKeys(object, IMAGE_THEME_KEYS, "inventory.display.image.theme");

  const theme: ImageTheme = { ...DEFAULT_IMAGE_THEME, barGradient: [...DEFAULT_IMAGE_THEME.barGradient] };
  for (const key of ["background", "text", "muted", "faint", "line", "ok", "highlight"] as const) {
    if (object[key] === undefined) continue;
    theme[key] = expectHexColor(object[key], `inventory.display.image.theme.${key}`);
  }
  if (object["bar_gradient"] !== undefined) {
    const gradient = expectArray(object["bar_gradient"], "inventory.display.image.theme.bar_gradient");
    if (gradient.length < 2 || gradient.length > 3) {
      fail("inventory.display.image.theme.bar_gradient debe tener 2 o 3 colores");
    }
    theme.barGradient = gradient.map((entry, index) =>
      expectHexColor(entry, `inventory.display.image.theme.bar_gradient[${index}]`),
    );
  }
  return theme;
}

function parseImageDisplay(value: unknown): ImageDisplaySettings {
  const path = "inventory.display.image";
  if (value === undefined) {
    fail(`${path} es obligatorio con STATUS_LAYOUT=image`);
  }
  const object = expectObject(value, path);
  expectKnownKeys(object, ["title", "subtitle", "logo", "fonts", "theme", "width"], path);

  return {
    title: expectString(object["title"], `${path}.title`),
    subtitle:
      object["subtitle"] === undefined || object["subtitle"] === null
        ? null
        : expectString(object["subtitle"], `${path}.subtitle`),
    logo:
      object["logo"] === undefined || object["logo"] === null
        ? null
        : expectImageFile(object["logo"], `${path}.logo`, [".svg", ".png"]),
    fonts: parseImageFonts(object["fonts"]),
    theme: object["theme"] === undefined ? { ...DEFAULT_IMAGE_THEME, barGradient: [...DEFAULT_IMAGE_THEME.barGradient] } : parseImageTheme(object["theme"]),
    width:
      object["width"] === undefined
        ? DEFAULT_IMAGE_WIDTH
        : expectNumber(object["width"], `${path}.width`, { min: 320, max: 1600 }),
  };
}

function parseDisplay(value: unknown, imageEnabled: boolean): DisplaySettings {
  if (value === undefined) {
    if (imageEnabled) fail("inventory.display.image es obligatorio con STATUS_LAYOUT=image");
    return { ...DEFAULT_DISPLAY, colors: { ...DEFAULT_DISPLAY.colors } };
  }
  const object = expectObject(value, "inventory.display");
  expectKnownKeys(
    object,
    [
      "show_groups",
      "show_fail2ban_breakdown",
      "show_ping",
      "progress_bar_blocks",
      "colors",
      "image",
    ],
    "inventory.display",
  );

  return {
    showGroups:
      object["show_groups"] === undefined
        ? DEFAULT_DISPLAY.showGroups
        : expectBoolean(object["show_groups"], "inventory.display.show_groups"),
    showFail2banBreakdown:
      object["show_fail2ban_breakdown"] === undefined
        ? DEFAULT_DISPLAY.showFail2banBreakdown
        : expectBoolean(
            object["show_fail2ban_breakdown"],
            "inventory.display.show_fail2ban_breakdown",
          ),
    showPing:
      object["show_ping"] === undefined
        ? DEFAULT_DISPLAY.showPing
        : expectBoolean(object["show_ping"], "inventory.display.show_ping"),
    progressBarBlocks:
      object["progress_bar_blocks"] === undefined
        ? DEFAULT_DISPLAY.progressBarBlocks
        : expectNumber(
            object["progress_bar_blocks"],
            "inventory.display.progress_bar_blocks",
            { min: 1, max: 10 },
          ),
    colors: object["colors"] === undefined ? { ...DEFAULT_DISPLAY.colors } : parseColors(object["colors"]),
    image: imageEnabled ? parseImageDisplay(object["image"]) : null,
  };
}

function parseAlerts(value: unknown): AlertSettings {
  const thresholds: Record<MetricKey, MetricThreshold> = {
    cpu_percent: { ...DEFAULT_ALERT_THRESHOLDS.cpu_percent },
    memory_percent: { ...DEFAULT_ALERT_THRESHOLDS.memory_percent },
    disk_percent: { ...DEFAULT_ALERT_THRESHOLDS.disk_percent },
    ping_ms: { ...DEFAULT_ALERT_THRESHOLDS.ping_ms },
  };
  if (value === undefined) return { cooldownMinutes: 30, thresholds };

  const object = expectObject(value, "inventory.alerts");
  expectKnownKeys(object, ["cooldown_minutes", "thresholds"], "inventory.alerts");

  const cooldownMinutes =
    object["cooldown_minutes"] === undefined
      ? 30
      : expectNumber(object["cooldown_minutes"], "inventory.alerts.cooldown_minutes", { min: 0 });

  if (object["thresholds"] !== undefined) {
    const raw = expectObject(object["thresholds"], "inventory.alerts.thresholds");
    expectKnownKeys(raw, METRIC_KEYS, "inventory.alerts.thresholds");
    for (const key of METRIC_KEYS) {
      if (raw[key] === undefined) continue;
      const path = `inventory.alerts.thresholds.${key}`;
      const entry = expectObject(raw[key], path);
      expectKnownKeys(entry, ["warn", "crit"], path);
      const warn = expectNumber(entry["warn"], `${path}.warn`, { min: 0 });
      const crit = expectNumber(entry["crit"], `${path}.crit`, { min: 0 });
      if (warn >= crit) {
        fail(`${path}.warn (${warn}) debe ser menor que ${path}.crit (${crit})`);
      }
      thresholds[key] = { warn, crit };
    }
  }

  return { cooldownMinutes, thresholds };
}

function validateTemperatureLinks(inventory: Inventory, source: string): void {
  const names = new Set(inventory.temperatures.map((sensor) => sensor.name));
  const links: Array<[string, string | null]> = [
    [`${source}: resources.cpu`, inventory.resources.cpu.temperature],
    [`${source}: resources.gpu`, inventory.resources.gpu.temperature],
    [`${source}: resources.memory`, inventory.resources.memory.temperature],
    ...inventory.resources.disks.map(
      (disk, i) => [`${source}: resources.disks[${i}]`, disk.temperature] as [string, string | null],
    ),
  ];

  for (const [path, name] of links) {
    if (name === null || names.has(name)) continue;
    fail(
      `${path}.temperature: no hay ningun sensor llamado ${JSON.stringify(name)} en inventory.temperatures`,
    );
  }
}

export interface ParseInventoryOptions {
  image?: boolean;
}

export function parseInventory(
  raw: unknown,
  source = "inventory.yaml",
  options: ParseInventoryOptions = {},
): Inventory {
  const object = expectObject(raw, source);
  expectKnownKeys(object, KNOWN_TOP_LEVEL_KEYS, source);
  if (object["services"] === undefined) {
    fail(`${source}: falta la clave obligatoria services`);
  }
  const inventory: Inventory = {
    websites: object["websites"] === undefined ? [] : parseWebsites(object["websites"]),
    services: parseServices(object["services"]),
    temperatures:
      object["temperatures"] === undefined ? [] : parseTemperatures(object["temperatures"]),
    resources: parseResources(object["resources"]),
    display: parseDisplay(object["display"], options.image === true),
    alerts: parseAlerts(object["alerts"]),
  };
  validateTemperatureLinks(inventory, source);
  return inventory;
}

function resolveImageAsset(value: string, baseDir: string, path: string): string {
  const absolutePath = isAbsolute(value) ? value : resolve(baseDir, value);
  if (!existsSync(absolutePath)) {
    fail(`${path}: no existe el fichero ${absolutePath}`);
  }
  return absolutePath;
}

function resolveImagePaths(image: ImageDisplaySettings, baseDir: string): ImageDisplaySettings {
  return {
    ...image,
    fonts: {
      sans: resolveImageAsset(image.fonts.sans, baseDir, "inventory.display.image.fonts.sans"),
      sansBold: resolveImageAsset(
        image.fonts.sansBold,
        baseDir,
        "inventory.display.image.fonts.sans_bold",
      ),
      mono: resolveImageAsset(image.fonts.mono, baseDir, "inventory.display.image.fonts.mono"),
    },
    logo:
      image.logo === null
        ? null
        : resolveImageAsset(image.logo, baseDir, "inventory.display.image.logo"),
  };
}

export function loadInventory(
  path: string,
  options: ParseInventoryOptions = {},
): Inventory {
  let content: string;
  try {
    content = readFileSync(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      fail(`no existe el inventario ${path} (copialo de inventory.yaml.example)`);
    }
    fail(`no se puede leer el inventario ${path}: ${(error as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = loadYaml(content);
  } catch (error) {
    fail(`${path} no es YAML valido: ${(error as Error).message}`);
  }
  if (parsed === null || parsed === undefined) {
    fail(`${path} esta vacio`);
  }
  const inventory = parseInventory(parsed, path, options);
  if (inventory.display.image !== null) {
    inventory.display.image = resolveImagePaths(inventory.display.image, dirname(path));
  }
  return inventory;
}

import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { load as loadYaml } from "js-yaml";
import { afterAll, describe, expect, it } from "vitest";

import type { Inventory } from "../src/domain/entities/inventory.ts";
import { loadAppConfig, parseAppConfig, parseRequiredRoles } from "../src/infrastructure/config/env.ts";
import { loadInventory, parseInventory } from "../src/infrastructure/config/inventory.ts";
import { ConfigError } from "../src/infrastructure/config/validation.ts";

const tmpDirs: string[] = [];

function makeProject(files: { env?: string; inventory?: string | null }): string {
  const dir = mkdtempSync(join(tmpdir(), "server-status-"));
  tmpDirs.push(dir);
  if (files.env !== undefined) writeFileSync(join(dir, ".env"), files.env);
  if (files.inventory) writeFileSync(join(dir, "inventory.yaml"), files.inventory);
  return dir;
}

afterAll(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

const MINIMAL_ENV = [
  "DISCORD_TOKEN=token-de-prueba",
  "STATUS_CHANNEL_IDS=111111111111111111",
].join("\n");

const MINIMAL_INVENTORY = [
  "websites:",
  "  - url: https://example.com",
  "services:",
  "  - group: Infra",
  "    units: [nginx, fail2ban]",
].join("\n");

function load(
  files: { env?: string; inventory?: string | null },
  env: Record<string, string> = {},
): { app: ReturnType<typeof loadAppConfig>; inventory: Inventory } {
  const cwd = makeProject(files);
  const app = loadAppConfig({ cwd, env });
  return { app, inventory: loadInventory(app.inventoryPath) };
}

describe("loadAppConfig + loadInventory", () => {
  it("carga un .env y un inventario validos", () => {
    const { app, inventory } = load({ env: MINIMAL_ENV, inventory: MINIMAL_INVENTORY }, {});

    expect(app.discordToken).toBe("token-de-prueba");
    expect(app.statusChannelIds).toEqual(["111111111111111111"]);
    expect(app.botDisplayName).toBe("server-status");
    expect(app.updateIntervalSeconds).toBe(300);
    expect(app.httpTimeoutMs).toBe(8000);
    expect(app.alertChannelId).toBeNull();
    expect(inventory.websites).toEqual([{ url: "https://example.com", label: "example.com" }]);
    expect(inventory.services).toEqual([{ group: "Infra", units: ["nginx", "fail2ban"] }]);
  });

  it("lee las unidades de usuario, con o sin unidades del sistema", () => {
    const inventory = parseInventory({
      services: [
        { group: "Apps", units: ["nginx"], user_units: ["my-agent"] },
        { group: "Personal", user_units: ["my-agent"] },
      ],
    });

    expect(inventory.services).toEqual([
      { group: "Apps", units: ["nginx"], userUnits: ["my-agent"] },
      { group: "Personal", units: [], userUnits: ["my-agent"] },
    ]);
  });

  it("aborta si falta DISCORD_TOKEN", () => {
    expect(() =>
      load({ env: "STATUS_CHANNEL_IDS=111111111111111111", inventory: MINIMAL_INVENTORY }),
    ).toThrowError(/DISCORD_TOKEN/);
  });

  it("aborta si falta STATUS_CHANNEL_IDS o no es un id", () => {
    expect(() => load({ env: "DISCORD_TOKEN=x", inventory: MINIMAL_INVENTORY })).toThrowError(
      /STATUS_CHANNEL_IDS/,
    );
    expect(() =>
      load({
        env: "DISCORD_TOKEN=token-de-prueba\nSTATUS_CHANNEL_IDS=123",
        inventory: MINIMAL_INVENTORY,
      }),
    ).toThrowError(/STATUS_CHANNEL_IDS/);
  });

  it("admite varios canales separados por comas, sin repetidos", () => {
    const { app } = load({
      env: [
        "DISCORD_TOKEN=token-de-prueba",
        "STATUS_CHANNEL_IDS=111111111111111111, 222222222222222222,111111111111111111",
      ].join("\n"),
      inventory: MINIMAL_INVENTORY,
    });

    expect(app.statusChannelIds).toEqual(["111111111111111111", "222222222222222222"]);
  });

  it("sigue aceptando la clave singular STATUS_CHANNEL_ID", () => {
    const { app } = load({
      env: ["DISCORD_TOKEN=token-de-prueba", "STATUS_CHANNEL_ID=111111111111111111"].join("\n"),
      inventory: MINIMAL_INVENTORY,
    });

    expect(app.statusChannelIds).toEqual(["111111111111111111"]);
  });

  it("UPDATE_INTERVAL cambia de verdad el ciclo", () => {
    const env = `${MINIMAL_ENV}\nUPDATE_INTERVAL=60`;
    expect(load({ env, inventory: MINIMAL_INVENTORY }).app.updateIntervalSeconds).toBe(60);
  });

  it("aborta si UPDATE_INTERVAL no es un entero valido", () => {
    expect(() =>
      load({ env: `${MINIMAL_ENV}\nUPDATE_INTERVAL=abc`, inventory: MINIMAL_INVENTORY }),
    ).toThrowError(/UPDATE_INTERVAL/);
    expect(() =>
      load({ env: `${MINIMAL_ENV}\nUPDATE_INTERVAL=0`, inventory: MINIMAL_INVENTORY }),
    ).toThrowError(/UPDATE_INTERVAL/);
  });

  it("aborta si BOT_ACTIVITY_TYPE no es un tipo conocido", () => {
    expect(() =>
      load({ env: `${MINIMAL_ENV}\nBOT_ACTIVITY_TYPE=Volando`, inventory: MINIMAL_INVENTORY }),
    ).toThrowError(/BOT_ACTIVITY_TYPE/);
  });

  it("las variables del proceso ganan sobre el fichero .env", () => {
    const cwd = makeProject({ env: MINIMAL_ENV, inventory: MINIMAL_INVENTORY });
    const app = loadAppConfig({ cwd, env: { UPDATE_INTERVAL: "120" } });
    expect(app.updateIntervalSeconds).toBe(120);
  });

  it("resuelve las rutas relativas contra el directorio de trabajo", () => {
    const cwd = makeProject({ env: MINIMAL_ENV, inventory: MINIMAL_INVENTORY });
    const app = loadAppConfig({ cwd, env: {} });
    expect(app.inventoryPath).toBe(join(cwd, "inventory.yaml"));
    expect(app.statePath).toBe(join(cwd, "data/state.json"));
  });

  it("aborta con un mensaje claro si no existe el inventario", () => {
    expect(() => load({ env: MINIMAL_ENV })).toThrowError(/inventory\.yaml\.example/);
  });

  it("aborta si el inventario no es YAML valido", () => {
    expect(() => load({ env: MINIMAL_ENV, inventory: "websites: [ sin cerrar" })).toThrowError(
      /no es YAML valido/,
    );
  });

  it("aborta si el inventario esta vacio", () => {
    expect(() => load({ env: MINIMAL_ENV, inventory: "---\n" })).toThrowError(/vacio/);
  });

  it("aborta si falla una clave del inventario y dice cual", () => {
    const cases: Array<[string, RegExp]> = [
      ["webfnd: []\nservices:\n  - group: A\n    units: [a]", /webfnd no es una clave conocida/],
      [
        "websites:\n  - url: example.com\nservices:\n  - group: A\n    units: [a]",
        /websites\[0\]\.url/,
      ],
      ["websites: nope\nservices:\n  - group: A\n    units: [a]", /websites debe ser una lista/],
      ["services: []", /services no puede estar vacio/],
      ["services:\n  - group: A\n    units: []", /units no puede estar vacio/],
      ["services:\n  - group: A", /units debe ser una lista/],
      [
        "services:\n  - group: A\n    units: [a]\n    user_units: []",
        /user_units no puede estar vacio/,
      ],
      [
        "services:\n  - group: A\n    units: [a]\ntemperatures:\n  - source: magia\n    name: CPU\n    warn: 70\n    crit: 90",
        /source debe ser "hwmon" o "smartctl"/,
      ],
      [
        "services:\n  - group: A\n    units: [a]\ntemperatures:\n  - source: hwmon\n    name: CPU\n    warn: 90\n    crit: 70\n    chip: k10temp",
        /warn \(90\) debe ser menor/,
      ],
      [
        "services:\n  - group: A\n    units: [a]\ntemperatures:\n  - source: hwmon\n    name: CPU\n    warn: 70\n    crit: 90",
        /chip debe ser un texto no vacio/,
      ],
      [
        "services:\n  - group: A\n    units: [a]\ntemperatures:\n  - source: smartctl\n    name: SSD\n    warn: 60\n    crit: 70",
        /device debe ser un texto no vacio/,
      ],
      [
        "services:\n  - group: A\n    units: [a]\n  - group: A\n    units: [a]\ndisplay:\n  colors:\n    ok: verde",
        /colors\.ok debe ser un color hex/,
      ],
      [
        "services:\n  - group: A\n    units: [a]\nalerts:\n  thresholds:\n    cpu_percent: { warn: 90, crit: 70 }",
        /cpu_percent\.warn/,
      ],
      [
        "services:\n  - group: A\n    units: [a]\ndisplay:\n  progress_bar_blocks: 40",
        /progress_bar_blocks debe ser <= 10/,
      ],
      [
        "services:\n  - group: A\n    units: [a]\nresources:\n  cpu:\n    label: CPU",
        /resources\.cpu\.icon debe ser un texto no vacio/,
      ],
      [
        "services:\n  - group: A\n    units: [a]\nresources:\n  disks:\n    - label: HD\n      icon: \"💽\"",
        /resources\.disks\[0\]\.mount debe ser un texto no vacio/,
      ],
      [
        "services:\n  - group: A\n    units: [a]\nresources:\n  cpu:\n    label: CPU\n    icon: \"🧠\"\n    temperature: Chapa",
        /no hay ningun sensor llamado "Chapa"/,
      ],
      [
        "services:\n  - group: A\n    units: [a]\nresources:\n  ventilador: 3",
        /ventilador no es una clave conocida/,
      ],
    ];

    for (const [inventory, expected] of cases) {
      expect(() => load({ env: MINIMAL_ENV, inventory }), inventory).toThrowError(expected);
    }
  });

  it("aplica los valores por defecto de display y alerts", () => {
    const inventory: Inventory = parseInventory({
      services: [{ group: "Infra", units: ["nginx"] }],
    });
    expect(inventory.display).toEqual({
      showGroups: true,
      showFail2banBreakdown: true,
      showPing: true,
      progressBarBlocks: 10,
      colors: { ok: "#00FF41", warning: "#FFAA00", critical: "#FF0040", info: "#A159FF" },
      image: null,
    });
    expect(inventory.alerts.cooldownMinutes).toBe(30);
    expect(inventory.alerts.thresholds.ping_ms).toEqual({ warn: 100, crit: 500 });
  });

  it("sin bloque resources deja las seis filas con valores por defecto", () => {
    const inventory = parseInventory({
      services: [{ group: "Infra", units: ["nginx"] }],
    });

    expect(inventory.resources.cpu).toEqual({ label: "CPU", icon: "🧠", temperature: null });
    expect(inventory.resources.gpu).toEqual({
      label: "GPU",
      icon: "🎮",
      temperature: null,
      busyPercentPath: "/sys/class/drm/card*/device/gpu_busy_percent",
    });
    expect(inventory.resources.memory).toEqual({ label: "RAM", icon: "💾", temperature: null });
    expect(inventory.resources.disks).toEqual([
      { label: "Disco", icon: "💽", temperature: null, mount: "/" },
    ]);
  });

  it("lee las filas de recursos y enlaza sus sensores", () => {
    const inventory = parseInventory({
      services: [{ group: "Infra", units: ["nginx"] }],
      temperatures: [
        { source: "hwmon", chip: "k10temp", label: "Tctl", name: "CPU", warn: 75, crit: 90 },
        { source: "smartctl", device: "/dev/sda", name: "SSD", warn: 60, crit: 70 },
      ],
      resources: {
        cpu: { label: "cpu", icon: "🧠", temperature: "CPU" },
        gpu: { label: "GPU", icon: "🎮", temperature: null, busy_percent_path: null },
        memory: { label: "RAM", icon: "💾" },
        disks: [
          { label: "ssd", icon: "📀", mount: "/mnt/ssd", temperature: "SSD" },
          { label: "datos", icon: "🗄️", mount: "/mnt/storage" },
        ],
      },
    });

    expect(inventory.resources.cpu).toEqual({ label: "cpu", icon: "🧠", temperature: "CPU" });
    expect(inventory.resources.gpu.busyPercentPath).toBeNull();
    expect(inventory.resources.memory).toEqual({ label: "RAM", icon: "💾", temperature: null });
    expect(inventory.resources.disks).toEqual([
      { label: "ssd", icon: "📀", temperature: "SSD", mount: "/mnt/ssd" },
      { label: "datos", icon: "🗄️", temperature: null, mount: "/mnt/storage" },
    ]);
  });

  it("lee alertas y display personalizados", () => {
    const inventory = parseInventory({
      services: [{ group: "Infra", units: ["nginx"] }],
      display: { show_groups: false, progress_bar_blocks: 8, colors: { ok: "#000000" } },
      alerts: { cooldown_minutes: 5, thresholds: { cpu_percent: { warn: 1, crit: 2 } } },
    });
    expect(inventory.display.showGroups).toBe(false);
    expect(inventory.display.progressBarBlocks).toBe(8);
    expect(inventory.display.colors).toEqual({
      ok: "#000000",
      warning: "#FFAA00",
      critical: "#FF0040",
      info: "#A159FF",
    });
    expect(inventory.alerts.cooldownMinutes).toBe(5);
    expect(inventory.alerts.thresholds.cpu_percent).toEqual({ warn: 1, crit: 2 });
  });

  it("expone el error como ConfigError", () => {
    expect(() => parseInventory({}, "inventory.yaml")).toThrowError(ConfigError);
    expect(() => parseAppConfig({})).toThrowError(ConfigError);
  });
});

describe("plantillas versionadas", () => {
  it(".env.example e inventory.yaml.example son coherentes con el parser", () => {
    const app = loadAppConfig({
      cwd: process.cwd(),
      envFile: ".env.example",
      env: {
        DISCORD_TOKEN: "token-de-prueba",
        STATUS_CHANNEL_ID: "111111111111111111",
        INVENTORY_PATH: "inventory.yaml.example",
      },
    });
    const inventory = loadInventory(app.inventoryPath);

    expect(app.botDisplayName).toBe("server-status");
    expect(app.activity.type).toBe("Custom");
    expect(app.activity.state).toBe("🔗 example.com");
    expect(app.updateIntervalSeconds).toBe(300);
    expect(inventory.services.length).toBeGreaterThan(0);
    expect(inventory.temperatures.length).toBeGreaterThan(0);
    expect(inventory.temperatures.some((sensor) => sensor.source === "smartctl")).toBe(true);
    expect(inventory.display.progressBarBlocks).toBe(10);
    expect(inventory.resources.disks.length).toBeGreaterThan(0);
    expect(inventory.resources.cpu.temperature).not.toBeNull();
    expect(inventory.resources.disks.some((disk) => disk.temperature !== null)).toBe(true);
  });
});

describe("parseRequiredRoles", () => {
  it("respeta los corchetes, que forman parte del nombre del rol", () => {
    expect(parseRequiredRoles("[ServerManager],[LoCo+]")).toEqual(["[ServerManager]", "[LoCo+]"]);
  });

  it("acepta una lista mixta separada por comas", () => {
    expect(parseRequiredRoles("Administrador, Moderador,[ServerManager], [LoCo+]")).toEqual([
      "Administrador",
      "Moderador",
      "[ServerManager]",
      "[LoCo+]",
    ]);
  });

  it("admite el prefijo @ y quita repetidos", () => {
    expect(parseRequiredRoles("@Administrador,Administrador, @Moderador")).toEqual([
      "Administrador",
      "Moderador",
    ]);
  });

  it("devuelve una lista vacia si no hay roles", () => {
    expect(parseRequiredRoles(undefined)).toEqual([]);
    expect(parseRequiredRoles("  ")).toEqual([]);
  });
});

describe("STATUS_LAYOUT", () => {
  const base = { DISCORD_TOKEN: "token", STATUS_CHANNEL_IDS: "111111111111111111" };

  it("por defecto publica el panel de texto de siempre", () => {
    expect(parseAppConfig(base).statusLayout).toBe("text");
  });

  it("acepta image, sin distinguir mayusculas", () => {
    expect(parseAppConfig({ ...base, STATUS_LAYOUT: "image" }).statusLayout).toBe("image");
    expect(parseAppConfig({ ...base, STATUS_LAYOUT: " IMAGE " }).statusLayout).toBe("image");
  });

  it("aborta con cualquier otro valor", () => {
    expect(() => parseAppConfig({ ...base, STATUS_LAYOUT: "png" })).toThrowError(/STATUS_LAYOUT/);
    expect(() => parseAppConfig({ ...base, STATUS_LAYOUT: "true" })).toThrowError(ConfigError);
  });
});

describe("display.image", () => {
  const BASE = "services:\n  - group: A\n    units: [a]\n";

  function parseImage(yaml: string): Inventory {
    return parseInventory(loadYaml(`${BASE}display:\n  image:\n${yaml}`), "inventory.yaml", {
      image: true,
    });
  }

  const FONTS = [
    "    fonts:",
    "      sans: a.ttf",
    "      sans_bold: b.ttf",
    "      mono: c.ttf",
  ].join("\n");

  it("en modo texto se ignora, aunque este mal puesto", () => {
    const inventory = parseInventory(
      {
        services: [{ group: "A", units: ["a"] }],
        display: { image: { title: "Panel", theme: { ok: "verde" } } },
      },
      "inventory.yaml",
    );

    expect(inventory.display.image).toBeNull();
  });

  it("en modo imagen es obligatorio", () => {
    expect(() =>
      parseInventory({ services: [{ group: "A", units: ["a"] }] }, "inventory.yaml", {
        image: true,
      }),
    ).toThrowError(/display\.image es obligatorio/);
    expect(() =>
      parseInventory(
        { services: [{ group: "A", units: ["a"] }], display: {} },
        "inventory.yaml",
        { image: true },
      ),
    ).toThrowError(/display\.image es obligatorio/);
  });

  it("aplica el tema neutro y el ancho por defecto", () => {
    const inventory = parseImage(["    title: Panel", FONTS].join("\n"));

    expect(inventory.display.image).toEqual({
      title: "Panel",
      subtitle: null,
      logo: null,
      fonts: { sans: "a.ttf", sansBold: "b.ttf", mono: "c.ttf" },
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
    });
  });

  it("lee subtitle, logo, tema y ancho personalizados", () => {
    const inventory = parseImage(
      [
        "    title: Panel",
        "    subtitle: example.com",
        "    logo: logo.svg",
        FONTS,
        "    theme:",
        '      ok: "#000000"',
        '      line: "#ffffff1a"',
        '      bar_gradient: ["#000000", "#ffffff"]',
        "    width: 800",
      ].join("\n"),
    );

    const image = inventory.display.image;
    expect(image?.subtitle).toBe("example.com");
    expect(image?.logo).toBe("logo.svg");
    expect(image?.width).toBe(800);
    expect(image?.theme.ok).toBe("#000000");
    expect(image?.theme.line).toBe("#ffffff1a");
    expect(image?.theme.barGradient).toEqual(["#000000", "#ffffff"]);
  });

  it("aborta con colores, fuentes, logo, ancho o claves invalidas", () => {
    const cases: Array<[string, RegExp]> = [
      [`    title: Panel\n${FONTS}\n    theme:\n      ok: "verde"`, /theme\.ok debe ser un color hex/],
      [`    title: Panel\n${FONTS}\n    theme:\n      bar_gradient: ["#000000"]`, /2 o 3 colores/],
      ["    title: Panel\n    fonts:\n      sans: a.ttf\n      sans_bold: b.ttf", /fonts\.mono/],
      [
        "    title: Panel\n    fonts:\n      sans: a.woff2\n      sans_bold: b.ttf\n      mono: c.ttf",
        /fonts\.sans debe ser \.ttf o \.otf/,
      ],
      [`    title: Panel\n    logo: logo.gif\n${FONTS}`, /logo debe ser \.svg o \.png/],
      [`    title: Panel\n${FONTS}\n    width: 100`, /width debe ser >= 320/],
      ["    fonts:\n      sans: a.ttf\n      sans_bold: b.ttf\n      mono: c.ttf", /image\.title/],
      [`    title: Panel\n${FONTS}\n    color: "#000000"`, /color no es una clave conocida/],
    ];

    for (const [yaml, expected] of cases) {
      expect(() => parseImage(yaml), yaml).toThrowError(expected);
    }
  });

  it("resuelve el logo y las fuentes contra el directorio del inventario", () => {
    const dir = makeProject({ env: MINIMAL_ENV });
    copyFileSync(
      join(process.cwd(), "tests/fixtures/fonts/LiberationSans-Regular.ttf"),
      join(dir, "font.ttf"),
    );
    writeFileSync(join(dir, "logo.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
    writeFileSync(
      join(dir, "inventory.yaml"),
      `${BASE}display:\n  image:\n    title: Panel\n    logo: logo.svg\n    fonts:\n      sans: font.ttf\n      sans_bold: font.ttf\n      mono: font.ttf\n`,
    );

    const inventory = loadInventory(join(dir, "inventory.yaml"), { image: true });
    const image = inventory.display.image;

    expect(image?.logo).toBe(join(dir, "logo.svg"));
    expect(image?.fonts.sans).toBe(join(dir, "font.ttf"));
    expect(image?.fonts.sansBold).toBe(join(dir, "font.ttf"));
    expect(image?.fonts.mono).toBe(join(dir, "font.ttf"));
  });

  it("aborta si el fichero de una fuente o del logo no existe", () => {
    const dir = makeProject({ env: MINIMAL_ENV });
    writeFileSync(
      join(dir, "inventory.yaml"),
      `${BASE}display:\n  image:\n    title: Panel\n    fonts:\n      sans: no-existe.ttf\n      sans_bold: no-existe.ttf\n      mono: no-existe.ttf\n`,
    );

    expect(() => loadInventory(join(dir, "inventory.yaml"), { image: true })).toThrowError(
      /no existe el fichero/,
    );
  });
});

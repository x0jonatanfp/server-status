import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

import { StatusLoop } from "../src/application/publish-status.ts";
import type { Fail2banUnbanResult } from "../src/domain/entities/fail2ban-status.ts";
import type { StatusSnapshot } from "../src/domain/entities/status-snapshot.ts";
import type { StatusView } from "../src/domain/entities/status-view.ts";
import type { StatusPublisherPort } from "../src/domain/ports/status-publisher.ts";
import { parseAppConfig } from "../src/infrastructure/config/env.ts";
import { parseInventory } from "../src/infrastructure/config/inventory.ts";
import { findSubcommand, rootPayload } from "../src/infrastructure/discord/commands/index.ts";
import type {
  CommandContext,
  CommandInteraction,
  CommandReply,
} from "../src/infrastructure/discord/commands/types.ts";
import { InvalidIpError } from "../src/infrastructure/fail2ban/client.ts";
import { UNBAN_RESULT_TTL_MS } from "../src/infrastructure/discord/commands/unban.ts";
import { JsonStateStore } from "../src/infrastructure/persistence/state-store.ts";

const CHANNEL = "111111111111111111";
const tmpDirs: string[] = [];

afterAll(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

function tmpStatePath(): string {
  const dir = mkdtempSync(join(tmpdir(), "server-status-commands-"));
  tmpDirs.push(dir);
  return join(dir, "state.json");
}

function snapshot(): StatusSnapshot {
  return {
    collectedAt: new Date(2026, 8, 14, 14, 32, 10),
    system: { cpuPercent: 12.4, gpuPercent: null, memory: null, disks: [], uptimeSeconds: 3600, os: null },
    temperatures: [],
    services: [],
    websites: [],
    fail2ban: { available: true, totalBanned: 0, jails: [], error: null },
    bot: { pingMs: 42, uptimeSeconds: 3600 },
  };
}

function view(): StatusView {
  return { blocks: ["🟢 SERVER STATUS"], level: "ok", accentColor: 0x00ff41 };
}

function logger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

class FakeInteraction implements CommandInteraction {
  readonly replies: CommandReply[] = [];
  readonly channelId = CHANNEL;
  roles: string[] = ["ServerManager"];

  constructor(
    private readonly options: Record<string, string | boolean> = {},
    private readonly administrator = false,
  ) {}

  getString(name: string): string | null {
    const value = this.options[name];
    return typeof value === "string" ? value : null;
  }

  getBoolean(name: string): boolean {
    return this.options[name] === true;
  }

  roleNames(): string[] {
    return this.roles;
  }

  isAdministrator(): boolean {
    return this.administrator;
  }

  async reply(reply: CommandReply): Promise<void> {
    this.replies.push(reply);
    return Promise.resolve();
  }
}

class FakePublisher implements StatusPublisherPort {
  readonly messages = new Map<string, StatusView>();
  runs = 0;

  async publish(_channelId: string, view_: StatusView, existing: string | null) {
    this.runs += 1;
    const id = existing && this.messages.has(existing) ? existing : `message-${this.messages.size + 1}`;
    const created = !this.messages.has(id);
    this.messages.set(id, view_);
    return { messageId: id, created };
  }
}

interface Harness {
  context: CommandContext;
  publisher: FakePublisher;
  unban: ReturnType<typeof vi.fn>;
  store: JsonStateStore;
}

function harness(overrides: { requiredRoles?: string[] } = {}): Harness {
  const config = parseAppConfig({
    DISCORD_TOKEN: "token",
    STATUS_CHANNEL_ID: CHANNEL,
    REQUIRED_ROLES: overrides.requiredRoles ? overrides.requiredRoles.join(",") : undefined,
  });
  const inventory = parseInventory({ services: [{ group: "Infra", units: ["nginx"] }] });
  const publisher = new FakePublisher();
  const store = new JsonStateStore({ path: tmpStatePath(), logger: logger() });
  const loop = new StatusLoop({
    updateIntervalSeconds: config.updateIntervalSeconds,
    channelIds: [CHANNEL],
    collect: async () => snapshot(),
    renderer: { render: () => view() },
    publisher,
    store,
    logger: logger(),
  });
  const unban = vi.fn(
    async (ip: string): Promise<Fail2banUnbanResult> => ({
      ip,
      jails: [
        { name: "sshd", ok: true, error: null },
        { name: "recidive", ok: true, error: null },
      ],
    }),
  );

  return {
    publisher,
    unban,
    store,
    context: {
      config,
      inventory,
      scheduler: loop,
      store,
      collect: async () => snapshot(),
      render: () => view(),
      unban,
      gatewayPingMs: () => 42,
      version: "1.0.0",
      startedAt: new Date(2026, 8, 14, 12, 0, 0),
      logger: logger(),
    },
  };
}

async function run(
  name: string,
  interaction: FakeInteraction,
  context: CommandContext,
): Promise<CommandReply[]> {
  const command = findSubcommand(name);
  if (!command) throw new Error(`no existe el comando ${name}`);
  await command.execute(interaction, context);
  return interaction.replies;
}

describe("registro de comandos", () => {
  it("todo cuelga de /server-status, abierto para que cada subcomando compruebe su permiso", () => {
    const payload = rootPayload();

    expect(payload.name).toBe("server-status");
    expect(payload.default_member_permissions).toBeUndefined();
    expect(payload.options?.map((option) => [option.name, option.type])).toEqual([
      ["status", 1],
      ["update", 1],
      ["channel", 1],
      ["bot", 1],
      ["unban", 1],
    ]);
  });

  it("unban exige la IP y channel acepta un canal opcional", () => {
    const unban = findSubcommand("unban")?.data.toJSON();
    expect(unban?.options?.[0]).toMatchObject({ name: "ip", required: true, type: 3 });

    const channel = findSubcommand("channel")?.data.toJSON();
    expect(channel?.options?.[0]).toMatchObject({ name: "canal", type: 7 });
  });
});

describe("subcomandos de administracion", () => {
  it.each(["update", "channel", "bot"])("%s no hace nada sin permiso Administrador", async (name) => {
    const { context, publisher, store } = harness();
    const replies = await run(name, new FakeInteraction(), context);

    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({
      content: expect.stringContaining("Administrador"),
      ephemeral: true,
    });
    expect(publisher.runs).toBe(0);
    expect(await store.getStatusChannelId()).toBeNull();
  });
});

describe("/server-status status", () => {
  it("responde en privado con la vista renderizada", async () => {
    const replies = await run("status", new FakeInteraction(), harness().context);

    expect(replies).toHaveLength(1);
    expect(replies[0]?.view?.blocks).toEqual(["🟢 SERVER STATUS"]);
    expect(replies[0]?.ephemeral).toBe(true);
  });

  it("responde en el canal si se pide publico", async () => {
    const replies = await run("status", new FakeInteraction({ publico: true }), harness().context);
    expect(replies[0]?.ephemeral).toBe(false);
  });

  it("niega el comando a quien no tiene los roles configurados", async () => {
    const { context } = harness({ requiredRoles: ["ServerManager"] });
    const interaction = new FakeInteraction();
    interaction.roles = ["Invitado"];

    const replies = await run("status", interaction, context);

    expect(replies[0]?.content).toContain("No tienes permiso");
    expect(replies[0]?.view).toBeUndefined();
  });
});

describe("/server-status channel", () => {
  it("fija el canal, lo persiste y publica el mensaje", async () => {
    const { context, publisher, store } = harness();
    const replies = await run("channel", new FakeInteraction({ canal: CHANNEL }, true), context);

    expect(replies[0]?.content).toContain(`<#${CHANNEL}>`);
    expect(context.scheduler.channelId).toBe(CHANNEL);
    expect(await store.getStatusChannelId()).toBe(CHANNEL);
    expect(publisher.messages.size).toBe(1);
  });

  it("usa el canal actual si no se indica ninguno y rechaza un id invalido", async () => {
    const { context } = harness();
    const current = await run("channel", new FakeInteraction({}, true), context);
    expect(current[0]?.content).toContain(`<#${CHANNEL}>`);

    const invalid = await run("channel", new FakeInteraction({ canal: "no-soy-un-id" }, true), context);
    expect(invalid[0]?.content).toContain("no es un id de canal valido");
  });
});

describe("/server-status update", () => {
  it("fuerza un ciclo y lo informa", async () => {
    const { context, publisher } = harness();
    const replies = await run("update", new FakeInteraction({}, true), context);

    expect(publisher.runs).toBe(1);
    expect(replies[0]?.content).toContain("mensaje creado");
  });

  it("informa del error si el ciclo falla", async () => {
    const { context } = harness();
    const failing = new StatusLoop({
      updateIntervalSeconds: 300,
      channelIds: [CHANNEL],
      collect: async () => {
        throw new Error("sin datos");
      },
      renderer: { render: () => ({ blocks: [], level: "ok", accentColor: 0 }) },
      publisher: new FakePublisher(),
      store: new JsonStateStore({ path: tmpStatePath(), logger: logger() }),
      logger: logger(),
    });

    const replies = await run("update", new FakeInteraction({}, true), { ...context, scheduler: failing });
    expect(replies[0]?.content).toContain("sin datos");
  });
});

describe("/server-status bot", () => {
  it("informa del bucle, la latencia y la ultima publicacion", async () => {
    const { context } = harness();
    await context.scheduler.runOnce("manual");
    const replies = await run("bot", new FakeInteraction({}, true), context);

    const content = replies[0]?.content ?? "";
    expect(content).toContain(context.config.botDisplayName);
    expect(content).toContain("v1.0.0");
    expect(content).toContain("cada 5 min");
    expect(content).toContain("Latencia del gateway: 42 ms");
    expect(content).toContain("Última publicación:");
    expect(replies[0]?.ephemeral).toBe(true);
  });
});

describe("/server-status unban", () => {
  it("exige permiso Administrador si no hay roles configurados", async () => {
    const { context, unban } = harness({ requiredRoles: [] });
    const replies = await run("unban", new FakeInteraction({ ip: "203.0.113.7" }), context);

    expect(replies[0]).toMatchObject({ content: expect.stringContaining("Administrador"), ephemeral: true });
    expect(unban).not.toHaveBeenCalled();
  });

  it("desbanea la IP y resume el resultado en una linea efimera", async () => {
    const { context, unban } = harness({ requiredRoles: [] });
    const replies = await run("unban", new FakeInteraction({ ip: "203.0.113.7" }, true), context);

    expect(unban).toHaveBeenCalledWith("203.0.113.7");
    expect(replies[0]?.content).toBe("✅ 203.0.113.7 desbaneada en las 2 cárceles.");
    expect(replies[0]?.view).toBeUndefined();
    expect(replies[0]?.ephemeral).toBe(true);
    expect(replies[0]?.deleteAfterMs).toBe(UNBAN_RESULT_TTL_MS);
  });

  it("dice cuantas carceles fallan y cuales, en la misma linea", async () => {
    const { context, unban } = harness();
    unban.mockResolvedValueOnce({
      ip: "203.0.113.7",
      jails: [
        { name: "sshd", ok: true, error: null },
        { name: "recidive", ok: false, error: "no se pudo" },
      ],
    });

    const replies = await run("unban", new FakeInteraction({ ip: "203.0.113.7" }, true), context);
    expect(replies[0]?.content).toBe(
      "⚠️ 203.0.113.7 desbaneada en 1/2 cárceles. Fallan: recidive.",
    );
  });

  it("no marca ✅ si no se ha desbaneado ninguna carcel", async () => {
    const { context, unban } = harness();
    unban.mockResolvedValueOnce({
      ip: "203.0.113.7",
      jails: [
        { name: "sshd", ok: false, error: "sin permiso" },
        { name: "recidive", ok: false, error: "sin permiso" },
      ],
    });

    const replies = await run("unban", new FakeInteraction({ ip: "203.0.113.7" }, true), context);
    expect(replies[0]?.content).not.toContain("✅");
    expect(replies[0]?.content).toContain("ninguna de las 2 cárceles");
  });

  it("rechaza una IP invalida con el motivo y sin lanzar", async () => {
    const { context, unban } = harness();
    unban.mockRejectedValueOnce(new InvalidIpError("no-es-ip"));

    const replies = await run("unban", new FakeInteraction({ ip: "no-es-ip" }, true), context);

    expect(replies[0]?.content).toContain("no es una IP valida");
    expect(replies[0]?.ephemeral).toBe(true);
  });

  it("informa de un fallo inesperado de fail2ban", async () => {
    const { context, unban } = harness();
    unban.mockRejectedValueOnce(new Error("fail2ban no responde"));

    const replies = await run("unban", new FakeInteraction({ ip: "203.0.113.7" }, true), context);
    expect(replies[0]?.content).toContain("fail2ban no responde");
  });

  it("permite el desbaneo con un rol configurado sin permiso Administrador", async () => {
    const { context, unban } = harness({ requiredRoles: ["ServerManager"] });
    await run("unban", new FakeInteraction({ ip: "203.0.113.7" }), context);

    expect(unban).toHaveBeenCalledWith("203.0.113.7");
  });

  it("deniega el desbaneo sin el rol configurado aunque tenga permiso Administrador", async () => {
    const { context, unban } = harness({ requiredRoles: ["ServerManager"] });
    const interaction = new FakeInteraction({ ip: "203.0.113.7" }, true);
    interaction.roles = [];

    const replies = await run("unban", interaction, context);

    expect(replies[0]?.content).toContain("Roles admitidos: ServerManager");
    expect(unban).not.toHaveBeenCalled();
  });
});

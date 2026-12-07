import {
  MessageFlags,
  type AttachmentBuilder,
  type MessageCreateOptions,
  type MessageEditOptions,
} from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { StatusLoop } from "../src/application/publish-status.ts";
import type { StatusSnapshot } from "../src/domain/entities/status-snapshot.ts";
import type { StatusImage, StatusView } from "../src/domain/entities/status-view.ts";
import type { PanelImagePort } from "../src/domain/ports/panel-image.ts";
import type { StateStorePort } from "../src/domain/ports/state-store.ts";
import type { StatusPublisherPort } from "../src/domain/ports/status-publisher.ts";
import {
  createDiscordPublisher,
  type ChannelResolver,
  type StatusChannel,
} from "../src/infrastructure/discord/publisher.ts";
import { countComponents } from "../src/infrastructure/discord/status-view.ts";

const CHANNEL = "111111111111111111";

function logger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function image(): StatusImage {
  return {
    png: Buffer.from("89504e470d0a1a0a", "hex"),
    fileName: "status.png",
    altText: "Panel de estado: todo en orden · servicios 3/3 · webs 2/2",
  };
}

function view(withImage = false): StatusView {
  return {
    blocks: ["⚙️ RECURSOS", "Pie"],
    level: "ok",
    accentColor: 0x00ff41,
    ...(withImage ? { image: image() } : {}),
  };
}

function snapshot(): StatusSnapshot {
  return {
    collectedAt: new Date(2026, 8, 14, 14, 32, 10),
    system: { cpuPercent: 10, gpuPercent: null, memory: null, disks: [], uptimeSeconds: 60, os: null },
    temperatures: [],
    services: [],
    websites: [],
    fail2ban: { available: true, totalBanned: 0, jails: [], error: null },
    bot: { pingMs: 42, uptimeSeconds: 60 },
  };
}

function store(): StateStorePort {
  return {
    getStatusChannelId: async () => null,
    setStatusChannelId: async () => undefined,
    getChannelState: async () => null,
    getMessageId: async () => null,
    setMessageId: async () => undefined,
  };
}

function fakeChannel(exists = true) {
  const sent: MessageCreateOptions[] = [];
  const edited: MessageEditOptions[] = [];
  const channel: StatusChannel = {
    async send(payload) {
      sent.push(payload);
      return { id: "message-1" };
    },
    messages: {
      async fetch() {
        if (!exists) throw Object.assign(new Error("Unknown Message"), { code: 10008 });
        return {
          async edit(payload) {
            edited.push(payload);
          },
        };
      },
    },
  };
  return { channel, sent, edited };
}

describe("createDiscordPublisher en modo imagen", () => {
  it("con imagen el contenedor solo lleva la galeria, sin los bloques de texto", () => {
    expect(countComponents(view(true))).toBe(2);
    expect(countComponents(view(false))).toBe(4);
  });

  it("manda el PNG como adjunto y la galeria que lo referencia", async () => {
    const fake = fakeChannel();
    const resolver: ChannelResolver = { resolve: async () => fake.channel };
    const publisher = createDiscordPublisher(resolver, logger());

    const result = await publisher.publish(CHANNEL, view(true), null);

    expect(result).toEqual({ messageId: "message-1", created: true });
    const payload = fake.sent[0];
    expect(payload?.flags).toBe(MessageFlags.IsComponentsV2);
    expect((payload?.files as AttachmentBuilder[] | undefined)?.[0]?.name).toBe("status.png");

    const container = (payload?.components?.[0] as unknown as { toJSON(): Record<string, unknown> }).toJSON();
    expect(container["type"]).toBe(17);
    const children = container["components"] as Array<Record<string, unknown>>;
    expect(children).toHaveLength(1);
    const gallery = children[0];
    expect(gallery?.["type"]).toBe(12);
    expect(gallery?.["items"]).toEqual([
      {
        media: { url: "attachment://status.png" },
        description: "Panel de estado: todo en orden · servicios 3/3 · webs 2/2",
      },
    ]);
  });

  it("al editar, la imagen nueva sustituye a la anterior", async () => {
    const fake = fakeChannel();
    const resolver: ChannelResolver = { resolve: async () => fake.channel };
    const publisher = createDiscordPublisher(resolver, logger());

    await publisher.publish(CHANNEL, view(true), "message-1");

    const payload = fake.edited[0];
    expect(payload?.attachments).toEqual([]);
    expect((payload?.files as AttachmentBuilder[] | undefined)?.[0]?.name).toBe("status.png");
    expect(fake.sent).toHaveLength(0);
  });

  it("al volver al formato de texto, el adjunto viejo se borra", async () => {
    const fake = fakeChannel();
    const resolver: ChannelResolver = { resolve: async () => fake.channel };
    const publisher = createDiscordPublisher(resolver, logger());

    await publisher.publish(CHANNEL, view(false), "message-1");

    const payload = fake.edited[0];
    expect(payload?.attachments).toEqual([]);
    expect(payload?.files).toBeUndefined();
    const container = (payload?.components?.[0] as unknown as { toJSON(): Record<string, unknown> }).toJSON();
    expect((container["components"] as Array<Record<string, unknown>>).some((c) => c["type"] === 12)).toBe(
      false,
    );
  });
});

describe("StatusLoop con imagen", () => {
  function publisherOf(views: StatusView[]): StatusPublisherPort {
    return {
      async publish(_channelId, rendered) {
        views.push(rendered);
        return { messageId: "message-1", created: true };
      },
    };
  }

  it("adjunta la imagen renderizada a la vista del ciclo", async () => {
    const views: StatusView[] = [];
    const loop = new StatusLoop({
      updateIntervalSeconds: 300,
      channelIds: [CHANNEL],
      collect: async () => snapshot(),
      renderer: { render: () => view() },
      imageRenderer: { render: async () => image() },
      publisher: publisherOf(views),
      store: store(),
      logger: logger(),
    });

    const result = await loop.runOnce("manual");

    expect(result.error).toBeNull();
    expect(views[0]?.image?.fileName).toBe("status.png");
  });

  it("si la imagen falla, publica el texto y lo registra", async () => {
    const views: StatusView[] = [];
    const log = logger();
    const failing: PanelImagePort = {
      render: async () => {
        throw new Error("resvg no arranca");
      },
    };
    const loop = new StatusLoop({
      updateIntervalSeconds: 300,
      channelIds: [CHANNEL],
      collect: async () => snapshot(),
      renderer: { render: () => view() },
      imageRenderer: failing,
      publisher: publisherOf(views),
      store: store(),
      logger: log,
    });

    const result = await loop.runOnce("manual");

    expect(result.error).toBeNull();
    expect(views[0]?.image).toBeUndefined();
    expect(views[0]?.blocks).toEqual(["⚙️ RECURSOS", "Pie"]);
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining("resvg no arranca"));
  });
});

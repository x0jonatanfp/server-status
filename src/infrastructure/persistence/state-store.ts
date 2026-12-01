import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { ChannelState, StateStorePort } from "../../domain/ports/state-store.ts";
import type { LoggerPort } from "../../domain/ports/logger.ts";

export const STATE_VERSION = 1;

export interface BotState {
  version: number;
  statusChannelId: string | null;
  channels: Record<string, ChannelState>;
}

export interface JsonStateStoreOptions {
  path: string;
  logger?: Pick<LoggerPort, "warn" | "debug">;
}

export class JsonStateStore implements StateStorePort {
  private readonly path: string;
  private readonly logger?: JsonStateStoreOptions["logger"];
  private state: BotState = emptyState();
  private loaded = false;

  constructor(options: JsonStateStoreOptions) {
    this.path = options.path;
    this.logger = options.logger;
  }

  async load(): Promise<BotState> {
    try {
      this.state = parseState(await readFile(this.path, "utf8"));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        this.logger?.debug(`no hay estado previo en ${this.path}: se empieza vacio`);
      } else {
        this.logger?.warn(`estado ilegible en ${this.path}, se empieza vacio: ${String(error)}`);
      }
      this.state = emptyState();
    }
    this.loaded = true;
    return this.state;
  }

  async snapshot(): Promise<BotState> {
    if (!this.loaded) await this.load();
    return this.state;
  }

  async getStatusChannelId(): Promise<string | null> {
    return (await this.snapshot()).statusChannelId;
  }

  async setStatusChannelId(channelId: string | null): Promise<void> {
    const state = await this.snapshot();
    state.statusChannelId = channelId;
    await this.save();
  }

  async getChannelState(channelId: string): Promise<ChannelState | null> {
    const state = await this.snapshot();
    return state.channels[channelId] ?? null;
  }

  async getMessageId(channelId: string): Promise<string | null> {
    return (await this.getChannelState(channelId))?.messageId ?? null;
  }

  async setMessageId(
    channelId: string,
    messageId: string | null,
    updatedAt = new Date(),
  ): Promise<void> {
    const state = await this.snapshot();
    state.channels[channelId] = { messageId, updatedAt: updatedAt.toISOString() };
    await this.save();
  }

  async save(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.tmp`;
    await writeFile(temporary, `${JSON.stringify(this.state, null, 2)}\n`, "utf8");
    await rename(temporary, this.path);
  }
}

function emptyState(): BotState {
  return { version: STATE_VERSION, statusChannelId: null, channels: {} };
}

export function parseState(raw: string): BotState {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null) throw new Error("el estado no es un objeto");

  const { version, channels, statusChannelId } = parsed as {
    version?: unknown;
    channels?: unknown;
    statusChannelId?: unknown;
  };
  if (version !== STATE_VERSION) throw new Error(`version de estado desconocida: ${String(version)}`);
  if (typeof channels !== "object" || channels === null) throw new Error("el estado no tiene canales");

  const state = emptyState();
  state.statusChannelId = typeof statusChannelId === "string" ? statusChannelId : null;

  for (const [channelId, value] of Object.entries(channels as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null) continue;
    const { messageId, updatedAt } = value as { messageId?: unknown; updatedAt?: unknown };
    state.channels[channelId] = {
      messageId: typeof messageId === "string" ? messageId : null,
      updatedAt: typeof updatedAt === "string" ? updatedAt : null,
    };
  }
  return state;
}

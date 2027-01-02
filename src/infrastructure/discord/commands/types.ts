import type { SlashCommandSubcommandBuilder } from "discord.js";

import type { StatusSnapshot } from "../../../domain/entities/status-snapshot.ts";
import type { StatusView } from "../../../domain/entities/status-view.ts";
import type { Fail2banUnbanResult } from "../../../domain/entities/fail2ban-status.ts";
import type { Inventory } from "../../../domain/entities/inventory.ts";
import type { LoggerPort } from "../../../domain/ports/logger.ts";
import type { StateStorePort } from "../../../domain/ports/state-store.ts";
import type { StatusLoop } from "../../../application/publish-status.ts";
import type { AppConfig } from "../../config/env.ts";

export interface CommandReply {
  content?: string;
  view?: StatusView;
  ephemeral?: boolean;
  deleteAfterMs?: number;
}

export interface CommandInteraction {
  channelId: string;
  getString(name: string): string | null;
  getBoolean(name: string): boolean;
  roleNames(): string[];
  isAdministrator(): boolean;
  reply(reply: CommandReply): Promise<void>;
}

export interface CommandContext {
  config: AppConfig;
  inventory: Inventory;
  scheduler: StatusLoop;
  store: StateStorePort;
  collect: () => Promise<StatusSnapshot>;
  render: (snapshot: StatusSnapshot) => StatusView;
  unban: (ip: string) => Promise<Fail2banUnbanResult>;
  gatewayPingMs: () => number | null;
  version: string;
  startedAt: Date;
  logger: LoggerPort;
}

export interface CommandDefinition {
  data: SlashCommandSubcommandBuilder;
  execute(interaction: CommandInteraction, context: CommandContext): Promise<void>;
}

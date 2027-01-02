import {
  ActivityType,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  PermissionFlagsBits,
  type ActivityOptions,
  type ChatInputCommandInteraction,
  type Interaction,
  type InteractionReplyOptions,
  type PresenceData,
} from "discord.js";

import type { BotStatus } from "../../domain/entities/status-snapshot.ts";
import type { BotStatusPort } from "../../domain/ports/bot-status.ts";
import type { LoggerPort } from "../../domain/ports/logger.ts";
import type { ActivityConfig, ActivityTypeName, AppConfig } from "../config/env.ts";
import { findSubcommand, ROOT_COMMAND, rootPayload, type CommandContext } from "./commands/index.ts";
import type { CommandInteraction, CommandReply } from "./commands/types.ts";
import { toComponents } from "./status-view.ts";

export const SHUTDOWN_TIMEOUT_MS = 5000;

const ACTIVITY_TYPES: Record<ActivityTypeName, ActivityType> = {
  Playing: ActivityType.Playing,
  Streaming: ActivityType.Streaming,
  Listening: ActivityType.Listening,
  Watching: ActivityType.Watching,
  Custom: ActivityType.Custom,
  Competing: ActivityType.Competing,
};

export function buildActivity(config: ActivityConfig): ActivityOptions {
  const activity: ActivityOptions = {
    name: config.name,
    type: ACTIVITY_TYPES[config.type],
  };
  if (config.state !== null) activity.state = config.state;
  if (config.type === "Streaming" && config.url !== null) activity.url = config.url;
  return activity;
}

export function createDiscordClient(): Client {
  return new Client({ intents: [GatewayIntentBits.Guilds] });
}

export function createBotStatusPort(client: Client): BotStatusPort {
  return {
    status(): BotStatus {
      return {
        pingMs: client.isReady() ? Math.max(0, client.ws.ping) : null,
        uptimeSeconds: process.uptime(),
      };
    },
  };
}

export function toCommandInteraction(
  interaction: ChatInputCommandInteraction,
): CommandInteraction {
  return {
    channelId: interaction.channelId,
    getString(name) {
      const option = interaction.options.get(name);
      if (!option) return null;
      if (typeof option.value === "string") return option.value;
      return option.channel?.id ?? null;
    },
    getBoolean(name) {
      return interaction.options.getBoolean(name) ?? false;
    },
    roleNames() {
      const member = interaction.member;
      if (!member) return [];
      if (Array.isArray(member.roles)) {
        return member.roles
          .map((roleId) => interaction.guild?.roles.cache.get(roleId)?.name ?? "")
          .filter((name) => name !== "");
      }
      return [...member.roles.cache.values()].map((role) => role.name);
    },
    isAdministrator() {
      return interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ?? false;
    },
    async reply(reply: CommandReply) {
      const ephemeral = reply.ephemeral === false ? 0 : MessageFlags.Ephemeral;

      let payload: InteractionReplyOptions;
      if (reply.view === undefined) {
        payload =
          ephemeral === 0
            ? { content: reply.content ?? "" }
            : { content: reply.content ?? "", flags: ephemeral };
      } else {
        const { components, flags } = toComponents(reply.view);
        payload = { components, flags: flags | ephemeral };
      }

      if (interaction.replied || interaction.deferred) {
        const message = await interaction.followUp(payload);
        scheduleDelete(() => message.delete(), reply.deleteAfterMs);
      } else {
        await interaction.reply(payload);
        scheduleDelete(() => interaction.deleteReply(), reply.deleteAfterMs);
      }
    },
  };
}

function scheduleDelete(remove: () => Promise<unknown>, afterMs: number | undefined): void {
  if (afterMs === undefined) return;
  const timer = setTimeout(() => {
    void (async () => {
      try {
        await remove();
      } catch {
        return;
      }
    })();
  }, afterMs);
  timer.unref();
}

export async function handleInteraction(
  interaction: Interaction,
  context: CommandContext,
  logger: Pick<LoggerPort, "warn" | "error">,
): Promise<void> {
  if (!interaction.isChatInputCommand()) return;

  const subcommandName = interaction.options.getSubcommand(false);
  const fullName = [interaction.commandName, subcommandName].filter(Boolean).join(" ");
  const command =
    interaction.commandName === ROOT_COMMAND && subcommandName !== null
      ? findSubcommand(subcommandName)
      : undefined;
  if (!command) {
    logger.warn(`comando desconocido: ${fullName}`);
    return;
  }

  try {
    await command.execute(toCommandInteraction(interaction), context);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`/${fullName} ha fallado: ${message}`);
    const payload: InteractionReplyOptions = {
      content: `❌ El comando ha fallado: ${message}`,
      flags: MessageFlags.Ephemeral,
    };
    try {
      if (interaction.replied || interaction.deferred) await interaction.followUp(payload);
      else await interaction.reply(payload);
    } catch {
      return;
    }
  }
}

export async function registerCommands(
  client: Client<true>,
  guildId: string | null,
  logger: Pick<LoggerPort, "info" | "warn">,
): Promise<void> {
  const payloads = [rootPayload()];
  if (guildId !== null) {
    await client.application.commands.set(payloads, guildId);
    logger.info(`registrado /${ROOT_COMMAND} en el guild ${guildId}`);
    return;
  }
  await client.application.commands.set(payloads);
  logger.warn(
    `GUILD_ID no configurado: /${ROOT_COMMAND} registrado globalmente (puede tardar en aparecer)`,
  );
}

export interface ShutdownOptions {
  stopLoop: () => Promise<void>;
  destroyClient: () => Promise<void> | void;
  logger: Pick<LoggerPort, "info" | "warn" | "error">;
  timeoutMs?: number;
  exit?: (code: number) => void;
}

export function createShutdown(options: ShutdownOptions): (signal: string) => Promise<void> {
  let started = false;

  return async (signal: string) => {
    if (started) return;
    started = true;
    options.logger.info(`recibida la senal ${signal}: apagando`);

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), options.timeoutMs ?? SHUTDOWN_TIMEOUT_MS);
      timer.unref();
    });

    const completed = await Promise.race([
      (async (): Promise<boolean> => {
        try {
          await options.stopLoop();
          await options.destroyClient();
          return true;
        } catch (error) {
          options.logger.error(
            `error al apagar: ${error instanceof Error ? error.message : String(error)}`,
          );
          return false;
        }
      })(),
      timeout,
    ]);

    if (timer !== undefined) clearTimeout(timer);

    if (completed) {
      options.logger.info("apagado completado");
      options.exit?.(0);
      return;
    }
    options.logger.error("el apagado no ha terminado a tiempo");
    options.exit?.(1);
  };
}

export function attachPresence(
  client: Client,
  activity: ActivityOptions,
  logger: Pick<LoggerPort, "warn">,
): () => void {
  const presence: PresenceData = {
    status: "online",
    activities: [activity],
  };

  const refresh = (): void => {
    if (!client.isReady()) return;
    try {
      client.user?.setPresence(presence);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(`no se ha podido enviar la presencia: ${message}`);
    }
  };

  client.on(Events.ShardReady, refresh);
  client.on(Events.ShardResume, refresh);
  return refresh;
}

export const READY_TIMEOUT_MS = 60_000;

export async function connect(options: {
  client: Client;
  config: AppConfig;
  logger: LoggerPort;
  onReady: (client: Client<true>) => void | Promise<void>;
  exit: (code: number) => void;
  readyTimeoutMs?: number;
}): Promise<void> {
  const { client, config, logger } = options;

  client.on(Events.Warn, (message: string) => logger.warn(`discord: ${message}`));
  client.on(Events.Error, (error: Error) => logger.error(`discord: ${error.message}`));

  const fail = (reason: string): void => {
    logger.error(reason);
    try {
      client.destroy();
    } catch (error) {
      logger.error(
        `no se ha podido destruir el cliente: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    options.exit(1);
  };

  const readyTimer: { current?: NodeJS.Timeout } = {};

  client.once(Events.ClientReady, (ready) => {
    clearTimeout(readyTimer.current);
    void (async () => {
      logger.info(`conectado como ${ready.user.tag} (${ready.user.id})`);
      await options.onReady(ready);
    })();
  });

  try {
    await client.login(config.discordToken);
  } catch (error) {
    fail(
      `no se ha podido conectar con Discord: ${error instanceof Error ? error.message : String(error)}`,
    );
    return;
  }

  if (client.isReady()) return;
  const readyTimeoutMs = options.readyTimeoutMs ?? READY_TIMEOUT_MS;
  readyTimer.current = setTimeout(() => {
    fail(`Discord no ha dejado listo el cliente en ${readyTimeoutMs} ms`);
  }, readyTimeoutMs);
  readyTimer.current.unref();
}

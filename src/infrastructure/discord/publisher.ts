import {
  AttachmentBuilder,
  type Channel,
  type Client,
  type MessageCreateOptions,
  type MessageEditOptions,
  type SendableChannels,
} from "discord.js";

import type { Alert } from "../../domain/entities/alert.ts";
import type { StatusView } from "../../domain/entities/status-view.ts";
import type { AlertNotifierPort } from "../../domain/ports/alerts.ts";
import type { LoggerPort } from "../../domain/ports/logger.ts";
import type { PublishResult, StatusPublisherPort } from "../../domain/ports/status-publisher.ts";
import { toComponents } from "./status-view.ts";

export const UNKNOWN_MESSAGE_CODE = 10008;

export interface StatusChannel {
  send(payload: MessageCreateOptions): Promise<{ id: string }>;
  messages: {
    fetch(id: string): Promise<{ edit(payload: MessageEditOptions): Promise<unknown> }>;
  };
}

export interface ChannelResolver {
  resolve(channelId: string): Promise<StatusChannel | null>;
}

interface EditableChannel {
  messages: {
    fetch(id: string): Promise<{ edit(payload: MessageEditOptions): Promise<unknown> }>;
  };
}

function asStatusChannel(channel: Channel): StatusChannel | null {
  if (!channel.isSendable() || !("messages" in channel)) return null;
  const sendable = channel as SendableChannels & EditableChannel;
  return {
    send: async (payload) => {
      const message = await sendable.send(payload);
      return { id: message.id };
    },
    messages: {
      fetch: async (id) => {
        const message = await sendable.messages.fetch(id);
        return { edit: (payload) => message.edit(payload) };
      },
    },
  };
}

export function createChannelResolver(client: Client): ChannelResolver {
  return {
    async resolve(channelId) {
      const channel = await client.channels.fetch(channelId);
      return channel ? asStatusChannel(channel) : null;
    },
  };
}

export function isUnknownMessage(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === UNKNOWN_MESSAGE_CODE;
}

export function createDiscordPublisher(
  resolver: ChannelResolver,
  logger: Pick<LoggerPort, "debug" | "warn">,
): StatusPublisherPort {
  return {
    async publish(
      channelId: string,
      view: StatusView,
      existingMessageId: string | null,
    ): Promise<PublishResult> {
      const channel = await resolver.resolve(channelId);
      if (!channel) {
        throw new Error(`el canal ${channelId} no existe o no admite mensajes`);
      }

      const { components, flags } = toComponents(view);
      const files =
        view.image === undefined
          ? []
          : [new AttachmentBuilder(view.image.png, { name: view.image.fileName })];

      if (existingMessageId !== null) {
        try {
          const message = await channel.messages.fetch(existingMessageId);
          const payload: MessageEditOptions = { components, flags, attachments: [] };
          if (files.length > 0) payload.files = files;
          await message.edit(payload);
          return { messageId: existingMessageId, created: false };
        } catch (error) {
          if (!isUnknownMessage(error)) throw error;
          logger.debug(`el mensaje ${existingMessageId} ya no existe: se publica uno nuevo`);
        }
      }

      const payload: MessageCreateOptions = { components, flags };
      if (files.length > 0) payload.files = files;
      const sent = await channel.send(payload);
      return { messageId: sent.id, created: true };
    },
  };
}

export function formatAlerts(alerts: Alert[]): string {
  return alerts
    .map(
      (alert) =>
        `${alert.severity === "critical" ? "🔴" : "🟠"} **${alert.title}**\n${alert.detail}`,
    )
    .join("\n\n");
}

export function createDiscordAlertNotifier(options: {
  resolver: ChannelResolver;
  alertChannelId: string | null;
  logger: Pick<LoggerPort, "warn" | "error">;
}): AlertNotifierPort {
  return {
    async notify(alerts: Alert[]): Promise<void> {
      if (options.alertChannelId === null) {
        for (const alert of alerts) {
          const line = `${alert.title} — ${alert.detail}`;
          if (alert.severity === "critical") options.logger.error(line);
          else options.logger.warn(line);
        }
        return;
      }
      const channel = await options.resolver.resolve(options.alertChannelId);
      if (!channel) {
        options.logger.error(
          `el canal de alertas ${options.alertChannelId} no existe o no admite mensajes`,
        );
        return;
      }
      await channel.send({ content: formatAlerts(alerts) });
    },
  };
}

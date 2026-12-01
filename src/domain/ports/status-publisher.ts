import type { StatusView } from "../entities/status-view.ts";

export interface PublishResult {
  messageId: string;
  created: boolean;
}

export interface StatusPublisherPort {
  publish(
    channelId: string,
    view: StatusView,
    existingMessageId: string | null,
  ): Promise<PublishResult>;
}

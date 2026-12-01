
export interface ChannelState {
  messageId: string | null;
  updatedAt: string | null;
}

export interface StateStorePort {
  getStatusChannelId(): Promise<string | null>;
  setStatusChannelId(channelId: string | null): Promise<void>;
  getChannelState(channelId: string): Promise<ChannelState | null>;
  getMessageId(channelId: string): Promise<string | null>;
  setMessageId(channelId: string, messageId: string | null, updatedAt?: Date): Promise<void>;
}

import type { BotStatus } from "../entities/status-snapshot.ts";

export interface BotStatusPort {
  status(): BotStatus;
}

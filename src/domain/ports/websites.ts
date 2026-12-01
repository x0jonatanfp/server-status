import type { WebsiteStatus } from "../entities/website-status.ts";

export interface WebsiteProbePort {
  probe(): Promise<WebsiteStatus[]>;
}

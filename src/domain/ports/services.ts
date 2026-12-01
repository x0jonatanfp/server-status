import type { ServiceGroupStatus } from "../entities/service-status.ts";

export interface ServiceStatusPort {
  collect(): Promise<ServiceGroupStatus[]>;
}

import type { Alert } from "../entities/alert.ts";

export interface AlertNotifierPort {
  notify(alerts: Alert[]): Promise<void>;
}

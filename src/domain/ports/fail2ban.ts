import type { Fail2banStatus, Fail2banUnbanResult } from "../entities/fail2ban-status.ts";

export interface Fail2banPort {
  status(): Promise<Fail2banStatus>;
  unban(ip: string): Promise<Fail2banUnbanResult>;
}

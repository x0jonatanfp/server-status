export interface Fail2banJailStatus {
  name: string;
  banned: number | null;
}

export interface Fail2banStatus {
  available: boolean;
  totalBanned: number;
  jails: Fail2banJailStatus[];
  error: string | null;
}

export interface Fail2banUnbanJail {
  name: string;
  ok: boolean;
  error: string | null;
}

export interface Fail2banUnbanResult {
  ip: string;
  jails: Fail2banUnbanJail[];
}

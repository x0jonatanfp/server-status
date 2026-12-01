import { isIP } from "node:net";

import type {
  Fail2banStatus,
  Fail2banUnbanJail,
  Fail2banUnbanResult,
} from "../../domain/entities/fail2ban-status.ts";
import type { Fail2banPort } from "../../domain/ports/fail2ban.ts";
import { defaultExec, stderrOf, stdoutOf, type ExecFileFn } from "../exec.ts";

export const DEFAULT_SUDO_PATH = "/usr/bin/sudo";
export const DEFAULT_FAIL2BAN_CLIENT_PATH = "/usr/bin/fail2ban-client";
export const DEFAULT_FAIL2BAN_UNBAN_HELPER_PATH = "/usr/local/bin/f2b-unban";
const DEFAULT_TIMEOUT_MS = 5000;

export class InvalidIpError extends Error {
  constructor(ip: string) {
    super(`${JSON.stringify(ip)} no es una IP valida`);
    this.name = "InvalidIpError";
  }
}

export interface Fail2banClientOptions {
  sudoPath?: string;
  clientPath?: string;
  helperPath?: string;
  timeoutMs?: number;
  exec?: ExecFileFn;
}

export function createFail2banClient(options: Fail2banClientOptions = {}): Fail2banPort {
  const setup: Fail2banClient = {
    exec: options.exec ?? defaultExec,
    sudoPath: options.sudoPath ?? DEFAULT_SUDO_PATH,
    clientPath: options.clientPath ?? DEFAULT_FAIL2BAN_CLIENT_PATH,
    helperPath: options.helperPath ?? DEFAULT_FAIL2BAN_UNBAN_HELPER_PATH,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };

  return {
    status: () => fetchStatus(setup),
    unban: (ip: string) => unbanIp(ip, setup),
  };
}

interface Fail2banClient {
  exec: ExecFileFn;
  sudoPath: string;
  clientPath: string;
  helperPath: string;
  timeoutMs: number;
}

async function runClient(client: Fail2banClient, args: string[]): Promise<string> {
  const { stdout } = await client.exec(client.sudoPath, ["-n", client.clientPath, ...args], {
    timeout: client.timeoutMs,
  });
  return stdout;
}

async function runHelper(client: Fail2banClient, jail: string, ip: string): Promise<void> {
  await client.exec(client.sudoPath, ["-n", client.helperPath], {
    timeout: client.timeoutMs,
    input: `${jail} ${ip}\n`,
  });
}

async function fetchStatus(client: Fail2banClient): Promise<Fail2banStatus> {
  let overview: string;
  try {
    overview = await runClient(client, ["status"]);
  } catch (error) {
    return {
      available: false,
      totalBanned: 0,
      jails: [],
      error: describeError(error),
    };
  }

  const names = parseJailList(overview);
  const jails = await Promise.all(
    names.map(async (name) => {
      try {
        return { name, banned: parseCurrentlyBanned(await runClient(client, ["status", name])) };
      } catch {
        return { name, banned: null };
      }
    }),
  );

  const totalBanned = jails.reduce((total, jail) => total + (jail.banned ?? 0), 0);
  return { available: true, totalBanned, jails, error: null };
}

async function unbanIp(ip: string, client: Fail2banClient): Promise<Fail2banUnbanResult> {
  const trimmed = ip.trim();
  if (isIP(trimmed) === 0) throw new InvalidIpError(ip);

  const names = parseJailList(await runClient(client, ["status"]));
  const jails: Fail2banUnbanJail[] = await Promise.all(
    names.map(async (name) => {
      try {
        await runHelper(client, name, trimmed);
        return { name, ok: true, error: null };
      } catch (error) {
        return { name, ok: false, error: describeError(error) };
      }
    }),
  );

  return { ip: trimmed, jails };
}

export function parseJailList(output: string): string[] {
  const match = /Jail list:\s*(.*)$/m.exec(output);
  if (!match?.[1]) return [];
  return match[1]
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
}

export function parseCurrentlyBanned(output: string): number | null {
  const match = /Currently banned:\s*(\d+)/.exec(output);
  return match?.[1] === undefined ? null : Number(match[1]);
}

function describeError(error: unknown): string {
  const parts = [error instanceof Error ? error.message : String(error)];
  const stream = stderrOf(error).trim() || stdoutOf(error).trim();
  const detail = stream.split("\n").at(-1) ?? "";
  if (detail !== "") parts.push(detail);
  return parts.filter((part) => part !== "").join(": ");
}

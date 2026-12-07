import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

import dotenv from "dotenv";

import { DEFAULT_LOG_FILE, DEFAULT_LOG_LEVEL } from "../logging/logger.ts";
import { fail } from "./validation.ts";

export type ActivityTypeName =
  | "Playing"
  | "Streaming"
  | "Listening"
  | "Watching"
  | "Custom"
  | "Competing";

export const ACTIVITY_TYPE_NAMES: readonly ActivityTypeName[] = [
  "Playing",
  "Streaming",
  "Listening",
  "Watching",
  "Custom",
  "Competing",
];

export interface ActivityConfig {
  type: ActivityTypeName;
  name: string;
  state: string | null;
  url: string | null;
}

export type StatusLayout = "text" | "image";

export const STATUS_LAYOUTS: readonly StatusLayout[] = ["text", "image"];

export interface AppConfig {
  discordToken: string;
  botDisplayName: string;
  activity: ActivityConfig;
  statusChannelIds: string[];
  alertChannelId: string | null;
  guildId: string | null;
  requiredRoles: string[];
  updateIntervalSeconds: number;
  statusLayout: StatusLayout;
  httpTimeoutMs: number;
  statePath: string;
  inventoryPath: string;
  logFile: string | null;
  logLevel: string;
  sudoPath: string;
  fail2banClientPath: string;
  fail2banUnbanHelperPath: string;
}

const DEFAULT_INVENTORY_PATH = "inventory.yaml";
const DEFAULT_STATE_PATH = "data/state.json";
const DEFAULT_UPDATE_INTERVAL_SECONDS = 300;
const DEFAULT_HTTP_TIMEOUT_MS = 8000;
const DEFAULT_SUDO_PATH = "/usr/bin/sudo";
const DEFAULT_FAIL2BAN_CLIENT_PATH = "/usr/bin/fail2ban-client";
const DEFAULT_FAIL2BAN_UNBAN_HELPER_PATH = "/usr/local/bin/f2b-unban";

function readEnv(env: Record<string, string | undefined>, key: string): string | undefined {
  const raw = env[key];
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  return trimmed === "" ? undefined : trimmed;
}

function requiredEnv(env: Record<string, string | undefined>, key: string): string {
  return readEnv(env, key) ?? fail(`falta la variable obligatoria ${key} en el .env`);
}

function optionalEnv(env: Record<string, string | undefined>, key: string): string | null {
  return readEnv(env, key) ?? null;
}

function intEnv(
  env: Record<string, string | undefined>,
  key: string,
  fallback: number,
  bounds: { min?: number; max?: number } = {},
): number {
  const raw = readEnv(env, key);
  if (raw === undefined) return fallback;
  if (!/^-?\d+$/.test(raw)) {
    fail(`${key} debe ser un numero entero (recibido: ${JSON.stringify(raw)})`);
  }
  const value = Number(raw);
  if (bounds.min !== undefined && value < bounds.min) {
    fail(`${key} debe ser >= ${bounds.min} (recibido: ${value})`);
  }
  if (bounds.max !== undefined && value > bounds.max) {
    fail(`${key} debe ser <= ${bounds.max} (recibido: ${value})`);
  }
  return value;
}

function snowflakeEnv(
  env: Record<string, string | undefined>,
  key: string,
  required: true,
): string;
function snowflakeEnv(
  env: Record<string, string | undefined>,
  key: string,
  required: false,
): string | null;
function snowflakeEnv(
  env: Record<string, string | undefined>,
  key: string,
  required: boolean,
): string | null {
  const raw = required ? requiredEnv(env, key) : optionalEnv(env, key);
  if (raw === null) return null;
  if (!/^\d{17,20}$/.test(raw)) {
    fail(`${key} debe ser un id de Discord (17-20 digitos, recibido: ${JSON.stringify(raw)})`);
  }
  return raw;
}

function snowflakeListEnv(
  env: Record<string, string | undefined>,
  key: string,
  fallbackKey: string | null,
): string[] {
  const raw = optionalEnv(env, key) ?? (fallbackKey ? optionalEnv(env, fallbackKey) : null);
  if (raw === null || raw.trim() === "") {
    fail(`falta la variable obligatoria ${key} en el .env`);
  }
  const ids = raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  if (ids.length === 0) {
    fail(`falta la variable obligatoria ${key} en el .env`);
  }
  for (const id of ids) {
    if (!/^\d{17,20}$/.test(id)) {
      fail(`${key} debe contener ids de Discord (17-20 digitos, recibido: ${JSON.stringify(id)})`);
    }
  }
  return [...new Set(ids)];
}

export function parseRequiredRoles(raw: string | undefined): string[] {
  if (!raw || raw.trim() === "") return [];
  const roles = raw
    .split(",")
    .map((part) => part.trim().replace(/^@/, ""))
    .filter((part) => part !== "");
  return [...new Set(roles)];
}

function parseStatusLayout(raw: string | undefined): StatusLayout {
  if (raw === undefined) return "text";
  const found = STATUS_LAYOUTS.find((layout) => layout === raw.toLowerCase());
  return found ?? fail(`STATUS_LAYOUT debe ser uno de: ${STATUS_LAYOUTS.join(", ")}`);
}

function parseActivityType(raw: string | undefined): ActivityTypeName {
  if (raw === undefined) return "Custom";
  const found = ACTIVITY_TYPE_NAMES.find((name) => name.toLowerCase() === raw.toLowerCase());
  return found ?? fail(`BOT_ACTIVITY_TYPE debe ser uno de: ${ACTIVITY_TYPE_NAMES.join(", ")}`);
}

export function parseAppConfig(env: Record<string, string | undefined>): AppConfig {
  return {
    discordToken: requiredEnv(env, "DISCORD_TOKEN"),
    botDisplayName: optionalEnv(env, "BOT_DISPLAY_NAME") ?? "server-status",
    activity: {
      type: parseActivityType(readEnv(env, "BOT_ACTIVITY_TYPE")),
      name: optionalEnv(env, "BOT_ACTIVITY_NAME") ?? "server status",
      state: optionalEnv(env, "BOT_ACTIVITY_STATE"),
      url: optionalEnv(env, "BOT_ACTIVITY_URL"),
    },
    statusChannelIds: snowflakeListEnv(env, "STATUS_CHANNEL_IDS", "STATUS_CHANNEL_ID"),
    alertChannelId: snowflakeEnv(env, "ALERT_CHANNEL_ID", false),
    guildId: snowflakeEnv(env, "GUILD_ID", false),
    requiredRoles: parseRequiredRoles(optionalEnv(env, "REQUIRED_ROLES") ?? undefined),
    updateIntervalSeconds: intEnv(env, "UPDATE_INTERVAL", DEFAULT_UPDATE_INTERVAL_SECONDS, {
      min: 10,
      max: 86_400,
    }),
    statusLayout: parseStatusLayout(readEnv(env, "STATUS_LAYOUT")),
    httpTimeoutMs: intEnv(env, "HTTP_TIMEOUT_MS", DEFAULT_HTTP_TIMEOUT_MS, { min: 100 }),
    statePath: optionalEnv(env, "STATE_PATH") ?? DEFAULT_STATE_PATH,
    inventoryPath: optionalEnv(env, "INVENTORY_PATH") ?? DEFAULT_INVENTORY_PATH,
    logFile: readEnv(env, "LOG_FILE") ?? DEFAULT_LOG_FILE,
    logLevel: readEnv(env, "LOG_LEVEL") ?? DEFAULT_LOG_LEVEL,
    sudoPath: optionalEnv(env, "SUDO_PATH") ?? DEFAULT_SUDO_PATH,
    fail2banClientPath: optionalEnv(env, "FAIL2BAN_CLIENT") ?? DEFAULT_FAIL2BAN_CLIENT_PATH,
    fail2banUnbanHelperPath:
      optionalEnv(env, "FAIL2BAN_UNBAN_HELPER") ?? DEFAULT_FAIL2BAN_UNBAN_HELPER_PATH,
  };
}

export function parseEnvFile(path: string): Record<string, string> {
  try {
    return dotenv.parse(readFileSync(path, "utf8"));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return {};
    fail(`no se puede leer ${path}: ${(error as Error).message}`);
  }
}

export interface LoadAppConfigOptions {
  env?: Record<string, string | undefined>;
  cwd?: string;
  envFile?: string;
}

export function loadAppConfig(options: LoadAppConfigOptions = {}): AppConfig {
  const cwd = options.cwd ?? process.cwd();
  const envFile = absolute(cwd, options.envFile ?? ".env");
  const processEnv = options.env ?? process.env;

  const merged: Record<string, string | undefined> = { ...parseEnvFile(envFile), ...processEnv };
  const app = parseAppConfig(merged);
  app.inventoryPath = absolute(cwd, app.inventoryPath);
  app.statePath = absolute(cwd, app.statePath);
  return app;
}

function absolute(cwd: string, path: string): string {
  return isAbsolute(path) ? path : resolve(cwd, path);
}

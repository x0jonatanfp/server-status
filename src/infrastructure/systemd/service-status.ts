import type { ServiceGroup } from "../../domain/entities/inventory.ts";
import type { ServiceGroupStatus, ServiceState } from "../../domain/entities/service-status.ts";
import type { ServiceStatusPort } from "../../domain/ports/services.ts";
import { defaultExec, stdoutOf, type ExecFileFn } from "../exec.ts";

export const DEFAULT_SYSTEMCTL_PATH = "/usr/bin/systemctl";
const DEFAULT_TIMEOUT_MS = 5000;

const KNOWN_STATES: readonly ServiceState[] = [
  "active",
  "activating",
  "deactivating",
  "failed",
  "inactive",
  "reloading",
];

export interface ServiceStatusPortOptions {
  groups: ServiceGroup[];
  systemctlPath?: string;
  timeoutMs?: number;
  exec?: ExecFileFn;
}

export function createServiceStatusPort(
  options: ServiceStatusPortOptions,
): ServiceStatusPort {
  const setup = {
    exec: options.exec ?? defaultExec,
    systemctlPath: options.systemctlPath ?? DEFAULT_SYSTEMCTL_PATH,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };

  return {
    collect: () => collectServices(options.groups, setup),
  };
}

interface SystemctlSetup {
  exec: ExecFileFn;
  systemctlPath: string;
  timeoutMs: number;
}

type UnitScope = "system" | "user";

interface UnitInfo {
  loadState: string;
  activeState: string;
}

async function collectServices(
  groups: ServiceGroup[],
  setup: SystemctlSetup,
): Promise<ServiceGroupStatus[]> {
  const [system, user] = await Promise.all([
    showUnits(groups.flatMap((group) => group.units), "system", setup),
    showUnits(groups.flatMap((group) => group.userUnits ?? []), "user", setup),
  ]);
  return groups.map((group) => ({
    group: group.group,
    units: [
      ...group.units.map((unit) => ({ unit, state: stateOf(system.get(unit)) })),
      ...(group.userUnits ?? []).map((unit) => ({ unit, state: stateOf(user.get(unit)) })),
    ],
  }));
}

function userManagerEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    XDG_RUNTIME_DIR: process.env["XDG_RUNTIME_DIR"] ?? `/run/user/${process.getuid?.()}`,
  };
}

function stateOf(info: UnitInfo | undefined): ServiceState {
  if (!info) return "unknown";
  if (info.loadState === "not-found" || info.loadState === "error") return "unknown";
  const state = info.activeState as ServiceState;
  return KNOWN_STATES.includes(state) ? state : "unknown";
}

async function showUnits(
  units: string[],
  scope: UnitScope,
  setup: SystemctlSetup,
): Promise<Map<string, UnitInfo>> {
  const result = new Map<string, UnitInfo>();
  if (units.length === 0) return result;

  const show = ["show", "-p", "Id,LoadState,ActiveState,SubState", "--", ...new Set(units)];
  const args = scope === "user" ? ["--user", ...show] : show;
  const options = {
    timeout: setup.timeoutMs,
    ...(scope === "user" ? { env: userManagerEnv() } : {}),
  };

  let stdout: string;
  try {
    ({ stdout } = await setup.exec(setup.systemctlPath, args, options));
  } catch (error) {
    stdout = stdoutOf(error);
  }

  for (const block of stdout.split(/\n\s*\n/)) {
    const fields = new Map<string, string>();
    for (const line of block.split("\n")) {
      const separator = line.indexOf("=");
      if (separator === -1) continue;
      fields.set(line.slice(0, separator), line.slice(separator + 1).trim());
    }
    const id = fields.get("Id");
    if (!id) continue;
    const info: UnitInfo = {
      loadState: fields.get("LoadState") ?? "",
      activeState: fields.get("ActiveState") ?? "",
    };
    result.set(id, info);
    result.set(id.replace(/\.\w+$/, ""), info);
  }
  return result;
}

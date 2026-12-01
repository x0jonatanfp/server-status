import type { TemperatureSensor } from "../../domain/entities/inventory.ts";
import { defaultExec, stdoutOf, type ExecFileFn } from "../exec.ts";

export const DEFAULT_SMARTCTL_PATH = "/usr/sbin/smartctl";
export const DEFAULT_SUDO_PATH = "/usr/bin/sudo";
const DEFAULT_TIMEOUT_MS = 5000;

export interface SmartctlTemperatureReader {
  read(sensor: TemperatureSensor): Promise<number | null>;
}

export interface SmartctlTemperatureReaderOptions {
  smartctlPath?: string;
  sudoPath?: string;
  timeoutMs?: number;
  exec?: ExecFileFn;
}

export function createSmartctlTemperatureReader(
  options: SmartctlTemperatureReaderOptions = {},
): SmartctlTemperatureReader {
  const setup = {
    exec: options.exec ?? defaultExec,
    smartctlPath: options.smartctlPath ?? DEFAULT_SMARTCTL_PATH,
    sudoPath: options.sudoPath ?? DEFAULT_SUDO_PATH,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };

  return {
    read: (sensor) => (sensor.device ? readDevice(sensor.device, setup) : Promise.resolve(null)),
  };
}

interface SmartctlSetup {
  exec: ExecFileFn;
  smartctlPath: string;
  sudoPath: string;
  timeoutMs: number;
}

async function readDevice(device: string, setup: SmartctlSetup): Promise<number | null> {
  const args = ["-j", "-A", "-d", "sat", device];

  const direct = await runSmartctl(setup.exec, setup.smartctlPath, args, setup.timeoutMs);
  if (direct !== null) return direct;

  const viaSudo = await runSmartctl(
    setup.exec,
    setup.sudoPath,
    ["-n", setup.smartctlPath, ...args],
    setup.timeoutMs,
  );
  return viaSudo;
}

async function runSmartctl(
  exec: ExecFileFn,
  file: string,
  args: string[],
  timeout: number,
): Promise<number | null> {
  let stdout: string;
  try {
    ({ stdout } = await exec(file, args, { timeout }));
  } catch (error) {
    stdout = stdoutOf(error);
  }

  if (stdout.trim() === "") return null;
  try {
    const parsed: unknown = JSON.parse(stdout);
    if (typeof parsed !== "object" || parsed === null) return null;
    const temperature = (parsed as { temperature?: { current?: unknown } }).temperature;
    const current = temperature?.current;
    return typeof current === "number" ? current : null;
  } catch {
    return null;
  }
}

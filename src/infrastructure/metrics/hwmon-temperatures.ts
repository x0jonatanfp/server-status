import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { TemperatureSensor } from "../../domain/entities/inventory.ts";

export const DEFAULT_HWMON_ROOT = "/sys/class/hwmon";

export interface HwmonFileSystem {
  listDir(path: string): string[];
  readFile(path: string): string;
}

export const nodeHwmonFileSystem: HwmonFileSystem = {
  listDir: (path) => readdirSync(path),
  readFile: (path) => readFileSync(path, "utf8"),
};

export interface HwmonTemperatureReader {
  read(sensors: TemperatureSensor[]): Array<number | null>;
}

export interface HwmonTemperatureReaderOptions {
  hwmonRoot?: string;
  fileSystem?: HwmonFileSystem;
}

export function createHwmonTemperatureReader(
  options: HwmonTemperatureReaderOptions = {},
): HwmonTemperatureReader {
  const root = options.hwmonRoot ?? DEFAULT_HWMON_ROOT;
  const fileSystem = options.fileSystem ?? nodeHwmonFileSystem;

  return {
    read(sensors) {
      const chips = listHwmonChips(root, fileSystem);
      return sensors.map((sensor) => readSensor(chips, sensor, fileSystem));
    },
  };
}

interface HwmonChip {
  chip: string;
  dir: string;
}

function listHwmonChips(root: string, fileSystem: HwmonFileSystem): HwmonChip[] {
  let entries: string[];
  try {
    entries = fileSystem.listDir(root);
  } catch {
    return [];
  }

  const chips: HwmonChip[] = [];
  for (const entry of entries) {
    if (!entry.startsWith("hwmon")) continue;
    const dir = join(root, entry);
    try {
      chips.push({ chip: fileSystem.readFile(join(dir, "name")).trim(), dir });
    } catch {
      continue;
    }
  }
  return chips;
}

function readSensor(
  chips: HwmonChip[],
  sensor: TemperatureSensor,
  fileSystem: HwmonFileSystem,
): number | null {
  const chip = chips.find((entry) => entry.chip === sensor.chip);
  if (!chip) return null;

  const index =
    sensor.label === undefined
      ? (sensor.index ?? 1)
      : findLabelIndex(chip.dir, sensor.label, fileSystem);
  if (index === null) return null;

  const raw = readNumber(join(chip.dir, `temp${index}_input`), fileSystem);
  return raw === null ? null : raw / 1000;
}

function findLabelIndex(dir: string, label: string, fileSystem: HwmonFileSystem): number | null {
  let entries: string[];
  try {
    entries = fileSystem.listDir(dir);
  } catch {
    return null;
  }

  for (const entry of entries) {
    const match = /^temp(\d+)_label$/.exec(entry);
    if (!match?.[1]) continue;
    try {
      if (fileSystem.readFile(join(dir, entry)).trim() === label) return Number(match[1]);
    } catch {
      continue;
    }
  }
  return null;
}

function readNumber(path: string, fileSystem: HwmonFileSystem): number | null {
  try {
    const value = Number(fileSystem.readFile(path).trim());
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

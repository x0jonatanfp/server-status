import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface GpuUsageReader {
  read(pattern: string | null): number | null;
}

export function createGpuUsageReader(): GpuUsageReader {
  return { read: readGpuBusyPercent };
}

export function readGpuBusyPercent(pattern: string | null): number | null {
  if (pattern === null) return null;

  for (const path of expandPathPattern(pattern)) {
    let raw: string;
    try {
      raw = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    const value = Number(raw.trim());
    if (!Number.isFinite(value)) continue;
    return Math.min(100, Math.max(0, value));
  }

  return null;
}

export function expandPathPattern(pattern: string): string[] {
  if (!pattern.startsWith("/")) return [];

  let paths = ["/"];
  for (const segment of pattern.split("/").filter((part) => part !== "")) {
    const next: string[] = [];
    for (const base of paths) {
      if (!segment.includes("*")) {
        next.push(join(base, segment));
        continue;
      }
      const matcher = segmentToRegExp(segment);
      let entries: string[];
      try {
        entries = readdirSync(base).sort();
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (matcher.test(entry)) next.push(join(base, entry));
      }
    }
    paths = next;
  }
  return paths;
}

function segmentToRegExp(segment: string): RegExp {
  const escaped = segment.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`);
}

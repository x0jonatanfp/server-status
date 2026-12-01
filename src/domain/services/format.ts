
export const NOT_AVAILABLE = "N/A";

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return NOT_AVAILABLE;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const decimals = unit >= 3 ? 1 : 0;
  return `${value.toFixed(decimals)} ${BYTE_UNITS[unit]}`;
}

export function formatPercent(value: number | null, decimals = 1): string {
  if (value === null || !Number.isFinite(value)) return NOT_AVAILABLE;
  return `${value.toFixed(decimals)}%`;
}

export function formatCelsius(value: number | null, decimals = 1): string {
  if (value === null || !Number.isFinite(value)) return NOT_AVAILABLE;
  return `${value.toFixed(decimals)} °C`;
}

export function formatMilliseconds(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return NOT_AVAILABLE;
  return `${Math.round(value)} ms`;
}

export function formatUptime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return NOT_AVAILABLE;
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const clock = `${String(hours).padStart(2, "0")}h ${String(minutes).padStart(2, "0")}m`;
  return days > 0 ? `${days}d ${clock}` : clock;
}

export function formatClock(date: Date): string {
  return formatShortClock(date) + `:${pad(date.getSeconds())}`;
}

export function formatShortClock(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatAgo(seconds: number): string {
  const total = Math.max(0, seconds);
  return total < 60 ? `hace ${Math.round(total)} s` : `hace ${formatUptime(total)}`;
}

export function formatInterval(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const minutes = seconds / 60;
  if (Number.isInteger(minutes)) return `${minutes} min`;
  return `${minutes.toFixed(1)} min`;
}

export function progressBar(
  percent: number | null,
  blocks: number,
  filled = FILLED_BLOCK,
  empty = EMPTY_BLOCK,
): string {
  if (percent === null || !Number.isFinite(percent)) return empty.repeat(blocks);
  const clamped = Math.min(100, Math.max(0, percent));
  const used = clamped > 0 ? Math.max(1, Math.round((clamped / 100) * blocks)) : 0;
  return filled.repeat(used) + empty.repeat(blocks - used);
}

export const FILLED_BLOCK = "🟪";
export const EMPTY_BLOCK = "⬜";

export function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0xfe0f || code === 0x200d) continue;
    width += isWideCodePoint(code) ? 2 : 1;
  }
  return width;
}

function isWideCodePoint(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2600 && code <= 0x27bf) ||
    (code >= 0x2b00 && code <= 0x2bff) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f000 && code <= 0x1faff)
  );
}

export function packEntries(
  entries: readonly string[],
  options: { maxWidth: number; separator?: string; indent?: string },
): string[] {
  const separator = options.separator ?? " ";
  const indent = options.indent ?? "";
  const lines: string[] = [];
  let current = "";

  for (const entry of entries) {
    if (current === "") {
      current = entry;
      continue;
    }
    const candidate = `${current}${separator}${entry}`;
    if (displayWidth(indent + candidate) > options.maxWidth) {
      lines.push(indent + current);
      current = entry;
    } else {
      current = candidate;
    }
  }
  if (current !== "") lines.push(indent + current);
  return lines;
}

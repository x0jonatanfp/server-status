export const MIN_VALID_CELSIUS = 1;
export const MAX_VALID_CELSIUS = 120;

export function normalizeReading(celsius: number | null | undefined): number | null {
  if (typeof celsius !== "number" || !Number.isFinite(celsius)) return null;
  if (celsius < MIN_VALID_CELSIUS || celsius > MAX_VALID_CELSIUS) return null;
  return Math.round(celsius * 10) / 10;
}

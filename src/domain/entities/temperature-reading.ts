export type TemperatureSource = "hwmon" | "smartctl";

export interface TemperatureReading {
  name: string;
  celsius: number | null;
  warn: number;
  crit: number;
  source: TemperatureSource;
  detail: string;
}

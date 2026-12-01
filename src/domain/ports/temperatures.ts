import type { TemperatureReading } from "../entities/temperature-reading.ts";

export interface TemperaturePort {
  collect(): Promise<TemperatureReading[]>;
}

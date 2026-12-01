import type { Level } from "../services/thresholds.ts";

export interface StatusView {
  blocks: string[];
  level: Level;
  accentColor: number;
}

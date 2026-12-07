import type { Level } from "../services/thresholds.ts";

export interface StatusImage {
  png: Buffer;
  fileName: string;
  altText: string;
}

export interface StatusView {
  blocks: string[];
  level: Level;
  accentColor: number;
  image?: StatusImage;
}

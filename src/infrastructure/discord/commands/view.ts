import type { DisplayColors } from "../../../domain/entities/inventory.ts";
import type { StatusView } from "../../../domain/entities/status-view.ts";
import { accentColorFromHex } from "../../../domain/services/thresholds.ts";

export function infoView(blocks: string[], colors: DisplayColors): StatusView {
  return { blocks, level: "ok", accentColor: accentColorFromHex(colors.info) };
}

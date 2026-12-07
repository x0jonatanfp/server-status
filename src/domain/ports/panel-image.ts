import type { StatusImage } from "../entities/status-view.ts";
import type { StatusSnapshot } from "../entities/status-snapshot.ts";

export interface PanelImagePort {
  render(snapshot: StatusSnapshot): Promise<StatusImage>;
}

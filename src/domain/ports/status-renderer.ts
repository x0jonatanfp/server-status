import type { StatusSnapshot } from "../entities/status-snapshot.ts";
import type { StatusView } from "../entities/status-view.ts";

export interface StatusRendererPort {
  render(snapshot: StatusSnapshot): StatusView;
}

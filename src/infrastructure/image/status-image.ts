import { readFileSync } from "node:fs";
import { extname } from "node:path";

import satori from "satori";

import type { DisplayColors, ImageDisplaySettings } from "../../domain/entities/inventory.ts";
import type { StatusImage } from "../../domain/entities/status-view.ts";
import type { StatusSnapshot } from "../../domain/entities/status-snapshot.ts";
import type { PanelImagePort } from "../../domain/ports/panel-image.ts";
import { buildStatusPanel, type StatusPanel, type StatusPanelOptions } from "../../domain/services/status-panel.ts";
import { buildPanelTree } from "./panel-tree.ts";
import { renderSvgToPng } from "./resvg-wasm.ts";

const IMAGE_SCALE = 2;
const IMAGE_FILE_NAME = "status.png";

interface FontAsset {
  name: string;
  data: Buffer;
  weight: 400 | 700;
}

export interface PanelImageRendererOptions {
  panel: StatusPanelOptions;
  image: ImageDisplaySettings;
  colors: DisplayColors;
}

export function loadImageDataUri(path: string): string {
  const mime = extname(path).toLowerCase() === ".svg" ? "image/svg+xml" : "image/png";
  return `data:${mime};base64,${readFileSync(path).toString("base64")}`;
}

export function imageAltText(panel: StatusPanel): string {
  const parts = [`Panel de estado: ${panel.title}`];
  if (panel.services !== null) {
    parts.push(`servicios ${panel.services.running}/${panel.services.total}`);
  }
  if (panel.websites !== null) {
    parts.push(`webs ${panel.websites.up}/${panel.websites.total}`);
  }
  return parts.join(" · ");
}

export function createPanelImageRenderer(options: PanelImageRendererOptions): PanelImagePort {
  const fonts: FontAsset[] = [
    { name: "Sans", data: readFileSync(options.image.fonts.sans), weight: 400 },
    { name: "Sans", data: readFileSync(options.image.fonts.sansBold), weight: 700 },
    { name: "Mono", data: readFileSync(options.image.fonts.mono), weight: 400 },
  ];
  const logo = options.image.logo === null ? null : loadImageDataUri(options.image.logo);

  return {
    async render(snapshot: StatusSnapshot): Promise<StatusImage> {
      const panel = buildStatusPanel(snapshot, options.panel);
      const { tree, width } = buildPanelTree({
        panel,
        image: options.image,
        colors: options.colors,
        logo,
      });
      const svg = await satori(tree as Parameters<typeof satori>[0], { width, fonts });
      const png = await renderSvgToPng(svg, IMAGE_SCALE);
      return { png, fileName: IMAGE_FILE_NAME, altText: imageAltText(panel) };
    },
  };
}

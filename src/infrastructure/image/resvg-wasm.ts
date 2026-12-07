import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { initWasm, Resvg } from "@resvg/resvg-wasm";

const WASM_FILE = "index_bg.wasm";

let wasmReady: Promise<unknown> | null = null;

export function resolveResvgWasmPath(): string {
  const candidates = [
    join(dirname(fileURLToPath(import.meta.url)), WASM_FILE),
    join(process.cwd(), "node_modules", "@resvg", "resvg-wasm", WASM_FILE),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) {
    throw new Error(
      `no se encuentra ${WASM_FILE}: ejecuta pnpm build para copiarlo junto a dist/index.js`,
    );
  }
  return found;
}

export async function renderSvgToPng(svg: string, scale: number): Promise<Buffer> {
  if (wasmReady === null) {
    wasmReady = initWasm(readFileSync(resolveResvgWasmPath())).catch((error: unknown) => {
      wasmReady = null;
      throw error;
    });
  }
  await wasmReady;
  const png = new Resvg(svg, { fitTo: { mode: "zoom", value: scale } }).render().asPng();
  return Buffer.from(png);
}

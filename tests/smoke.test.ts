import { describe, expect, it } from "vitest";

import { main } from "../src/index.ts";

describe("punto de entrada", () => {
  it("exporta main sin arrancar el bot al importarlo", () => {
    expect(typeof main).toBe("function");
    expect(process.listenerCount("SIGINT")).toBe(0);
    expect(process.listenerCount("SIGTERM")).toBe(0);
  });
});

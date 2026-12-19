import { describe, expect, it } from "vitest";
import { isolationProbeEnabled } from "@/lib/db/isolation-check";

/** Sonde de l'isolation (ARC-07, v0.619) : active seulement dans les parcours e2e de la CI. */
describe("sonde de l'isolation", () => {
  it("jamais active en production ni sans la variable dédiée", () => {
    expect(isolationProbeEnabled({ ALTAIR_ENV: "production", ALTAIR_E2E_DIAG: "1" })).toBe(false);
    expect(isolationProbeEnabled({ ALTAIR_ENV: "test" })).toBe(false);
    expect(isolationProbeEnabled({})).toBe(false);
    expect(isolationProbeEnabled({ ALTAIR_ENV: "test", ALTAIR_E2E_DIAG: "1" })).toBe(true);
  });
});

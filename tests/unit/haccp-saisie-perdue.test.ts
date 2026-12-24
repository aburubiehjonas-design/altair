import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { finishCooling, addCoolingPoint } = vi.hoisted(() => ({ finishCooling: vi.fn(), addCoolingPoint: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: vi.fn(),
}));
vi.mock("@/lib/auth/session", async (original) => ({
  ...(await original<typeof import("@/lib/auth/session")>()),
  refusPrenom: async () => null,
  requirePage: async () => ({ ctx: { userId: "u", organizationId: "o" }, tablet: null }),
}));
vi.mock("@/lib/services/haccp/haccp-cooling", async (original) => ({
  ...(await original<typeof import("@/lib/services/haccp/haccp-cooling")>()),
  finishCooling,
  addCoolingPoint,
}));
import { coolingMeasureAction } from "@/app/(app)/haccp/refroidissement/actions";

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const idle = { status: "idle" as const, message: null };

describe("refroidissement : l'étape écrite avant « Terminer » est gardée (C01-188)", () => {
  beforeEach(() => vi.clearAllMocks());
  it("part avec la fin, comme avec un point", async () => {
    const mesure = { id: "x", e: "", temperature: "4", note: "glace ajoutée" };
    await coolingMeasureAction(idle, form({ ...mesure, intent: "fin" }));
    expect(finishCooling.mock.calls[0]![1]).toMatchObject({ temperature: "4", comment: "glace ajoutée" });
    addCoolingPoint.mockResolvedValue({ temperature: "4.0" });
    await coolingMeasureAction(idle, form({ ...mesure, intent: "point" }));
    expect(addCoolingPoint.mock.calls[0]![1]).toMatchObject({ note: "glace ajoutée" });
  });
  it("part aussi avec une fin gardée sans réseau", () => {
    const src = readFileSync("src/app/(app)/haccp/actions.ts", "utf8");
    expect(src.slice(src.indexOf("await finishCooling("))).toMatch(/^[^;]*comment: String\(p\.note/);
  });
});

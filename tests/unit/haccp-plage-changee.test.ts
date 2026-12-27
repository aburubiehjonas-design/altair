import { describe, expect, it, vi } from "vitest";

const { revalidatePath, recordTemperatures } = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
  recordTemperatures: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/lib/auth/session", async (original) => ({
  ...(await original<object>()),
  refusPrenom: async () => null,
  requirePage: async () => ({ ctx: { role: "owner", permissions: null } }),
}));
vi.mock("@/lib/services/haccp/haccp-temperatures", async (original) => ({
  ...(await original<object>()),
  recordTemperatures,
}));
import { submitRoundAction } from "@/app/(app)/haccp/actions";
import { HaccpError } from "@/lib/haccp/errors";

/**
 * C01-371 : un responsable resserre la plage d'un frigo pendant la tournée. Le refus demandait une action corrective dont le
 * champ n'existait pas sur l'écran resté ouvert, et chaque nouvel essai échouait.
 */
describe("tournée refusée : l'écran reprend les réglages du moment", () => {
  it("la page est relue avec le refus, qui reste dit", async () => {
    recordTemperatures.mockRejectedValue(
      new HaccpError("Frigo bar : température hors plage, indiquez l'action corrective."),
    );
    const r = await submitRoundAction({ id: "x", establishmentId: "e", readAt: "", entries: [] } as never);
    expect(r).toMatchObject({ ok: false, retry: false });
    expect(r.message).toContain("Frigo bar");
    expect(revalidatePath).toHaveBeenCalledWith("/haccp", "layout");
  });
});

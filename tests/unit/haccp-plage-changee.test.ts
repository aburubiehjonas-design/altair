import { describe, expect, it, vi } from "vitest";

const { revalidatePath, recordTemperatures, recordCleaning } = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
  recordTemperatures: vi.fn(),
  recordCleaning: vi.fn(),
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
vi.mock("@/lib/services/haccp/haccp-nettoyage-releves", async (original) => ({
  ...(await original<object>()),
  recordCleaning,
}));
import { recordCleaningAction, submitRoundAction } from "@/app/(app)/haccp/actions";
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

describe("nettoyage refusé : la liste reprend les validations du moment (C01-374)", () => {
  const idle = { status: "idle", message: null } as const;
  it("un poste déjà validé par un collègue remet la page à jour", async () => {
    revalidatePath.mockClear();
    recordCleaning.mockRejectedValue(new HaccpError("Ce poste est déjà validé aujourd'hui."));
    const r = await recordCleaningAction(idle, new FormData());
    expect(r).toEqual({ status: "error", message: "Ce poste est déjà validé aujourd'hui." });
    expect(revalidatePath).toHaveBeenCalledWith("/haccp/nettoyage", "layout");
  });
  it("les autres postes sont enregistrés, celui déjà fait est nommé", async () => {
    recordCleaning.mockImplementation(async (_ctx, input: { dejaFaits: (n: string[]) => void }) => {
      input.dejaFaits(["Hotte"]);
      return 2;
    });
    const r = await recordCleaningAction(idle, new FormData());
    expect(r.message).toBe("2 postes nettoyés enregistrés. Déjà validé aujourd'hui, non compté deux fois : Hotte.");
  });
});

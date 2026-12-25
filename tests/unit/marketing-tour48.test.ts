import { describe, expect, it, vi } from "vitest";
import { avecReprises } from "@/lib/web/coupure-reseau";

const coupure = () => new TypeError("Failed to fetch");

describe("morceaux d'un envoi lourd (tour 48 de l'appli Marketing)", () => {
  it("deux coupures de suite, puis le réseau revient : le morceau passe", async () => {
    const essai = vi.fn().mockRejectedValueOnce(coupure()).mockRejectedValueOnce(coupure()).mockResolvedValue("ok");
    expect(await avecReprises(essai, undefined, 0)).toBe("ok");
    expect(essai).toHaveBeenCalledTimes(3);
  });
  it("trois coupures : l'erreur remonte, l'écran propose de reprendre", async () => {
    const essai = vi.fn().mockRejectedValue(coupure());
    await expect(avecReprises(essai, undefined, 0)).rejects.toThrow("Failed to fetch");
    expect(essai).toHaveBeenCalledTimes(3);
  });
  it("une vraie erreur n'est pas rejouée", async () => {
    const essai = vi.fn().mockRejectedValue(new Error("boum"));
    await expect(avecReprises(essai, undefined, 0)).rejects.toThrow("boum");
    expect(essai).toHaveBeenCalledTimes(1);
  });
  it("un refus est rendu tel quel, sauf si l'appelant demande d'autres essais", async () => {
    const refus = vi.fn().mockResolvedValue({ ok: false });
    expect(await avecReprises(refus, undefined, 0)).toEqual({ ok: false });
    expect(refus).toHaveBeenCalledTimes(1);
    await avecReprises(refus, (r: { ok: boolean }) => !r.ok, 0);
    expect(refus).toHaveBeenCalledTimes(4);
  });
});

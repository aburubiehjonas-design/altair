import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ENVOI_MUET,
  GESTE_COUPURE,
  GESTE_MUET,
  MESSAGE_COUPURE,
  MESSAGE_MUET,
  envoiSansCoupure,
  estMessageCoupure,
  gesteSansCoupure,
  sansCoupure,
  selonPanne,
} from "@/lib/web/coupure-reseau";

/** Erreur de Next quand le serveur web renvoie sa page d'attente (502) pendant une mise en ligne. */
const muet = () => new Error("An unexpected response was received from the server.");
const coupure = () => new TypeError("Failed to fetch");

describe("ALTAIR qui redémarre n'est pas une coupure de réseau (chantier 11, tour 38)", () => {
  it("ne demande jamais de vérifier le réseau", () => {
    for (const m of [MESSAGE_MUET, GESTE_MUET, ENVOI_MUET]) {
      expect(m).toMatch(/^ALTAIR n'a pas répondu : .+ (Réessayez|Sinon, réessayez) dans une minute\.$/);
      expect(m).not.toMatch(/réseau|connexion/i);
    }
    const texte = "Pas de connexion : 2 photos non envoyées. Vérifiez le réseau, puis réessayez.";
    expect(selonPanne(muet(), texte)).toBe(
      "ALTAIR n'a pas répondu : 2 photos non envoyées. Réessayez dans une minute.",
    );
    expect(selonPanne(coupure(), texte)).toBe(texte);
  });

  it("formulaire, geste et envoi à part : le bon message dans les trois cas", async () => {
    const idle = { status: "idle", message: null as string | null };
    const form = (e: unknown) => sansCoupure<typeof idle>(() => Promise.reject(e))(idle, new FormData());
    expect((await form(muet())).message).toBe(MESSAGE_MUET);
    expect((await form(coupure())).message).toBe(MESSAGE_COUPURE);
    expect(await gesteSansCoupure(Promise.reject(muet()))).toEqual({ ok: false, message: GESTE_MUET });
    const siCoupure = { ok: false as const, error: GESTE_COUPURE, content: null };
    expect(await envoiSansCoupure(Promise.reject(muet()), siCoupure)).toEqual({ ...siCoupure, error: GESTE_MUET });
    expect(await envoiSansCoupure(Promise.reject(coupure()), siCoupure)).toBe(siCoupure);
    expect(await envoiSansCoupure(Promise.reject(muet()), null)).toBeNull();
  });

  it("ce que l'écran garde pour une coupure, il le garde aussi pendant un redémarrage", () => {
    for (const m of [MESSAGE_COUPURE, MESSAGE_MUET, GESTE_COUPURE, GESTE_MUET]) expect(estMessageCoupure(m)).toBe(true);
    for (const m of [null, undefined, "Quantité obligatoire."]) expect(estMessageCoupure(m)).toBe(false);
    // Comparer au seul message de coupure faisait perdre « Renvoyer » (photo), la perte de stock gardée et les lignes cochées.
    for (const f of [
      "src/components/purchasing/photo-buttons.tsx",
      "src/app/(app)/stocks/loss-forms.tsx",
      "src/app/(app)/haccp/tracabilite/rafale-photos.ts",
      "src/app/(app)/pointeuse/emargement/emargement-etat.ts",
    ]) {
      const code = readFileSync(f, "utf8");
      expect(code, f).toContain("estMessageCoupure(");
      expect(code, f).not.toMatch(/[!=]== (MESSAGE|GESTE)_COUPURE/);
    }
  });
});

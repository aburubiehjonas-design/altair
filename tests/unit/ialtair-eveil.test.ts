import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listen, listening, voiceOf } from "@/lib/help/voice";
import { normaliser } from "@/lib/ialtair/texte";

/** C10-158 à C10-160 : IA.LTAIR répond aussi vite à la première question qu'aux suivantes, et dit la même chose. */
describe("IA.LTAIR préparé d'avance", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.useRealTimers());

  it("les phrases des guides, comptées par morceaux ou d'un trait, donnent les mêmes poids", () => {
    const guides = [
      ["Ajouter un frigo", "nouveau frigo", "brancher une chambre froide"],
      ["Badger", "j'ai oublié de badger", "il a pas badgé"],
      ["Payer une facture", "facture payée", "régler un fournisseur"],
    ];
    const entier = listen(guides);
    const morceaux = listening(guides);
    let pauses = 0;
    let pas = morceaux.next();
    for (; !pas.done; pas = morceaux.next()) pauses++;
    expect(pauses).toBeGreaterThanOrEqual(guides.length * 2);
    expect(pas.value).toEqual(entier);
    // Chaque guide reste une répartition : la somme de ses parts vaut 1, bouts de mots jamais entendus compris.
    const large = entier.ids.size;
    for (let c = 0; c < guides.length; c++) {
      const parts = Array.from(entier.odds.slice(c * large, (c + 1) * large), Math.exp);
      expect(parts.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 4);
    }
    const dit = [...voiceOf(entier, "oubli de badge")!];
    expect(dit.indexOf(Math.max(...dit))).toBe(1);
  });

  it("une question se comprend pareil, que le serveur soit préparé ou non", async () => {
    const questions = [
      "combien je dois à mes fournisseurs",
      "qui travaille demain",
      "ventes de vin par mois",
      "ma marge",
    ];
    const lire = async (prepare: boolean) => {
      vi.resetModules();
      if (prepare) await (await import("@/lib/ialtair/eveil")).preparerIaltair(0);
      const { lireQuestion } = await import("@/lib/ialtair/intentions");
      const { HELP_GUIDES, searchHelp } = await import("@/lib/help");
      return questions.map((q) => [lireQuestion(q), searchHelp(q, HELP_GUIDES, 3).guides.map((g) => g.slug)]);
    };
    expect(await lire(true)).toEqual(await lire(false));
  }, 60_000);

  it("se prépare une seule fois, et seulement sur le vrai serveur", async () => {
    vi.useFakeTimers();
    const { prevoirEveil } = await import("@/lib/ialtair/eveil-prevu");
    expect(prevoirEveil("test")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(prevoirEveil("production")).toBe(true);
    expect(prevoirEveil("production")).toBe(false);
    expect(vi.getTimerCount()).toBe(1);
    vi.clearAllTimers();
  });

  it("un nom déjà lu se relit à l'identique, même après des milliers d'autres", () => {
    const avant = normaliser("Bière d'été 25 cl");
    for (let i = 0; i < 12_000; i++) normaliser(`Plat n° ${i}`);
    expect(normaliser("Bière d'été 25 cl")).toBe(avant);
    expect(normaliser("Bière d'été 25 cl")).toBe(avant);
    expect(avant).toBe("biere d ete 25 cl");
  });
});

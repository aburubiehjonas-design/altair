import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ATTENTE_MS, suivreGeste } from "@/lib/web/reseau-muet";

describe("Bouton qui tourne sur un Wi-Fi sans internet (audit 360°, C11-082)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const essai = (o: { enCours: boolean; joignable: boolean }) => {
    const etat = { ...o, montres: 0, caches: 0, finis: 0, sondes: 0 };
    const stop = suivreGeste({
      enCours: () => etat.enCours,
      joignable: async () => {
        etat.sondes++;
        return etat.joignable;
      },
      montrer: () => ++etat.montres,
      cacher: () => etat.caches++,
      fin: () => etat.finis++,
    });
    return { etat, stop };
  };

  it("le dit une seule fois, puis retire le message quand la réponse arrive", async () => {
    const { etat } = essai({ enCours: true, joignable: false });
    await vi.advanceTimersByTimeAsync(ATTENTE_MS - 1);
    expect(etat.montres).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(etat).toMatchObject({ montres: 1, caches: 0 });
    etat.enCours = false;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(etat).toMatchObject({ montres: 1, caches: 1, finis: 1 });
  });

  it("ne dit rien d'un traitement simplement long, ni d'un geste déjà terminé", async () => {
    const long = essai({ enCours: true, joignable: true });
    const fait = essai({ enCours: false, joignable: false });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(long.etat).toMatchObject({ montres: 0, sondes: 1, finis: 1 });
    expect(fait.etat).toMatchObject({ montres: 0, sondes: 0, finis: 1 });
  });

  it("retire le message au retour du réseau, et s'arrête tout seul au bout de six minutes", async () => {
    const retour = essai({ enCours: true, joignable: false });
    await vi.advanceTimersByTimeAsync(20_000);
    retour.etat.joignable = true;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(retour.etat).toMatchObject({ montres: 1, caches: 1, finis: 1 });
    const oubli = essai({ enCours: true, joignable: false });
    await vi.advanceTimersByTimeAsync(7 * 60_000);
    expect(oubli.etat).toMatchObject({ montres: 1, caches: 1, finis: 1 });
  });

  it("veille posée sur toutes les pages, chargée après l'écran", () => {
    expect(readFileSync("src/app/layout.tsx", "utf8")).toContain("<MiseAJourAuto />");
    expect(readFileSync("src/components/pwa/mise-a-jour-auto.tsx", "utf8")).toContain(
      'import("@/lib/web/apres-ecran")',
    );
    expect(readFileSync("src/lib/web/apres-ecran.ts", "utf8")).toContain("ecouterReseauMuet()");
  });
});

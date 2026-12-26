import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enFond, estCoupureReseau } from "@/lib/web/coupure-reseau";

const lire = (f: string) => readFileSync(f, "utf8");

describe("Wi-Fi sans internet pendant une heure (audit 360°, C11-081)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("les essais automatiques ne s'empilent pas derrière un appel sans réponse", async () => {
    let partis = 0;
    let repondre: (v: string) => void = () => {};
    const muet = () => {
      partis++;
      return new Promise<string>((ok) => (repondre = ok));
    };
    const pannes: unknown[] = [];
    for (let i = 0; i < 12; i++) {
      void enFond(muet, 12_000).catch((e) => pannes.push(e));
      await vi.advanceTimersByTimeAsync(20_000);
    }
    expect(partis).toBe(1);
    expect(pannes).toHaveLength(12);
    expect(pannes.every(estCoupureReseau)).toBe(true);
    // Le serveur répond enfin : l'essai suivant part tout de suite.
    repondre("ancien");
    await vi.advanceTimersByTimeAsync(0);
    await expect(enFond(async () => "à jour", 12_000)).resolves.toBe("à jour");
  });

  it("deux envois rapprochés partent l'un après l'autre, sans fausse coupure", async () => {
    const ordre: string[] = [];
    const lent = (nom: string) => async () => {
      ordre.push(`début ${nom}`);
      await new Promise((r) => setTimeout(r, 500));
      ordre.push(`fin ${nom}`);
      return nom;
    };
    const tous = Promise.all(["a", "b", "c"].map((n) => enFond(lent(n), 12_000)));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await tous).toEqual(["a", "b", "c"]);
    expect(ordre).toEqual(["début a", "fin a", "début b", "fin b", "début c", "fin c"]);
  });

  it("une panne libère la place, et un appel oublié finit par être abandonné", async () => {
    const panne = new Error("panne");
    await expect(enFond(() => Promise.reject(panne), 1_000)).rejects.toBe(panne);
    void enFond(() => new Promise(() => {}), 1_000).catch(() => {});
    await vi.advanceTimersByTimeAsync(6 * 60_000 + 1);
    await expect(enFond(async () => 1, 1_000)).resolves.toBe(1);
  });

  it("panier partagé et saisies gardées hors ligne passent par cette file", () => {
    for (const [fichier, action] of [
      ["src/app/(app)/achats/catalogue/panier-partage.ts", "loadSharedCartAction"],
      ["src/app/(app)/achats/catalogue/panier-partage.ts", "saveSharedCartAction"],
      ["src/app/(app)/haccp/offline-sync.tsx", "syncOfflineHaccpAction"],
      ["src/app/(app)/haccp/offline-sync.tsx", "syncOfflineReadingsAction"],
      ["src/components/purchasing/kept-losses.tsx", "recordLossAction"],
      ["src/components/purchasing/offline-queue.tsx", "send"],
    ] as const) {
      expect(lire(fichier), action).toMatch(new RegExp(String.raw`enFond\(\s*\(\) =>\s*${action}\(`));
      expect(lire(fichier), action).not.toMatch(new RegExp(String.raw`avecDelai\(\s*${action}\(`));
    }
  });
});

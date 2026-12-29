import { describe, expect, it } from "vitest";
import { groupBy } from "@/lib/cache/memo";
import { convertir, parcourir, rangerLong } from "@/lib/web/souffleur";

/** Audit 360°, C10-175 : les longues listes se parcourent sans bloquer les autres pages, avec le même résultat. */
describe("longues listes parcourues en laissant passer les autres pages", () => {
  const lignes = Array.from({ length: 5_000 }, (_, i) => ({ cle: `s${(i * 7919) % 97}`, i }));

  it("même ordre et même rangement que d'une traite", async () => {
    expect(await convertir(lignes, (l) => l.i * 2)).toEqual(lignes.map((l) => l.i * 2));
    const range = await rangerLong(lignes, (l) => l.cle),
      attendu = groupBy(lignes, (l) => l.cle);
    expect([...range.keys()]).toEqual([...attendu.keys()]);
    expect(range).toEqual(attendu);
    expect(await convertir([], () => 1)).toEqual([]);
  });

  it("un travail long rend la main avant la fin", async () => {
    let fini = false,
      passages = 0;
    const autre = (async () => {
      while (!fini) {
        await new Promise((r) => setImmediate(r));
        passages++;
      }
    })();
    await parcourir(lignes, () => {
      const fin = performance.now() + 0.01;
      while (performance.now() < fin);
    });
    fini = true;
    await autre;
    expect(passages).toBeGreaterThan(5);
  });

  it("une erreur sur une ligne remonte", async () => {
    await expect(
      parcourir(lignes, (l) => {
        if (l.i === 3_000) throw new Error("ligne illisible");
      }),
    ).rejects.toThrow("ligne illisible");
  });
});

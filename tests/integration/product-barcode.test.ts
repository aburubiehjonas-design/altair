import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createProduct, findProductByBarcode, updateProduct } from "@/lib/services/purchasing/products";
import { globalSearch } from "@/lib/services/core/search";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Scan");
  B = await makeTenant("Voisin");
});
afterAll(async () => {
  await pool.end();
});

describe("Code-barres des produits", () => {
  let id: string;
  it("enregistré normalisé, unique par organisation, retrouvé au scan et dans la recherche", async () => {
    const p = await createProduct(A.ctx, {
      name: "Pâte à tartiner",
      unit: "pièce",
      category: "food",
      barcode: "3017620 422003",
    });
    id = p.id;
    expect(p.barcode).toBe("3017620422003");
    await expect(
      createProduct(A.ctx, { name: "Autre pot", unit: "pièce", category: "food", barcode: "03017620422003" }),
    ).rejects.toThrow(/déjà attribué/);
    await expect(
      createProduct(A.ctx, { name: "Pot invalide", unit: "pièce", category: "food", barcode: "3017620422004" }),
    ).rejects.toThrow(/clé de contrôle/);
    // Une autre organisation peut utiliser le même code.
    expect(
      (
        await createProduct(B.ctx, {
          name: "Pâte à tartiner",
          unit: "pièce",
          category: "food",
          barcode: "3017620422003",
        })
      ).barcode,
    ).toBe("3017620422003");
    const f = await findProductByBarcode(A.ctx, "03017620422003");
    expect([f.code, f.item?.id]).toEqual(["3017620422003", id]);
    expect((await findProductByBarcode(A.ctx, "96385074")).item).toBeNull();
    expect((await findProductByBarcode(A.ctx, "123")).error).toMatch(/8, 12, 13 ou 14/);
    const s = await globalSearch(A.ctx, "3017620422003", "2026-11-29");
    expect(s.groups.find((g) => g.key === "produits")?.items.map((i) => i.id)).toEqual([id]);
    // C08-248 : le code écrit sur un papier, avec son nom devant, ou seulement ses derniers chiffres.
    for (const tape of ["EAN 3017620422003", "code-barres : 3 017620 422003", "422003"])
      expect(
        (await globalSearch(A.ctx, tape, "2026-11-29")).groups
          .find((g) => g.key === "produits")
          ?.items.map((i) => i.id),
      ).toEqual([id]);
    const lots = async (tape: string) =>
      (await globalSearch(A.ctx, tape, "2026-11-29")).groups.find((g) => g.key === "lots")?.items[0]?.title;
    expect(await lots("lot n° L-42")).toBe("Chercher le lot « L-42 »");
    expect(await lots("48,50 €")).toBeUndefined();
    // Le raccourci suit toujours les fiches trouvées.
    expect((await globalSearch(A.ctx, "422003", "2026-11-29")).groups.map((g) => g.key).at(-1)).toBe("lots");
  });

  it("modification : absent = inchangé, vide = retiré", async () => {
    const base = { name: "Pâte à tartiner", unit: "pièce" as const, category: "food" };
    expect((await updateProduct(A.ctx, id, base)).barcode).toBe("3017620422003");
    expect((await updateProduct(A.ctx, id, { ...base, barcode: "" })).barcode).toBeNull();
    expect((await findProductByBarcode(A.ctx, "3017620422003")).item).toBeNull();
  });
});

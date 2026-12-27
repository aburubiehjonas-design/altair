/** C03-366 : le minimum de commande d'une liste de fournisseurs n'est plus perdu quand il n'est pas écrit « 150 € ». */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { francoInText, parseFranco, suppliersFromTable } from "@/lib/imports/supplier-file";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { importCatalogue, previewCatalogue } from "@/lib/services/purchasing/supplier-import";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("MinimumImporte");
});
afterAll(async () => {
  await pool.end();
});

const table = [
  ["Fournisseur", "Tel", "CP", "Ville", "Minimum"],
  ["Primeur", "6 12 34 56 78", "75 011", "Paris", "150 euros"],
  ["Cave", "0123456789", "75011.0", "Paris", "24 bouteilles"],
  ["Brasseur", "0123456789", "75012", "Paris", "6 cartons"],
  ["Caviste déjà là", "0123456789", "75012", "Paris", "36 btl"],
  ["Total", "", "", "", ""],
];

describe("minimum de commande importé", () => {
  it("la même somme, écrite avec des mots", () => {
    for (const v of [
      "150 euros",
      "150 EUR",
      "€150",
      "Franco 150€",
      "Franco de port : 150 €",
      "dès 150 €",
      "à partir de 150€ HT",
      "150 € H.T.",
      "150€ min",
    ])
      expect(parseFranco(v), v).toEqual({ minOrderHt: "150.00", text: null });
    for (const v of ["Franco de port", "150€ ou 24 bouteilles", "30 kg"])
      expect(parseFranco(v), v).toEqual({ minOrderHt: null, text: v });
    expect(francoInText("100 L")).toEqual({ quantity: "100", unit: "L" });
    expect(francoInText("6 cartons")).toBeNull();
    expect(francoInText("150€ ou 24 bouteilles")).toBeNull();
  });

  it("téléphone et code postal d'un tableur, sans la ligne « Total »", () => {
    expect(suppliersFromTable(table).map((s) => [s.name, s.phone, s.postalCode])).toEqual([
      ["Primeur", "06 12 34 56 78", "75011"],
      ["Cave", "0123456789", "75011"],
      ["Brasseur", "0123456789", "75012"],
      ["Caviste déjà là", "0123456789", "75012"],
    ]);
  });

  it("en euros, en bouteilles, ou noté sur la fiche", async () => {
    await createSupplier(A.ctx, { name: "Caviste déjà là" });
    const file = { suppliers: suppliersFromTable(table), articles: [] };
    const preview = await previewCatalogue(A.ctx, file);
    expect(preview.suppliers.find((s) => s.name === "Cave")).toMatchObject({
      minOrderHt: null,
      minimumText: "24 bouteilles",
    });
    await importCatalogue(A.ctx, file, { effectiveDate: "2026-12-01", fileName: "liste.xlsx" });
    const T = schema.suppliers;
    const rows = await db
      .select({ name: T.name, ht: T.minOrderHt, q: T.minOrderQuantity, unit: T.minOrderUnit, note: T.orderNote })
      .from(T)
      .where(eq(T.organizationId, A.ctx.organizationId))
      .orderBy(T.name);
    expect(rows.map((r) => [r.name, r.ht && Number(r.ht), r.q && Number(r.q), r.unit, r.note])).toEqual([
      ["Brasseur", null, null, null, "Franco : 6 cartons"],
      ["Cave", null, 24, "bouteille", null],
      ["Caviste déjà là", null, 36, "bouteille", null],
      ["Primeur", 150, null, null, null],
    ]);
  });
});

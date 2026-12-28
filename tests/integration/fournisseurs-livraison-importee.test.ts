/** C03-378 : la livraison écrite dans une liste remplit une nouvelle fiche, et seulement les cases vides d'une fiche existante. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { suppliersFromTable } from "@/lib/imports/supplier-file";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { importCatalogue, previewCatalogue } from "@/lib/services/purchasing/supplier-import";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("LivraisonImportee");
});
afterAll(async () => {
  await pool.end();
});

it("nouvelle fiche remplie, réglages existants gardés", async () => {
  await createSupplier(A.ctx, { name: "Marée", deliveryDays: [2, 5], leadTimeDays: 2 });
  const file = {
    suppliers: suppliersFromTable([
      ["Fournisseur", "Jours de livraison", "Délai", "Heure limite"],
      ["Maraîcher", "Lundi, jeudi", "J+1", "16h30"],
      ["Marée", "Lundi", "J+1", "11h"],
      ["Boucher", "sur appel", "", ""],
    ]),
    articles: [],
  };
  const preview = await previewCatalogue(A.ctx, file);
  expect(preview.suppliers.find((s) => s.name === "Maraîcher")?.planning).toMatchObject({
    deliveryDays: [1, 4],
    leadTimeDays: 1,
  });
  await importCatalogue(A.ctx, file, { effectiveDate: "2026-12-01", fileName: "liste.xlsx" });
  const T = schema.suppliers;
  const rows = await db
    .select({ name: T.name, days: T.deliveryDays, lead: T.leadTimeDays, cutoff: T.orderCutoff, note: T.orderNote })
    .from(T)
    .where(eq(T.organizationId, A.ctx.organizationId))
    .orderBy(T.name);
  expect(rows).toEqual([
    { name: "Boucher", days: [], lead: null, cutoff: null, note: "Livraison : sur appel" },
    { name: "Maraîcher", days: [1, 4], lead: 1, cutoff: "16:30", note: null },
    { name: "Marée", days: [2, 5], lead: 2, cutoff: "11:00", note: null },
  ]);
});

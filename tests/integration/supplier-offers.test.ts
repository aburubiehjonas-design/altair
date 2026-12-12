import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createInvoice, createSupplier } from "@/lib/services/purchases";
import { createProduct } from "@/lib/services/products";
import { archiveOffer, listOffers, offerComparison, offersOverview, saveOffer } from "@/lib/services/supplier-offers";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, s1: string, s2: string, s3: string, farine: string, oeufs: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Offre");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Offre SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Offre Paris" })).id;
  s1 = (await createSupplier(A.ctx, { name: "Minoterie" })).id;
  s2 = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  s3 = (await createSupplier(A.ctx, { name: "Épicerie" })).id;
  farine = (await createProduct(A.ctx, { name: "Farine T55", unit: "kg", category: "food" })).id;
  oeufs = (await createProduct(A.ctx, { name: "Œufs", unit: "pièce", category: "food" })).id;
  await createInvoice(A.ctx, { establishmentId: est, supplierId: s2, invoiceNumber: "F1", invoiceDate: "2026-11-10",
    lines: [{ label: "Farine T55", category: "food", quantity: "10", unit: "kg", unitPriceHt: "1.00", vatRate: "5,5", trackPrice: true }] });
});
afterAll(async () => { await pool.end(); });

describe("Offres fournisseurs et comparatif (FIN-PURCH-006)", () => {
  let sack: string;
  it("compare au kg : sac de 25 kg à 20 € = 0,80 €/kg, meilleure offre ; unité incompatible signalée", async () => {
    sack = (await saveOffer(A.ctx, { itemId: farine, supplierId: s1, supplierRef: "SAC25", label: "Sac 25 kg", priceHt: "20,00", contentQuantity: "25", contentUnit: "kg", priceDate: "2026-11-01" })).id;
    await saveOffer(A.ctx, { itemId: farine, supplierId: s2, priceHt: "0,95", contentQuantity: "1000", contentUnit: "g" });
    await saveOffer(A.ctx, { itemId: farine, supplierId: s3, priceHt: "3", contentQuantity: "1", contentUnit: "L" });
    const c = (await offerComparison(A.ctx, farine))!;
    expect(c.base.label).toBe("par kg");
    expect(c.best!.toFixed(2)).toBe("0.80");
    const by = (n: string) => c.rows.find((r) => r.offer.supplierName === n)!;
    expect([by("Minoterie").best, by("Grossiste").gapPct!.toFixed(1)]).toEqual([true, "18.8"]);
    expect([by("Épicerie").normalized, by("Épicerie").reason]).toEqual([null, "unité incompatible : L ↔ kg"]);
    // Dernier prix payé 1,00 €/kg sur 10 kg : (1,00 − 0,80) × 10 = 2,00 € (estimation, moins de 12 mois d'historique).
    expect(c.lastPaid!.normalized!.toFixed(2)).toBe("1.00");
    expect(c.saving).toMatchObject({ value: "2.00", status: "estimated", reliability: "medium" });
    expect((await offersOverview(A.ctx)).map((x) => x.item.name)).toEqual(["Farine T55"]);
  });

  it("une offre active par produit, fournisseur et référence ; mise à jour et archivage audités", async () => {
    await expect(saveOffer(A.ctx, { itemId: farine, supplierId: s1, supplierRef: "sac25", priceHt: "19", contentQuantity: "25", contentUnit: "kg" })).rejects.toThrow(/déjà une offre active/);
    await saveOffer(A.ctx, { id: sack, itemId: farine, supplierId: s1, supplierRef: "SAC25", priceHt: "18,50", contentQuantity: "25", contentUnit: "kg" });
    expect((await offerComparison(A.ctx, farine))!.best!.toFixed(2)).toBe("0.74");
    await archiveOffer(A.ctx, sack);
    await expect(archiveOffer(A.ctx, sack)).rejects.toThrow(/déjà archivée/);
    expect((await listOffers(A.ctx, { itemId: farine })).map((o) => o.supplierName).sort()).toEqual(["Grossiste", "Épicerie"]);
    expect(await listOffers(A.ctx, { itemId: farine, includeArchived: true })).toHaveLength(3);
    // Archivée : une nouvelle offre avec la même référence est possible.
    await saveOffer(A.ctx, { itemId: farine, supplierId: s1, supplierRef: "SAC25", priceHt: "21", contentQuantity: "25", contentUnit: "kg" });
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.entityId, sack)));
    expect(audit.map((a) => a.action).sort()).toEqual(["supplier_offer.archive", "supplier_offer.create", "supplier_offer.update"]);
  });

  it("à l'unité pour un produit à la pièce ; sans achat : économie « Donnée manquante »", async () => {
    await saveOffer(A.ctx, { itemId: oeufs, supplierId: s1, priceHt: "7,20", contentQuantity: "30", contentUnit: "pièce" });
    await saveOffer(A.ctx, { itemId: oeufs, supplierId: s2, priceHt: "2,70", contentQuantity: "12", contentUnit: "pièce" });
    const c = (await offerComparison(A.ctx, oeufs))!;
    expect([c.base.label, c.best!.toFixed(3)]).toEqual(["par pièce", "0.225"]);
    expect(c.lastPaid).toBeNull();
    expect(c.saving).toMatchObject({ value: null, status: "missing" });
  });

  it("contrôles : saisie, organisation, droits", async () => {
    await expect(saveOffer(A.ctx, { itemId: farine, supplierId: s2, priceHt: "1", contentQuantity: "0", contentUnit: "kg" })).rejects.toThrow(/supérieur à 0/);
    await expect(saveOffer(A.ctx, { itemId: farine, supplierId: s2, priceHt: "1", contentQuantity: "1abc", contentUnit: "kg" })).rejects.toThrow(/Contenu invalide/);
    await expect(saveOffer(A.ctx, { itemId: farine, supplierId: s2, priceHt: "abc", contentQuantity: "1", contentUnit: "kg" })).rejects.toThrow(/Prix HT invalide/);
    const foreign = (await createSupplier(B.ctx, { name: "Pirate" })).id;
    await expect(saveOffer(A.ctx, { itemId: farine, supplierId: foreign, priceHt: "1", contentQuantity: "1", contentUnit: "kg" })).rejects.toThrow(/Fournisseur introuvable/);
    await expect(saveOffer(B.ctx, { itemId: farine, supplierId: foreign, priceHt: "1", contentQuantity: "1", contentUnit: "kg" })).rejects.toThrow(/Produit introuvable/);
    expect(await offerComparison(B.ctx, farine)).toBeNull();
    expect(await listOffers(B.ctx, { itemId: farine })).toEqual([]);
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    expect((await listOffers(viewer, { supplierId: s1 })).length).toBeGreaterThan(0);
    await expect(saveOffer(viewer, { itemId: farine, supplierId: s2, priceHt: "1", contentQuantity: "1", contentUnit: "kg" })).rejects.toThrow(PermissionDeniedError);
  });

  it("fiche produit (v0.357) : conditionnement modifié sur place, gardé quand le champ n'est pas envoyé, vidé quand il est vide", async () => {
    const id = (await saveOffer(A.ctx, { itemId: oeufs, supplierId: s3, supplierRef: "OEU6", priceHt: "1,80", contentQuantity: "6", contentUnit: "pièce", packLabel: "Boîte de 6" })).id;
    const pack = async () => (await listOffers(A.ctx, { itemId: oeufs })).find((o) => o.offer.id === id)!.offer.packLabel;
    expect(await pack()).toBe("Boîte de 6");
    await saveOffer(A.ctx, { id, itemId: oeufs, supplierId: s3, supplierRef: "OEU6", priceHt: "1,90", contentQuantity: "6", contentUnit: "pièce" });
    expect(await pack()).toBe("Boîte de 6");
    await saveOffer(A.ctx, { id, itemId: oeufs, supplierId: s3, supplierRef: "OEU6", priceHt: "1,90", contentQuantity: "6", contentUnit: "pièce", packLabel: "" });
    expect(await pack()).toBeNull();
    await expect(saveOffer(B.ctx, { id, itemId: oeufs, supplierId: s3, priceHt: "1", contentQuantity: "6", contentUnit: "pièce", packLabel: "X" })).rejects.toThrow(/introuvable/);
  });
});

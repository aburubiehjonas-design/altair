import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import {
  createSupplier,
  getSupplier,
  listSuppliers,
  setSupplierArchived,
} from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct, updateProduct } from "@/lib/services/purchasing/products";
import { applyPriceList } from "@/lib/services/purchasing/price-import";
import { saveSupplierLogo } from "@/lib/services/purchasing/supplier-directory";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { setSupplierCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { deleteSuppliers, deletedName, previewSupplierDeletion } from "@/lib/services/purchasing/supplier-deletion";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, metro: string, primeur: string, boucher: string, farine: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Suppr");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Suppr SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Suppr Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Suppr Lyon" })).id;
  metro = (await createSupplier(A.ctx, { name: "Metro" })).id;
  primeur = (await createSupplier(A.ctx, { name: "Primeur" })).id;
  boucher = (await createSupplier(A.ctx, { name: "Boucher" })).id;
  farine = (await createProduct(A.ctx, { name: "Farine", unit: "kg", category: "food" })).id;
  const tomate = (await createProduct(A.ctx, { name: "Tomate", unit: "kg", category: "food" })).id;
  await saveOffer(A.ctx, { itemId: farine, supplierId: metro, priceHt: "1", contentQuantity: "1", contentUnit: "kg" });
  await saveOffer(A.ctx, { itemId: tomate, supplierId: metro, priceHt: "2", contentQuantity: "1", contentUnit: "kg" });
  await saveOffer(A.ctx, {
    itemId: tomate,
    supplierId: primeur,
    priceHt: "1,80",
    contentQuantity: "1",
    contentUnit: "kg",
  });
  await saveOffer(A.ctx, {
    itemId: farine,
    supplierId: boucher,
    priceHt: "1,10",
    contentQuantity: "1",
    contentUnit: "kg",
  });
  await setSupplierCustomerRefs(A.ctx, metro, [
    { establishmentId: est, customerRef: "M-1" },
    { establishmentId: est2, customerRef: "M-2" },
  ]);
  await setSupplierCustomerRefs(A.ctx, primeur, [{ establishmentId: est, customerRef: "P-1" }]);
  // Metro a une facture passée : pièce comptable gardée.
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: metro,
    invoiceNumber: "F1",
    invoiceDate: "2026-11-10",
    lines: [
      {
        label: "Farine",
        category: "food",
        quantity: "10",
        unit: "kg",
        unitPriceHt: "1.00",
        vatRate: "5,5",
        trackPrice: false,
      },
    ],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Supprimer des fournisseurs avec leurs données (v0.354)", () => {
  it("l'aperçu compte les prix, numéros client et l'historique gardé, sans rien changer", async () => {
    const p = await previewSupplierDeletion(A.ctx, [metro, primeur]);
    expect(p.totals).toMatchObject({ suppliers: 2, prices: 3, customerRefs: 3 });
    const m = p.lines.find((l) => l.id === metro)!;
    expect([m.mode, m.history > 0]).toEqual(["keep-name", true]);
    expect(p.lines.find((l) => l.id === primeur)!.mode).toBe("delete");
    expect(await listSuppliers(A.ctx)).toHaveLength(3);
  });

  it("isolation : une autre société, un responsable d'un seul établissement ou un salarié ne peuvent pas supprimer", async () => {
    await expect(previewSupplierDeletion(B.ctx, [metro])).rejects.toThrow(/n'existe plus/);
    await expect(deleteSuppliers(B.ctx, [metro], { confirm: true })).rejects.toThrow(/n'existe plus/);
    const one: AccessContext = { ...A.ctx, establishmentIds: [est] };
    await expect(deleteSuppliers(one, [primeur], { confirm: true })).rejects.toThrow(/tous les établissements/);
    const staff: AccessContext = { ...A.ctx, role: "staff" };
    await expect(deleteSuppliers(staff, [primeur], { confirm: true })).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(deleteSuppliers(A.ctx, [primeur], { confirm: false })).rejects.toThrow(/Confirmez/);
    await expect(deleteSuppliers(A.ctx, [primeur], { confirm: true, expectedPrices: 9 })).rejects.toThrow(
      /changé entre-temps/,
    );
    expect(await listSuppliers(A.ctx)).toHaveLength(3);
  });

  it("supprime en une fois : prix et numéros effacés, l'historique garde le nom, journal d'audit", async () => {
    const r = await deleteSuppliers(A.ctx, [metro, primeur], { confirm: true, expectedPrices: 3 });
    expect([r.deleted, r.keptAsName]).toEqual([1, 1]);
    expect((await listSuppliers(A.ctx)).map((x) => x.name)).toEqual(["Boucher"]);
    expect((await listSuppliers(A.ctx, { includeArchived: true })).map((x) => x.name)).toEqual(["Boucher"]);
    // Primeur sans historique : effacé entièrement.
    expect(await getSupplier(A.ctx, primeur)).toBeNull();
    // Metro : seul son nom reste pour sa facture passée.
    const m = (await getSupplier(A.ctx, metro))!;
    expect(m.name).toMatch(/^Metro \(supprimé le \d{2}\/\d{2}\/\d{4}\)$/);
    expect([!!m.deletedAt, !!m.archivedAt, m.email, m.deliveryDays]).toEqual([true, true, null, []]);
    expect(
      await db.select().from(schema.purchaseInvoices).where(eq(schema.purchaseInvoices.supplierId, metro)),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.supplierOffers)
        .where(inArray(schema.supplierOffers.supplierId, [metro, primeur])),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.supplierCustomerRefs)
        .where(inArray(schema.supplierCustomerRefs.supplierId, [metro, primeur])),
    ).toHaveLength(0);
    // Le produit reste, avec le prix de l'autre fournisseur.
    expect(await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.itemId, farine))).toHaveLength(
      1,
    );
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "supplier.delete")),
      );
    expect(audit.map((a) => a.entityId).sort()).toEqual([metro, primeur].sort());
    // Les filtres d'historique le retrouvent ; on ne peut ni le restaurer ni le supprimer deux fois.
    expect((await listSuppliers(A.ctx, { includeArchived: true, includeDeleted: true })).map((x) => x.id)).toContain(
      metro,
    );
    await expect(setSupplierArchived(A.ctx, metro, false)).rejects.toThrow(/supprimé/);
    await expect(deleteSuppliers(A.ctx, [metro], { confirm: true })).rejects.toThrow(/n'existe plus/);
    // Le nom est libre : un nouveau « Metro » peut être créé.
    expect((await createSupplier(A.ctx, { name: "Metro" })).name).toBe("Metro");
  });

  it("un écran resté ouvert ne remet rien chez un fournisseur supprimé : prix, mercuriale, numéro client, logo, produit (C03-194)", async () => {
    const introuvable = { code: "introuvable" };
    await expect(
      saveOffer(A.ctx, {
        itemId: farine,
        supplierId: metro,
        priceHt: "0,90",
        contentQuantity: "1",
        contentUnit: "kg",
      }),
    ).rejects.toMatchObject(introuvable);
    await expect(
      applyPriceList(A.ctx, metro, {
        fileName: "mercuriale.csv",
        basis: "unit",
        effectiveDate: "2026-12-01",
        lines: [{ itemId: farine, priceHt: "0.90" }],
      }),
    ).rejects.toMatchObject(introuvable);
    await expect(
      setSupplierCustomerRefs(A.ctx, metro, [{ establishmentId: est, customerRef: "M-9" }]),
    ).rejects.toMatchObject(introuvable);
    await expect(saveSupplierLogo(A.ctx, metro, null)).rejects.toMatchObject(introuvable);
    await expect(
      updateProduct(A.ctx, farine, { name: "Farine", unit: "kg", category: "food", defaultSupplierId: metro }),
    ).rejects.toMatchObject(introuvable);
    expect(
      await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.supplierId, metro)),
    ).toHaveLength(0);
    expect(
      await db.select().from(schema.supplierCustomerRefs).where(eq(schema.supplierCustomerRefs.supplierId, metro)),
    ).toHaveLength(0);
  });

  it("nom gardé unique même si deux fournisseurs du même nom sont supprimés le même jour", () => {
    const at = new Date("2026-12-12T15:00:00Z");
    expect(deletedName("Metro", at, () => false)).toBe("Metro (supprimé le 12/12/2026)");
    expect(deletedName("Metro", at, (n) => n === "Metro (supprimé le 12/12/2026)")).toBe(
      "Metro (supprimé le 12/12/2026, 2)",
    );
  });
});

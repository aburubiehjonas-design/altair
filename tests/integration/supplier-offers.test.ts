import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { archiveOffer, saveOffer, setOfferHidden } from "@/lib/services/purchasing/supplier-offers";
import { listOffers } from "@/lib/services/purchasing/supplier-offers-lecture";
import {
  offerComparison,
  offersOverview,
  supplierComparison,
} from "@/lib/services/purchasing/supplier-offers-comparaison";
import { setSupplierArchived } from "@/lib/services/purchasing/purchases-fournisseurs";
import { addDays } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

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
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: s2,
    invoiceNumber: "F1",
    invoiceDate: "2026-11-10",
    lines: [
      {
        label: "Farine T55",
        category: "food",
        quantity: "10",
        unit: "kg",
        unitPriceHt: "1.00",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Offres fournisseurs et comparatif (FIN-PURCH-006)", () => {
  it("chaque unité d'achat proposée à l'écran est acceptée pour un prix, sachet compris (C12-020)", async () => {
    for (const unit of PURCHASE_UNITS) {
      const itemId = (await createProduct(B.ctx, { name: `Article au ${unit}`, unit, category: "food" })).id;
      const supplierId = (await createSupplier(B.ctx, { name: `Maison ${unit}` })).id;
      const offer = await saveOffer(B.ctx, {
        itemId,
        supplierId,
        priceHt: "3,20",
        contentQuantity: "1",
        contentUnit: unit,
        priceDate: "2026-11-01",
      });
      expect(offer.contentUnit, unit).toBe(unit);
    }
  });

  let sack: string;
  it("compare au kg : sac de 25 kg à 20 € = 0,80 €/kg, meilleure offre ; unité incompatible signalée", async () => {
    sack = (
      await saveOffer(A.ctx, {
        itemId: farine,
        supplierId: s1,
        supplierRef: "SAC25",
        label: "Sac 25 kg",
        priceHt: "20,00",
        contentQuantity: "25",
        contentUnit: "kg",
        priceDate: "2026-11-01",
      })
    ).id;
    await saveOffer(A.ctx, {
      itemId: farine,
      supplierId: s2,
      priceHt: "0,95",
      contentQuantity: "1000",
      contentUnit: "g",
    });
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
    await expect(
      saveOffer(A.ctx, {
        itemId: farine,
        supplierId: s1,
        supplierRef: "sac25",
        priceHt: "19",
        contentQuantity: "25",
        contentUnit: "kg",
      }),
    ).rejects.toThrow(/déjà une offre active/);
    await saveOffer(A.ctx, {
      id: sack,
      itemId: farine,
      supplierId: s1,
      supplierRef: "SAC25",
      priceHt: "18,50",
      contentQuantity: "25",
      contentUnit: "kg",
    });
    expect((await offerComparison(A.ctx, farine))!.best!.toFixed(2)).toBe("0.74");
    await archiveOffer(A.ctx, sack);
    await expect(archiveOffer(A.ctx, sack)).rejects.toThrow(/déjà archivée/);
    expect((await listOffers(A.ctx, { itemId: farine })).map((o) => o.supplierName).sort()).toEqual([
      "Grossiste",
      "Épicerie",
    ]);
    expect(await listOffers(A.ctx, { itemId: farine, includeArchived: true })).toHaveLength(3);
    // Archivée : une nouvelle offre avec la même référence est possible.
    await saveOffer(A.ctx, {
      itemId: farine,
      supplierId: s1,
      supplierRef: "SAC25",
      priceHt: "21",
      contentQuantity: "25",
      contentUnit: "kg",
    });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.entityId, sack)));
    expect(audit.map((a) => a.action).sort()).toEqual([
      "supplier_offer.archive",
      "supplier_offer.create",
      "supplier_offer.update",
    ]);
  });

  it("à l'unité pour un produit à la pièce ; sans achat : économie « Donnée manquante »", async () => {
    await saveOffer(A.ctx, {
      itemId: oeufs,
      supplierId: s1,
      priceHt: "7,20",
      contentQuantity: "30",
      contentUnit: "pièce",
    });
    await saveOffer(A.ctx, {
      itemId: oeufs,
      supplierId: s2,
      priceHt: "2,70",
      contentQuantity: "12",
      contentUnit: "pièce",
    });
    const c = (await offerComparison(A.ctx, oeufs))!;
    expect([c.base.label, c.best!.toFixed(3)]).toEqual(["par pièce", "0.225"]);
    expect(c.lastPaid).toBeNull();
    expect(c.saving).toMatchObject({ value: null, status: "missing" });
  });

  it("contrôles : saisie, organisation, droits", async () => {
    await expect(
      saveOffer(A.ctx, { itemId: farine, supplierId: s2, priceHt: "1", contentQuantity: "0", contentUnit: "kg" }),
    ).rejects.toThrow(/supérieur à 0/);
    await expect(
      saveOffer(A.ctx, { itemId: farine, supplierId: s2, priceHt: "1", contentQuantity: "1abc", contentUnit: "kg" }),
    ).rejects.toThrow(/Contenu invalide/);
    await expect(
      saveOffer(A.ctx, { itemId: farine, supplierId: s2, priceHt: "abc", contentQuantity: "1", contentUnit: "kg" }),
    ).rejects.toThrow(/Prix HT invalide/);
    const foreign = (await createSupplier(B.ctx, { name: "Pirate" })).id;
    await expect(
      saveOffer(A.ctx, { itemId: farine, supplierId: foreign, priceHt: "1", contentQuantity: "1", contentUnit: "kg" }),
    ).rejects.toThrow(/Fournisseur introuvable/);
    await expect(
      saveOffer(B.ctx, { itemId: farine, supplierId: foreign, priceHt: "1", contentQuantity: "1", contentUnit: "kg" }),
    ).rejects.toThrow(/Produit introuvable/);
    expect(await offerComparison(B.ctx, farine)).toBeNull();
    expect(await listOffers(B.ctx, { itemId: farine })).toEqual([]);
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    expect((await listOffers(viewer, { supplierId: s1 })).length).toBeGreaterThan(0);
    await expect(
      saveOffer(viewer, { itemId: farine, supplierId: s2, priceHt: "1", contentQuantity: "1", contentUnit: "kg" }),
    ).rejects.toThrow(PermissionDeniedError);
  });

  it("fiche produit (v0.357) : conditionnement modifié sur place, gardé quand le champ n'est pas envoyé, vidé quand il est vide", async () => {
    const id = (
      await saveOffer(A.ctx, {
        itemId: oeufs,
        supplierId: s3,
        supplierRef: "OEU6",
        priceHt: "1,80",
        contentQuantity: "6",
        contentUnit: "pièce",
        packLabel: "Boîte de 6",
      })
    ).id;
    const pack = async () =>
      (await listOffers(A.ctx, { itemId: oeufs })).find((o) => o.offer.id === id)!.offer.packLabel;
    expect(await pack()).toBe("Boîte de 6");
    await saveOffer(A.ctx, {
      id,
      itemId: oeufs,
      supplierId: s3,
      supplierRef: "OEU6",
      priceHt: "1,90",
      contentQuantity: "6",
      contentUnit: "pièce",
    });
    expect(await pack()).toBe("Boîte de 6");
    await saveOffer(A.ctx, {
      id,
      itemId: oeufs,
      supplierId: s3,
      supplierRef: "OEU6",
      priceHt: "1,90",
      contentQuantity: "6",
      contentUnit: "pièce",
      packLabel: "",
    });
    expect(await pack()).toBeNull();
    await expect(
      saveOffer(B.ctx, {
        id,
        itemId: oeufs,
        supplierId: s3,
        priceHt: "1",
        contentQuantity: "6",
        contentUnit: "pièce",
        packLabel: "X",
      }),
    ).rejects.toThrow(/introuvable/);
  });
});

describe("Première offre du fournisseur habituel (C03-335)", () => {
  const fiche = async (id: string) =>
    (await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, id)))[0]!.catalogPriceHt;
  const offre = (itemId: string, supplierId: string, priceHt: string, supplierRef?: string) =>
    saveOffer(A.ctx, { itemId, supplierId, supplierRef, priceHt, contentQuantity: "5", contentUnit: "kg" });

  it("donne son prix à la fiche ; ni un autre fournisseur, ni une seconde référence ne le changent", async () => {
    const id = (
      await createProduct(A.ctx, { name: "Semoule fine", unit: "kg", category: "food", defaultSupplierId: s1 })
    ).id;
    await offre(id, s2, "20");
    expect(await fiche(id)).toBeNull();
    await offre(id, s1, "10", "S-1");
    expect(await fiche(id)).toBe("2.000000");
    await offre(id, s1, "15", "S-2");
    expect(await fiche(id)).toBe("2.000000");
    const changes = await db
      .select({ p: schema.catalogPriceChanges.newPriceHt })
      .from(schema.catalogPriceChanges)
      .where(eq(schema.catalogPriceChanges.itemId, id));
    expect(changes).toEqual([{ p: "2.000000" }]);
  });
});

describe("Comparatif fournisseurs (v0.366) : offres commandables, contenance, établissement, vue par fournisseur", () => {
  it("exclut offres masquées, fournisseurs archivés et produits d'un seul fournisseur ; prix payés par établissement", async () => {
    const C = await makeTenant("Comparatif");
    const co = await createCompany(C.ctx, { legalName: "Comparatif SAS" });
    const e1 = (await createEstablishment(C.ctx, { companyId: co.id, name: "Bastille" })).id;
    const e2 = (await createEstablishment(C.ctx, { companyId: co.id, name: "Nation" })).id;
    const X = (
      await createSupplier(C.ctx, {
        name: "Grossiste X",
        minOrderHt: "150",
        orderCutoff: "14:00",
        deliveryDays: [2, 4],
      })
    ).id;
    const Y = (await createSupplier(C.ctx, { name: "Épicerie Y" })).id;
    const Z = (await createSupplier(C.ctx, { name: "Ancien Z" })).id;
    const W = (await createSupplier(C.ctx, { name: "Huilerie W" })).id;
    const huile = (await createProduct(C.ctx, { name: "Huile tournesol", unit: "L", category: "food" })).id;
    const vin = (
      await createProduct(C.ctx, {
        name: "Vin rouge",
        unit: "bouteille",
        category: "beverage",
        netQuantity: "75",
        netUnit: "cl",
      })
    ).id;
    const beurre = (await createProduct(C.ctx, { name: "Beurre", unit: "kg", category: "food" })).id;
    await saveOffer(C.ctx, { itemId: huile, supplierId: X, priceHt: "22", contentQuantity: "10", contentUnit: "L" });
    await saveOffer(C.ctx, { itemId: huile, supplierId: W, priceHt: "20", contentQuantity: "10", contentUnit: "L" });
    const hidden = (
      await saveOffer(C.ctx, { itemId: huile, supplierId: Y, priceHt: "19", contentQuantity: "10", contentUnit: "L" })
    ).id;
    await setOfferHidden(C.ctx, hidden, true);
    await saveOffer(C.ctx, { itemId: huile, supplierId: Z, priceHt: "15", contentQuantity: "10", contentUnit: "L" });
    await setSupplierArchived(C.ctx, Z, true);
    // Vin : 6 bouteilles de 75 cl à 27 € (6 €/L) contre un carton de 4,5 L à 28,80 € (6,40 €/L).
    await saveOffer(C.ctx, {
      itemId: vin,
      supplierId: X,
      priceHt: "27",
      contentQuantity: "6",
      contentUnit: "bouteille",
    });
    await saveOffer(C.ctx, { itemId: vin, supplierId: Y, priceHt: "28,80", contentQuantity: "4.5", contentUnit: "L" });
    // Beurre : deux références du même fournisseur, rien à comparer.
    await saveOffer(C.ctx, {
      itemId: beurre,
      supplierId: X,
      supplierRef: "B1",
      priceHt: "8",
      contentQuantity: "1",
      contentUnit: "kg",
    });
    await saveOffer(C.ctx, {
      itemId: beurre,
      supplierId: X,
      supplierRef: "B2",
      priceHt: "9",
      contentQuantity: "1",
      contentUnit: "kg",
    });
    const t = todayParis();
    await createInvoice(C.ctx, {
      establishmentId: e1,
      supplierId: X,
      invoiceNumber: "C1",
      invoiceDate: addDays(t, -20),
      lines: [
        {
          label: "Huile tournesol",
          category: "food",
          quantity: "10",
          unit: "L",
          unitPriceHt: "2.50",
          vatRate: "5,5",
          trackPrice: true,
        },
      ],
    });
    await createInvoice(C.ctx, {
      establishmentId: e2,
      supplierId: X,
      invoiceNumber: "C2",
      invoiceDate: addDays(t, -10),
      lines: [
        {
          label: "Huile tournesol",
          category: "food",
          quantity: "20",
          unit: "L",
          unitPriceHt: "2.10",
          vatRate: "5,5",
          trackPrice: true,
        },
      ],
    });

    // Fiche produit : la meilleure offre est W (2,00 €/L), jamais l'offre masquée ni le fournisseur archivé.
    const h = (await offerComparison(C.ctx, huile))!;
    expect(h.best!.toFixed(2)).toBe("2.00");
    expect(
      h.rows
        .filter((r) => r.offer.excluded)
        .map((r) => r.offer.excluded)
        .sort(),
    ).toEqual(["fournisseur archivé", "masquée"]);
    expect((await offersOverview(C.ctx)).map((x) => x.item.name)).toEqual(["Huile tournesol", "Vin rouge"]);

    const a = await supplierComparison(C.ctx, [e1]);
    const p = (n: string) => a.products.find((x) => x.item.name === n)!;
    expect(p("Huile tournesol").best!.supplierName).toBe("Huilerie W");
    expect([p("Huile tournesol").second!.supplierName, p("Huile tournesol").second!.gapPct!.toString()]).toEqual([
      "Grossiste X",
      "10",
    ]);
    // Bastille a payé 2,50 €/L sur 10 L : (2,50 − 2,00) × 10 = 5,00 €.
    expect([
      p("Huile tournesol").lastPaid!.normalized!.toFixed(2),
      p("Huile tournesol").paidGapPct!.toString(),
      p("Huile tournesol").saving.value,
    ]).toEqual(["2.50", "25", "5.00"]);
    expect([
      p("Vin rouge").base.label,
      p("Vin rouge").best!.supplierName,
      p("Vin rouge").best!.normalized.toString(),
      p("Vin rouge").second!.normalized.toString(),
    ]).toEqual(["par L", "Grossiste X", "6", "6.4"]);
    const x = a.suppliers.find((r) => r.supplier.name === "Grossiste X")!;
    expect([
      x.references,
      x.compared,
      x.cheapest,
      x.avgGapPct!.toString(),
      x.saving.toFixed(),
      x.supplier.minOrderHt,
      x.supplier.orderCutoff,
      x.supplier.deliveryDays,
    ]).toEqual([4, 2, 1, "5", "5.00", "150.0000", "14:00", [2, 4]]);
    expect(a.suppliers.map((r) => r.supplier.name)).not.toContain("Ancien Z");
    expect([
      a.kpis.comparable,
      a.kpis.withPaid,
      a.kpis.atBest,
      a.kpis.totalSaving.value,
      a.kpis.totalSaving.status,
      a.kpis.stale,
    ]).toEqual([2, 1, 0, "5.00", "estimated", 0]);

    // Nation : son propre prix payé (2,10 €/L sur 20 L) → 2,00 € ; rien de Bastille.
    const b = await supplierComparison(C.ctx, [e2]);
    expect([
      b.products.find((x) => x.item.name === "Huile tournesol")!.lastPaid!.normalized!.toFixed(2),
      b.kpis.totalSaving.value,
    ]).toEqual(["2.10", "2.00"]);
    // Autre organisation : rien.
    expect((await supplierComparison(B.ctx, [])).products).toEqual([]);
  });
});

describe("Offre restée ouverte pendant une mercuriale (appli Commande, tour 64)", () => {
  const CASES = ["priceHt", "priceMode", "packCount", "contentQuantity", "contentUnit", "priceDate", "supplierRef"];
  const page = {
    priceHt: "2",
    contentQuantity: "1",
    contentUnit: "kg" as const,
    priceDate: "2026-10-01",
    supplierRef: "",
  };
  const mercuriale = { priceHt: "2.350000", priceDate: "2026-11-20", supplierRef: "NEUF", source: "import" as const };
  const ouvrir = async (name: string) => {
    const itemId = (await createProduct(A.ctx, { name, unit: "kg", category: "food" })).id;
    const base = { ...page, itemId, supplierId: s1, priceMode: "unite" as const, packCount: "" };
    const id = (await saveOffer(A.ctx, base)).id;
    await db.update(schema.supplierOffers).set(mercuriale).where(eq(schema.supplierOffers.id, id));
    return { ...base, id };
  };

  it("libellé corrigé : le nouveau prix, sa date, son origine et la référence restent", async () => {
    const o = await ouvrir("Sucre roux");
    expect(await saveOffer(A.ctx, { ...o, label: "Sucre" }, undefined, new Set(CASES))).toMatchObject({
      ...mercuriale,
      label: "Sucre",
    });
  });

  it("colis précisé : il est enregistré avec le nouveau prix", async () => {
    const o = await ouvrir("Sucre glace");
    const lus = new Set(CASES.filter((k) => k !== "packCount"));
    const row = await saveOffer(A.ctx, { ...o, packCount: "6" }, undefined, lus);
    expect(row).toMatchObject({ ...mercuriale, orderPackSize: "6.0000" });
  });

  it("prix tapé : il remplace et devient une saisie", async () => {
    const o = await ouvrir("Sucre blanc");
    const lus = new Set(CASES.filter((k) => k !== "priceHt"));
    const row = await saveOffer(A.ctx, { ...o, priceHt: "2,10" }, undefined, lus);
    expect(row).toMatchObject({ priceHt: "2.100000", source: "manual", supplierRef: "NEUF" });
  });
});

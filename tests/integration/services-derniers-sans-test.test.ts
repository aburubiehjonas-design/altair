/**
 * Les 4 derniers services sans test direct (audit du code, lot 4, v0.524) : mouvements de transferts de stock,
 * déclencheurs calculés des automatisations, fin d'accès Google et fiches de la base fournisseurs de la plateforme.
 * Jusqu'ici ils n'étaient vérifiés qu'à travers leurs appelants.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { createProduct } from "@/lib/services/purchasing/products";
import { createTransfer } from "@/lib/services/purchasing/stock-transfers";
import {
  lastTransferPricesUnchecked,
  transferMovementsUnchecked,
} from "@/lib/services/purchasing/stock-transfer-moves";
import { computedSituations } from "@/lib/services/steering/automation-triggers";
import { GOOGLE_LISTING_PROVIDER, releaseGoogleReviewData } from "@/lib/services/marketing/google-review-cleanup";
import {
  catalogSupplierSchema,
  mergeSupplier,
  sameField,
  supplierValuesOf,
  type SupplierValues,
} from "@/lib/services/platform/catalogue-commun";
import type { SupplierCandidate } from "@/lib/imports/supplier-file";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let paris: string, lyon: string, beurre: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Derniers");
  B = await makeTenant("Voisins");
  const co = await createCompany(A.ctx, { legalName: "Derniers SAS" });
  paris = (await createEstablishment(A.ctx, { companyId: co.id, name: "Derniers Paris" })).id;
  lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Derniers Lyon" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Crèmerie" })).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food" })).id;
  await createInvoice(A.ctx, {
    establishmentId: paris,
    supplierId: sup,
    invoiceNumber: "D1",
    invoiceDate: "2026-10-01",
    lines: [
      {
        label: "Beurre doux",
        category: "food",
        quantity: "10",
        unit: "kg",
        unitPriceHt: "2.00",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
  const inv = (await createInventory(A.ctx, { establishmentId: paris, countDate: "2026-10-02" })).id;
  await saveInventoryCounts(A.ctx, inv, [{ itemId: beurre, quantity: "10" }]);
  await validateInventory(A.ctx, inv);
  await createTransfer(A.ctx, {
    transferDate: "2026-10-05",
    fromEstablishmentId: paris,
    toEstablishmentId: lyon,
    lines: [{ itemId: beurre, quantity: "4", unit: "kg" }],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("mouvements des transferts de stock (stock-transfer-moves)", () => {
  it("compte l'entrée à l'arrivée et la sortie au départ, avec la couche d'entrée au coût du transfert", async () => {
    const atLyon = await transferMovementsUnchecked(A.ctx, lyon, null, "2026-10-31");
    expect(atLyon.transferIn.get(beurre)?.toString()).toBe("4");
    expect(atLyon.transferOut.has(beurre)).toBe(false);
    expect(atLyon.lots.get(beurre)).toEqual([
      { date: "2026-10-05", quantity: expect.anything(), unitPrice: expect.anything() },
    ]);
    expect(String(atLyon.lots.get(beurre)![0]!.unitPrice)).toMatch(/^2(\.0+)?$/);
    expect(atLyon.lastIn.get(beurre)).toBe("2026-10-05");

    const atParis = await transferMovementsUnchecked(A.ctx, paris, null, "2026-10-31");
    expect(atParis.transferOut.get(beurre)?.toString()).toBe("4");
    expect(atParis.transferIn.has(beurre)).toBe(false);
  });

  it("ignore ce qui précède la date de départ mais garde la dernière date connue", async () => {
    const after = await transferMovementsUnchecked(A.ctx, lyon, "2026-10-05", "2026-10-31");
    expect(after.transferIn.size).toBe(0);
    expect(after.last.get(beurre)).toBe("2026-10-05");
    const before = await transferMovementsUnchecked(A.ctx, lyon, null, "2026-10-04");
    expect(before.last.size).toBe(0);
    expect((await transferMovementsUnchecked(A.ctx, lyon, null, "2026-10-31", [])).transferIn.size).toBe(0);
  });

  it("le dernier prix de transfert vient de l'arrivée, et rien ne fuit vers une autre organisation", async () => {
    const prices = await lastTransferPricesUnchecked(A.ctx, [lyon], "2026-10-31", undefined);
    expect(prices.get(beurre)).toMatchObject({ date: "2026-10-05", supplier: "Transfert depuis Derniers Paris" });
    const other = await transferMovementsUnchecked(B.ctx, lyon, null, "2026-10-31");
    expect(other.transferIn.size + other.transferOut.size).toBe(0);
  });
});

describe("déclencheurs calculés des automatisations (automation-triggers)", () => {
  const now = new Date("2026-10-31T10:00:00Z");
  it("sans établissement, sans seuil ou pour un déclencheur inconnu : aucune situation", async () => {
    expect(await computedSituations(A.ctx, { trigger: "masse_salariale", params: {} }, [], "2026-10-31", now)).toEqual({
      items: [],
      notes: [],
    });
    expect(
      await computedSituations(A.ctx, { trigger: "masse_salariale", params: {} }, [paris], "2026-10-31", now),
    ).toEqual({ items: [], notes: [] });
    expect(await computedSituations(A.ctx, { trigger: "inconnu", params: {} }, [paris], "2026-10-31", now)).toEqual({
      items: [],
      notes: [],
    });
  });

  it("l'écart de stock se calcule sur les établissements demandés seulement", async () => {
    const r = await computedSituations(
      A.ctx,
      { trigger: "ecart_stock", params: { minAmountEur: "1" } },
      [lyon],
      "2026-10-31",
      now,
    );
    expect(Array.isArray(r.items)).toBe(true);
    expect(JSON.stringify(r.items)).not.toContain(paris);
  });
});

describe("fin de l'accès Google (google-review-cleanup)", () => {
  it("désactive les fiches Google suivies de l'organisation, sans toucher à une autre", async () => {
    const C = schema.integrationConnections;
    await db.insert(C).values([
      {
        organizationId: A.ctx.organizationId,
        establishmentId: paris,
        provider: GOOGLE_LISTING_PROVIDER,
        status: "connected",
        publicConfig: { locationName: "locations/1" },
      },
      {
        organizationId: B.ctx.organizationId,
        establishmentId: null,
        provider: "autre",
        status: "connected",
      },
    ]);
    const out = await db.transaction((tx) =>
      releaseGoogleReviewData(tx, A.ctx.organizationId, new Date("2026-10-31T10:00:00Z")),
    );
    expect(out).toBeTruthy();
    const [mine] = await db
      .select()
      .from(C)
      .where(and(eq(C.organizationId, A.ctx.organizationId), eq(C.provider, GOOGLE_LISTING_PROVIDER)));
    expect(mine?.status).toBe("disabled");
    expect(mine?.publicConfig).toEqual({});
    const [theirs] = await db.select().from(C).where(eq(C.organizationId, B.ctx.organizationId));
    expect(theirs?.status).toBe("connected");
  });
});

describe("fiches de la base fournisseurs de la plateforme (platform-catalog-suppliers)", () => {
  const candidate = (over: Partial<SupplierCandidate> = {}): SupplierCandidate => ({
    key: "F1",
    name: "Primeur du Marché",
    family: "Fruits & Légumes",
    defaultCategory: "food",
    orderEmails: ["commandes@exemple.test", "b@exemple.test"],
    email: "contact@exemple.test",
    contactName: "Jamais partagé",
    phone: "01 02 03 04 05",
    siret: null,
    addressLine: null,
    postalCode: "75001",
    city: "Paris",
    minOrderHt: "150",
    deliveryFeeHt: "15",
    feeWaivedAtMinimum: true,
    customerRef: "C-42",
    ...over,
  });

  it("compare les montants, les jours et les paliers sans tenir compte de l'écriture", () => {
    expect(sameField("minOrderHt", "150", 150)).toBe(true);
    expect(sameField("deliveryDays", [5, 1], [1, 5])).toBe(true);
    expect(sameField("deliveryFeeTiers", [{ from: "0", fee: "15" }], [{ from: "0.00", fee: "15.0" }])).toBe(true);
    expect(sameField("name", "A", "B")).toBe(false);
    expect(sameField("city", undefined, null)).toBe(true);
  });

  it("une fiche lue dans un fichier ne partage jamais le contact ni le numéro client", () => {
    const v = supplierValuesOf(candidate());
    expect(v).toMatchObject({
      name: "Primeur du Marché",
      orderEmail: "commandes@exemple.test, b@exemple.test",
      minOrderHt: "150.00",
      deliveryFeeMode: "tiers",
      deliveryFeeTiers: [
        { from: "0", fee: "15" },
        { from: "150", fee: "0" },
      ],
    });
    expect(JSON.stringify(v)).not.toContain("Jamais partagé");
    expect(JSON.stringify(v)).not.toContain("C-42");
    expect(supplierValuesOf(candidate({ deliveryFeeHt: null })).deliveryFeeMode).toBe("none");
    expect(supplierValuesOf(candidate({ feeWaivedAtMinimum: false }))).toMatchObject({
      deliveryFeeMode: "fixed",
      deliveryFeeFixed: "15",
    });
    expect(catalogSupplierSchema.safeParse(v).success).toBe(true);
  });

  it("à l'import, le fichier complète la fiche sans effacer ce qu'il ne donne pas", () => {
    const cur = catalogSupplierSchema.parse(supplierValuesOf(candidate())) as unknown as SupplierValues;
    const next = catalogSupplierSchema.parse(
      supplierValuesOf(candidate({ city: null, phone: "09 99 99 99 99", deliveryFeeHt: null })),
    ) as unknown as SupplierValues;
    const merged = mergeSupplier(cur, next, false);
    expect(merged.city).toBe("Paris");
    expect(merged.phone).toBe(next.phone);
    expect(merged.deliveryFeeMode).toBe("tiers");
    expect(merged.deliveryFeeFixed).toBeNull();
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelInvoice, createInvoice, getInvoice, listInvoices } from "@/lib/services/purchasing/purchases";
import {
  createSupplier,
  getSupplier,
  listSuppliers,
  setSupplierArchived,
  setSupplierDeliveryDay,
  setSupplierPlanningTerms,
  updateSupplier,
} from "@/lib/services/purchasing/purchases-fournisseurs";
import { listTrackedItems, priceHistory, purchasesSummary } from "@/lib/services/purchasing/purchases-analyse";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estA2: string, estB: string, supA: string, supB: string;
const nov = { from: "2026-11-01", to: "2026-11-30" };
const line = (label: string, price: string, extra: Record<string, unknown> = {}) => ({
  label,
  category: "food" as const,
  quantity: "10",
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
  ...extra,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Achat");
  B = await makeTenant("Autre");
  const coA = await createCompany(A.ctx, { legalName: "Achat SAS" });
  estA = (await createEstablishment(A.ctx, { companyId: coA.id, name: "Achat Paris" })).id;
  estA2 = (await createEstablishment(A.ctx, { companyId: coA.id, name: "Achat Lyon" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Autre Nice" })).id;
  supA = (await createSupplier(A.ctx, { name: "Primeur Dupont", paymentTermsDays: "30", siret: "123 456 789 00012" }))
    .id;
  supB = (await createSupplier(B.ctx, { name: "Primeur Dupont" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Fournisseurs", () => {
  it("valide, refuse le doublon de nom (casse ignorée), isole les organisations", async () => {
    await expect(createSupplier(A.ctx, { name: "primeur dupont" })).rejects.toThrow(/déjà ce nom/);
    await expect(createSupplier(A.ctx, { name: "X", siret: "123" })).rejects.toThrow();
    expect((await getSupplier(A.ctx, supA))?.siret).toBe("12345678900012");
    expect(await getSupplier(A.ctx, supB)).toBeNull();
    expect((await listSuppliers(A.ctx)).map((s) => s.id)).toEqual([supA]);
    await updateSupplier(A.ctx, supA, { name: "Primeur Dupont", paymentTermsDays: "45" });
    expect((await getSupplier(A.ctx, supA))?.paymentTermsDays).toBe(45);
    await expect(updateSupplier(A.ctx, supB, { name: "Pirate" })).rejects.toThrow(/introuvable/);
    await updateSupplier(A.ctx, supA, { name: "Primeur Dupont", paymentTermsDays: "30" });
  });

  it("archive et réactive avec trace", async () => {
    const id = (await createSupplier(A.ctx, { name: "Boucherie Martin", defaultCategory: "food" })).id;
    await setSupplierArchived(A.ctx, id, true);
    expect((await listSuppliers(A.ctx)).some((s) => s.id === id)).toBe(false);
    expect((await listSuppliers(A.ctx, { includeArchived: true })).some((s) => s.id === id)).toBe(true);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, id));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["supplier.create", "supplier.archive"]));
  });

  it("planning : franco, délai et heure limite modifiés dans le tableau (v0.369)", async () => {
    const id = (await createSupplier(A.ctx, { name: "Cave Planning", minOrderHt: "150" })).id;
    expect(await setSupplierPlanningTerms(A.ctx, id, { minOrderHt: "200,50" })).toMatchObject({
      minOrderHt: "200.5000",
      leadTimeDays: null,
    });
    expect(await setSupplierPlanningTerms(A.ctx, id, { leadTimeDays: "2" })).toMatchObject({
      minOrderHt: "200.5000",
      leadTimeDays: 2,
    });
    expect(await setSupplierPlanningTerms(A.ctx, id, { orderCutoff: "14:30" })).toMatchObject({
      orderCutoff: "14:30",
      leadTimeDays: 2,
    });
    expect(await setSupplierPlanningTerms(A.ctx, id, { minOrderHt: null, orderCutoff: "" })).toMatchObject({
      minOrderHt: null,
      orderCutoff: null,
    });
    const sup = await getSupplier(A.ctx, id);
    expect(sup).toMatchObject({ minOrderHt: null, leadTimeDays: 2, orderCutoff: null, name: "Cave Planning" });
    await expect(setSupplierPlanningTerms(A.ctx, id, { minOrderHt: "abc" })).rejects.toThrow(/Franco invalide/);
    await expect(setSupplierPlanningTerms(A.ctx, id, { leadTimeDays: "-1" })).rejects.toThrow(/Délai/);
    await expect(setSupplierPlanningTerms(A.ctx, id, { orderCutoff: "25:00" })).rejects.toThrow(/HH:MM/);
    await expect(setSupplierPlanningTerms(B.ctx, id, { leadTimeDays: "1" })).rejects.toThrow(/introuvable/);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, id))
      .orderBy(schema.auditLog.createdAt);
    expect(audit.filter((a) => a.action === "supplier.planning_terms").length).toBe(4);
  });

  it("planning : cas particulier écrit directement dans le tableau (v0.429)", async () => {
    const id = (await createSupplier(A.ctx, { name: "Boucherie Cas", orderNote: "Ancien" })).id;
    expect(
      await setSupplierPlanningTerms(A.ctx, id, { orderNote: "  Commande le dimanche\n pour le lundi " }),
    ).toMatchObject({ orderNote: "Commande le dimanche pour le lundi" });
    expect((await getSupplier(A.ctx, id))?.orderNote).toBe("Commande le dimanche pour le lundi");
    expect(await setSupplierPlanningTerms(A.ctx, id, { orderNote: "   " })).toMatchObject({ orderNote: null });
    await expect(setSupplierPlanningTerms(A.ctx, id, { orderNote: "x".repeat(301) })).rejects.toThrow(/300 caractères/);
    await expect(setSupplierPlanningTerms(B.ctx, id, { orderNote: "Intrus" })).rejects.toThrow(/introuvable/);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, id))
      .orderBy(schema.auditLog.chainSeq);
    expect(audit.filter((a) => a.action === "supplier.planning_terms").map((a) => a.before)).toEqual([
      { orderNote: "Ancien" },
      { orderNote: "Commande le dimanche pour le lundi" },
    ]);
  });

  it("planning à cocher : un jour à la fois, enregistré, tracé, isolé (v0.351)", async () => {
    const id = (await createSupplier(A.ctx, { name: "Marée Planning" })).id;
    expect(await setSupplierDeliveryDay(A.ctx, id, 7, false)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(await setSupplierDeliveryDay(A.ctx, id, 1, false)).toEqual([2, 3, 4, 5, 6]);
    expect((await getSupplier(A.ctx, id))?.deliveryDays).toEqual([2, 3, 4, 5, 6]);
    await Promise.all([setSupplierDeliveryDay(A.ctx, id, 3, false), setSupplierDeliveryDay(A.ctx, id, 4, false)]);
    expect((await getSupplier(A.ctx, id))?.deliveryDays).toEqual([2, 5, 6]);
    await expect(setSupplierDeliveryDay(B.ctx, id, 2, false)).rejects.toThrow(/introuvable/);
    await setSupplierDeliveryDay(A.ctx, id, 2, false);
    await setSupplierDeliveryDay(A.ctx, id, 6, false);
    await expect(setSupplierDeliveryDay(A.ctx, id, 5, false)).rejects.toThrow(/au moins un jour/);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, id));
    expect(audit.filter((a) => a.action === "supplier.delivery_days").length).toBe(6);
  });
});

describe("Factures d'achat", () => {
  let inv1: string;
  it("enregistre avec totaux exacts, échéance par défaut et articles suivis", async () => {
    const inv = await createInvoice(A.ctx, {
      establishmentId: estA,
      supplierId: supA,
      invoiceNumber: "F-001",
      invoiceDate: "2026-11-05",
      printedTtc: "105,50",
      lines: [
        line("Tomates grappe", "2,35"),
        line("Vin rouge", "6,90", { category: "beverage", unit: "bouteille", quantity: "12", vatRate: "20" }),
      ],
    });
    inv1 = inv.id;
    // 23,50 + 82,80 = 106,30 HT ; TVA 1,29 + 16,56 = 17,85 ; TTC 124,15
    expect([inv.totalHt, inv.totalVat, inv.totalTtc]).toEqual(["106.3000", "17.8500", "124.1500"]);
    expect(inv.dueDate).toBe("2026-12-05");
    const full = await getInvoice(A.ctx, inv.id);
    expect(full?.lines).toHaveLength(2);
    expect(full?.printedGap).toBe("-18.65");
    expect((await listTrackedItems(A.ctx)).map((i) => i.name).sort()).toEqual(["Tomates grappe", "Vin rouge"]);
  });

  it("refuse le doublon de numéro chez le même fournisseur, accepte un avoir du même numéro", async () => {
    await expect(
      createInvoice(A.ctx, {
        establishmentId: estA,
        supplierId: supA,
        invoiceNumber: "f-001",
        invoiceDate: "2026-11-06",
        lines: [line("Tomates grappe", "2")],
      }),
    ).rejects.toThrow(/déjà/);
    const avoir = await createInvoice(A.ctx, {
      establishmentId: estA,
      supplierId: supA,
      kind: "credit_note",
      invoiceNumber: "F-001",
      invoiceDate: "2026-11-07",
      lines: [line("Tomates grappe", "0,50", { quantity: "4", trackPrice: false })],
    });
    expect(avoir.totalHt).toBe("2.0000");
  });

  it("refuse un fournisseur ou un établissement d'une autre organisation", async () => {
    await expect(
      createInvoice(A.ctx, {
        establishmentId: estA,
        supplierId: supB,
        invoiceNumber: "Z",
        invoiceDate: "2026-11-05",
        lines: [line("x", "1")],
      }),
    ).rejects.toThrow(/introuvable/);
    await expect(
      createInvoice(A.ctx, {
        establishmentId: estB,
        supplierId: supA,
        invoiceNumber: "Z",
        invoiceDate: "2026-11-05",
        lines: [line("x", "1")],
      }),
    ).rejects.toThrow(PermissionDeniedError);
    expect(await getInvoice(B.ctx, inv1)).toBeNull();
  });

  it("valide les saisies", async () => {
    const base = { establishmentId: estA, supplierId: supA, invoiceNumber: "V", invoiceDate: "2026-11-05" };
    await expect(createInvoice(A.ctx, { ...base, lines: [] })).rejects.toThrow();
    await expect(createInvoice(A.ctx, { ...base, lines: [line("x", "abc")] })).rejects.toThrow();
    await expect(createInvoice(A.ctx, { ...base, lines: [line("x", "1", { vatRate: "7" })] })).rejects.toThrow(/TVA/);
    await expect(createInvoice(A.ctx, { ...base, dueDate: "2026-11-01", lines: [line("x", "1")] })).rejects.toThrow();
  });

  it("historique et variation de prix (avoirs exclus)", async () => {
    await createInvoice(A.ctx, {
      establishmentId: estA2,
      supplierId: supA,
      invoiceNumber: "F-002",
      invoiceDate: "2026-11-12",
      lines: [line("Tomates grappe", "2,50")],
    });
    const t = (await listTrackedItems(A.ctx)).find((i) => i.name === "Tomates grappe")!;
    expect(t.last.price).toBe("2.500000");
    expect(t.previous).toEqual({ date: "2026-11-05", price: "2.350000" });
    expect(t.purchases).toBe(2);
    expect(t.changePct).toBe("6.4");
    const h = await priceHistory(A.ctx, t.itemId);
    expect(h?.points.map((p) => p.unitPriceHt)).toEqual(["2.350000", "2.500000"]);
    expect(await priceHistory(B.ctx, t.itemId)).toBeNull();
  });

  it("synthèse : factures moins avoirs, par catégorie et fournisseur ; périmètre d'établissement respecté", async () => {
    const sum = await purchasesSummary(A.ctx, [estA, estA2], nov);
    // 106,30 − 2,00 + 25,00
    expect(sum.totalHt.toFixed()).toBe("129.30");
    expect(sum.byCategory.get("beverage")?.toFixed()).toBe("82.80");
    expect(sum.bySupplier[0]).toMatchObject({ name: "Primeur Dupont", count: 3 });
    const restricted: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [estA] };
    const lyonInvoice = (await listInvoices(A.ctx, [estA2], nov))[0]!.inv.id;
    await expect(getInvoice(restricted, lyonInvoice)).rejects.toThrow(PermissionDeniedError);
    const h = await priceHistory(
      restricted,
      (await listTrackedItems(A.ctx)).find((i) => i.name === "Tomates grappe")!.itemId,
    );
    expect(h?.points).toHaveLength(1);
  });

  it("alimente le résultat estimé (food et beverage), avoir déduit", async () => {
    const r = await getOperatingResult(A.ctx, [estA], nov);
    expect(r.chargesHt.value).toBe("104.30"); // 23,50 − 2,00 food + 82,80 beverage
    expect(r.chargesHt.sources.join(" ")).toMatch(/Achats/);
    expect(r.chargesHt.evidence.some((e) => e.startsWith("achat:"))).toBe(true);
  });

  it("annulation : motif obligatoire, permission, exclue des totaux, montants immuables en base", async () => {
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(cancelInvoice(viewer, { id: inv1, reason: "test" })).rejects.toThrow(PermissionDeniedError);
    await expect(
      createInvoice(viewer, {
        establishmentId: estA,
        supplierId: supA,
        invoiceNumber: "Q",
        invoiceDate: "2026-11-05",
        lines: [line("x", "1")],
      }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(cancelInvoice(A.ctx, { id: inv1, reason: "" })).rejects.toThrow(/motif/);
    await expect(cancelInvoice(B.ctx, { id: inv1, reason: "intrusion" })).rejects.toThrow(/introuvable/);
    await cancelInvoice(A.ctx, { id: inv1, reason: "Erreur de saisie" });
    await expect(cancelInvoice(A.ctx, { id: inv1, reason: "deux fois" })).rejects.toThrow(/déjà annulée/);
    expect((await purchasesSummary(A.ctx, [estA, estA2], nov)).totalHt.toFixed()).toBe("23.00");
    await expect(
      db.update(schema.purchaseInvoices).set({ totalHt: "1" }).where(eq(schema.purchaseInvoices.id, inv1)),
    ).rejects.toThrow();
    await expect(
      db.update(schema.purchaseInvoiceLines).set({ label: "x" }).where(eq(schema.purchaseInvoiceLines.invoiceId, inv1)),
    ).rejects.toThrow();
    // Le numéro redevient disponible pour la ressaisie.
    await createInvoice(A.ctx, {
      establishmentId: estA,
      supplierId: supA,
      invoiceNumber: "F-001",
      invoiceDate: "2026-11-05",
      lines: [line("Tomates grappe", "2,35")],
    });
  });
});

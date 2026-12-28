import { createExpense } from "@/lib/services/finance/expenses";
import { lateSalesOn } from "@/lib/services/finance/forecast";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { setPreference } from "@/lib/services/core/notification-preferences";
import {
  compareEstablishments,
  digestEmailEnabled,
  runWeeklyPurchasingDigest,
} from "@/lib/services/account/establishment-comparison";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

/** Personne dont le résumé ne peut pas être préparé (C16-191). */
const broken = vi.hoisted(() => ({ userId: "" }));
vi.mock("@/lib/services/purchasing/supplier-control-ecarts", async (original) => {
  const real = await original<typeof import("@/lib/services/purchasing/supplier-control-ecarts")>();
  return {
    ...real,
    supplierGaps: (...a: Parameters<typeof real.supplierGaps>) => {
      if (a[0].userId === broken.userId) throw new Error("lecture impossible");
      return real.supplierGaps(...a);
    },
  };
});

// Données fictives uniquement. Lundi 07/12/2026, 9 h à Paris (8 h UTC) : semaine écoulée du 30/11 au 06/12.
const NOW = new Date("2026-12-07T08:00:00Z");
const WEEK = { from: "2026-11-30", to: "2026-12-06" };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let nord: string, sud: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Comparer");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Groupe Test SAS" });
  nord = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Nord" })).id;
  sud = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Sud" })).id;
  const primeur = (await createSupplier(A.ctx, { name: "Primeur Test" })).id;
  const tomate = (
    await createProduct(A.ctx, {
      name: "Tomate",
      unit: "kg",
      category: "food",
      defaultSupplierId: primeur,
      catalogPriceHt: "2.00",
    })
  ).id;
  const line = (q: string) => [
    {
      label: "Tomate",
      category: "food" as const,
      quantity: q,
      unit: "kg" as const,
      unitPriceHt: "2.00",
      vatRate: "5,5",
      trackPrice: true,
    },
  ];
  await createInvoice(A.ctx, {
    establishmentId: nord,
    supplierId: primeur,
    invoiceNumber: "N1",
    invoiceDate: "2026-12-02",
    lines: line("50"),
  });
  await createInvoice(A.ctx, {
    establishmentId: nord,
    supplierId: primeur,
    invoiceNumber: "N0",
    invoiceDate: "2026-11-25",
    lines: line("40"),
  });
  await createInvoice(A.ctx, {
    establishmentId: nord,
    supplierId: primeur,
    kind: "credit_note",
    invoiceNumber: "AV1",
    invoiceDate: "2026-12-03",
    lines: line("5"),
  });
  await createInvoice(A.ctx, {
    establishmentId: sud,
    supplierId: primeur,
    invoiceNumber: "S1",
    invoiceDate: "2026-12-04",
    lines: line("20"),
  });
  await recordLoss(A.ctx, {
    establishmentId: sud,
    itemId: tomate,
    lossDate: "2026-12-05",
    quantity: "3",
    unit: "kg",
    reason: "casse",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("comparer les établissements (lot 6 Achats)", () => {
  it("achats nets des avoirs, pertes valorisées, données absentes jamais à 0", async () => {
    const c = await compareEstablishments(A.ctx, WEEK, "2026-12-07");
    const row = (id: string) => c.rows.find((r) => r.establishmentId === id)!;
    expect(row(nord).figures.purchases.value).toBe("90.00"); // 100 − 10 d'avoir ; la facture du 25/11 est hors période
    expect(row(sud).figures.purchases.value).toBe("40.00");
    expect(row(sud).figures.losses.value).toBe("6.00");
    expect(row(nord).figures.losses.value).toBe("0.00");
    expect(row(nord).figures.losses.reliability).toBe("low");
    // Sans ventes ni inventaires : ratio matière, pertes / CA et écart de stock en « Donnée manquante ».
    expect(row(nord).figures.lossRate.value).toBeNull();
    expect(row(nord).figures.stockGap.value).toBeNull();
    expect(row(nord).figures.stockGap.warnings[0]).toMatch(/Deux inventaires/);
    expect(row(nord).rank).toBeNull();
    // Un montant d'achats suit la taille du restaurant : affiché, jamais classé (C03-019).
    expect(c.flags.purchases.size).toBe(0);
    expect(c.flags.foodCost.size).toBe(0);
  });

  it("isolation : une autre organisation ne voit rien ; droit achats exigé", async () => {
    const c = await compareEstablishments(B.ctx, WEEK, "2026-12-07");
    expect(c.rows).toHaveLength(0);
    await expect(compareEstablishments({ ...A.ctx, role: "staff" }, WEEK, "2026-12-07")).rejects.toThrow(
      PermissionDeniedError,
    );
  });

  it("résumé du lundi : rien sans demande, puis une fois par semaine à ceux qui l'ont demandé", async () => {
    expect(await digestEmailEnabled(A.ctx)).toBe(false);
    expect(await runWeeklyPurchasingDigest(NOW)).toEqual({ organizations: 0, recipients: 0 });
    await setPreference(A.ctx, { category: "resume_achats", channel: "email", enabled: true });
    expect(await digestEmailEnabled(A.ctx)).toBe(true);
    // Lundi avant 8 h : pas encore.
    expect(await runWeeklyPurchasingDigest(new Date("2026-12-07T06:00:00Z"))).toEqual({
      organizations: 0,
      recipients: 0,
    });
    await db.insert(schema.integrationConnections).values({
      organizationId: A.org.id,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: {
        address: "resto.test@example.com",
        senderName: "Groupe Test",
        appUrl: "https://altair.example",
      },
    });
    // Accès arrêté : la semaine n'est pas notée comme envoyée (C16-167).
    await accesArrete(A.org.id, true);
    expect(await runWeeklyPurchasingDigest(NOW)).toEqual({ organizations: 0, recipients: 0 });
    await accesArrete(A.org.id, false);
    expect(await runWeeklyPurchasingDigest(NOW, "https://altair.example")).toEqual({ organizations: 1, recipients: 1 });
    expect(await runWeeklyPurchasingDigest(NOW, "https://altair.example")).toEqual({ organizations: 0, recipients: 0 });
    const mails = await db
      .select()
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, "resume_achats")));
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe("Résumé Achats : semaine du 30/11/2026");
    expect(mails[0]!.text).toContain("Brasserie Nord : 90,00");
    expect(mails[0]!.text).toContain("Brasserie Sud : 40,00");
    expect(mails[0]!.text).not.toContain("{{prenom}}");
    const [w] = await db
      .select()
      .from(schema.purchasingWeeklyDigests)
      .where(eq(schema.purchasingWeeklyDigests.organizationId, A.org.id));
    expect(w).toMatchObject({ weekFrom: WEEK.from, recipients: 1 });
  });

  it("résumé impossible pour une personne (C16-191) : elle le reçoit à la passe suivante, les autres une seule fois", async () => {
    const next = new Date("2026-12-14T08:00:00Z");
    const userId = await createUser({
      email: "co-gerant@test.local",
      displayName: "Co Gérant",
      password: "MotDePasseTest-123",
    });
    await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role: "owner" });
    await setPreference({ ...A.ctx, userId }, { category: "resume_achats", channel: "email", enabled: true });
    const got = async () =>
      (
        await db
          .select({ to: schema.emailOutbox.toEmail })
          .from(schema.emailOutbox)
          .where(like(schema.emailOutbox.subject, "%semaine du 07/12/2026"))
      ).map((m) => m.to);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    broken.userId = userId;
    await expect(runWeeklyPurchasingDigest(next)).rejects.toThrow(/en échec/);
    await expect(runWeeklyPurchasingDigest(next)).rejects.toThrow(/en échec/);
    expect(await got()).toHaveLength(1);
    broken.userId = "";
    log.mockRestore();
    expect(await runWeeklyPurchasingDigest(next)).toEqual({ organizations: 1, recipients: 1 });
    expect(await runWeeklyPurchasingDigest(next)).toEqual({ organizations: 0, recipients: 0 });
    expect(await got()).toHaveLength(2);
    expect(await got()).toContain("co-gerant@test.local");
  });

  it("factures du mois manquantes : ratio matière affiché, signalé, ni classé ni en vert (C03-046)", async () => {
    const C = await makeTenant("Factures");
    const co = await createCompany(C.ctx, { legalName: "Factures SAS" });
    const sup = (await createSupplier(C.ctx, { name: "Boucher Test" })).id;
    const make = async (name: string, decemberHt: string) => {
      const id = (await createEstablishment(C.ctx, { companyId: co.id, name })).id;
      const [batch] = await db
        .insert(schema.salesImportBatches)
        .values({
          organizationId: C.org.id,
          establishmentId: id,
          source: "csv",
          fileName: "t.csv",
          fileSha256: id,
          rowCount: 2,
          totalHt: "0",
          totalTtc: "0",
          periodFrom: "2026-11-10",
          periodTo: "2026-12-05",
          status: "completed",
          importedBy: C.userId,
        })
        .returning();
      await db.insert(schema.salesEntries).values(
        ["2026-11-10", "2026-12-05"].map((d) => ({
          organizationId: C.org.id,
          establishmentId: id,
          batchId: batch!.id,
          businessDate: d,
          ticketRef: d,
          amountHt: "1000.00",
          vatRate: "0.1000",
          vatAmount: "0",
          amountTtc: "1000.00",
          rowHash: `${id}-${d}`,
        })),
      );
      for (const [date, ht] of [
        ["2026-11-10", "300.00"],
        ["2026-12-05", decemberHt],
      ] as const)
        await createInvoice(C.ctx, {
          establishmentId: id,
          supplierId: sup,
          invoiceNumber: `${name}-${date}`,
          invoiceDate: date,
          lines: [
            {
              label: "Bœuf",
              category: "food",
              quantity: "1",
              unit: "kg",
              unitPriceHt: ht,
              vatRate: "5,5",
              trackPrice: false,
            },
          ],
        });
      return id;
    };
    const late = await make("En retard", "3.00"),
      full = await make("À jour", "310.00");
    const c = await compareEstablishments(C.ctx, { from: "2026-12-01", to: "2026-12-07" }, "2026-12-07");
    const row = (id: string) => c.rows.find((r) => r.establishmentId === id)!;
    expect(row(late).figures.foodCost.value).not.toBeNull();
    expect(row(late)).toMatchObject({ purchasesIncomplete: true, rank: null });
    expect(row(late).figures.foodCost.warnings[0]).toMatch(/Factures d'achat/);
    expect(row(full)).toMatchObject({ purchasesIncomplete: false, rank: 1 });
    expect(c.flags.foodCost.size).toBe(0);

    // C19-124 : regardé le 20 décembre, les ventes s'arrêtent au 5. Aucun des deux n'est classé.
    const month = { from: "2026-12-01", to: "2026-12-20" };
    const later = await compareEstablishments(C.ctx, month, "2026-12-20");
    expect(later.rows.map((r) => [r.salesLateSince, r.rank])).toEqual([
      ["2026-12-05", null],
      ["2026-12-05", null],
    ]);
    expect(later.rows[0]!.figures.foodCost.warnings[0]).toContain("Ventes reçues jusqu'au 05/12/2026 seulement");
    // Un mois passé suivi d'autres ventes : c'était une fermeture, rien ne manque.
    expect(await lateSalesOn(C.ctx, [full], { from: "2026-11-01", to: "2026-11-30" }, "2026-12-07")).toEqual([]);
    expect(await lateSalesOn(C.ctx, [full], month, "2026-12-20")).toEqual([
      { id: full, until: "2026-12-05", missing: 14 },
    ]);
    expect(await lateSalesOn(C.ctx, [full], month, "2026-12-01")).toEqual([]);

    // C19-129 : ni facture détaillée ni réception, mais des achats saisis en charges : la colonne suit le ratio.
    const charges = (await createEstablishment(C.ctx, { companyId: co.id, name: "Charges" })).id;
    await createExpense(C.ctx, {
      establishmentId: charges,
      category: "food",
      label: "Marché",
      periodStart: "2026-12-02",
      periodEnd: "2026-12-02",
      amountHt: "120",
      vatRate: "5.5",
      dataStatus: "real_unvalidated",
    });
    const withCharges = await compareEstablishments(C.ctx, { from: "2026-12-01", to: "2026-12-07" }, "2026-12-07");
    const p = withCharges.rows.find((r) => r.establishmentId === charges)!.figures.purchases;
    expect(p).toMatchObject({ value: "120.00", status: "estimated" });
    expect(p.warnings[0]).toContain("Aucune facture détaillée");
  });

  // En dernier : un bon reçu est figé en base, il ne peut pas être retiré ensuite.
  it("livraisons reçues sans facture : signalées à côté du montant facturé, jamais ignorées (C03-166)", async () => {
    const [est] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, sud));
    const [sup] = await db
      .select()
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.organizationId, A.ctx.organizationId), eq(schema.suppliers.name, "Primeur Test")));
    const seul = await createEstablishment(A.ctx, { companyId: est!.companyId, name: "Entretien seul" });
    const product = async (name: string, category: "food" | "cleaning_maintenance") =>
      (await createProduct(A.ctx, { name, unit: "kg", category, defaultSupplierId: sup!.id })).id;
    const lines = {
      boeuf: { itemId: await product("Bœuf", "food"), qty: "30", price: "10" },
      sel: { itemId: await product("Sel", "food"), qty: "4", price: "0" },
      savon: { itemId: await product("Savon", "cleaning_maintenance"), qty: "50", price: "10" },
    };
    const receive = async (establishmentId: string, received: (typeof lines)[keyof typeof lines][]) => {
      const [o] = await db
        .insert(schema.purchaseOrders)
        .values({
          organizationId: A.ctx.organizationId,
          establishmentId,
          supplierId: sup!.id,
          status: "draft",
          expectedDate: "2026-12-05",
          createdBy: A.ctx.userId,
        })
        .returning();
      const ht = received.map((l) => String(Number(l.qty) * Number(l.price)));
      await db.insert(schema.purchaseOrderLines).values(
        received.map((l, k) => ({
          organizationId: A.ctx.organizationId,
          orderId: o!.id,
          position: k,
          itemId: l.itemId,
          quantity: l.qty,
          unitPriceHt: l.price,
          lineHt: ht[k]!,
          receivedQuantity: l.qty,
          receivedUnitPriceHt: l.price,
          receivedLineHt: ht[k]!,
        })),
      );
      await db
        .update(schema.purchaseOrders)
        .set({
          status: "received",
          receivedDate: "2026-12-05",
          receivedHt: String(ht.reduce((a, b) => a + Number(b), 0)),
        })
        .where(eq(schema.purchaseOrders.id, o!.id));
    };
    // Les produits d'entretien ne sont pas des marchandises (C03-323).
    await receive(est!.id, [lines.boeuf, lines.savon]);
    await receive(seul.id, [lines.savon]);
    const sansFacture = await createEstablishment(A.ctx, { companyId: est!.companyId, name: "Sans facture" });
    await receive(sansFacture.id, [lines.boeuf, lines.sel, lines.savon]);
    const sansPrix = await createEstablishment(A.ctx, { companyId: est!.companyId, name: "Sans prix" });
    await receive(sansPrix.id, [lines.sel]);
    const c = await compareEstablishments(A.ctx, WEEK, "2026-12-07");
    const row = (id: string) => c.rows.find((r) => r.establishmentId === id)!;
    // 40 € facturés pour 300 € livrés : le montant facturé reste, mais n'est plus dit fiable.
    expect(row(sud).figures.purchases).toMatchObject({ value: "40.00", status: "estimated", reliability: "low" });
    expect(row(sud).figures.purchases.warnings.join(" ")).toMatch(/300,00\s€ HT/);
    expect(row(sud).receivedAhead!.toFixed()).toBe("300.00");
    expect(row(nord)).toMatchObject({ receivedAhead: null });
    expect(row(nord).figures.purchases.reliability).toBe("high");
    expect(row(seul.id).figures.purchases.value).toBeNull();
    expect(row(sansFacture.id).figures.purchases.value).toBe("300.00");
    expect(row(sansFacture.id).figures.purchases.warnings.join(" ")).toMatch(/hors frais.*1 produit reçu sans prix/);
    expect(row(sansPrix.id).figures.purchases.value).toBeNull();
  });
});

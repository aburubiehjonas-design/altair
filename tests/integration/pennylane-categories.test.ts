import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { disconnectPennylane, savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import {
  PennylaneCategoryError,
  pennylaneCategoriesOverview,
  setPennylaneCategorySpread,
  setPennylaneCategoryTarget,
} from "@/lib/services/finance/pennylane-categories";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { addDays } from "@/lib/finance";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (transport Pennylane simulé, aucune requête réseau).
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
// Une facture hors achats est étalée sur son mois civil : la fenêtre va jusqu'à la fin du mois en cours pour compter
// en entier la facture boissons du jeu simulé (datée de J-5), même quand J-5 tombe dans le mois en cours (échec du 06/12/2026).
const monthEnd = (d: string) => {
  const y = Number(d.slice(0, 4)),
    m = Number(d.slice(5, 7));
  return addDays(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`, -1);
};
const window = { from: addDays(today, -60), to: monthEnd(today) };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Cats");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Cats SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cats Paris" })).id;
  const r = await savePennylaneToken(A.ctx, est, "pl_mock_0123456789abcdefCATS");
  expect(r.ok).toBe(true);
});
afterAll(async () => {
  await pool.end();
});

describe("Catégories Pennylane (FIN-PENNY-001 à 003)", () => {
  it("catégories lues par facture, rangées automatiquement, « Non catégorisé » signalé", async () => {
    const recs = await db
      .select()
      .from(schema.pennylaneRecords)
      .where(eq(schema.pennylaneRecords.establishmentId, est));
    // Facture archivée (PL-F-004) : ni lue ni comptée (audit Finance F-19).
    expect(
      recs
        .filter((x) => x.kind === "supplier_invoice" && !(x.raw as { archived_at?: string | null }).archived_at)
        .every((x) => Array.isArray(x.categories)),
    ).toBe(true);
    const o = await pennylaneCategoriesOverview(A.ctx, [est], today);
    const by = Object.fromEntries(o.rows.map((x) => [x.label, [x.target, x.origin, x.invoicesHt]]));
    expect(by).toEqual({
      "Non catégorisé": [null, "none", "300.00"],
      Food: ["food", "auto", "1110.05"],
      Beverage: ["beverage", "auto", "265.33"],
      // Catégorie vue seulement sur une transaction (prélèvement URSSAF du transport simulé, v0.144) : aucune facture.
      "Charges sociales": ["payroll", "auto", "0.00"],
    });
    expect(o.unsorted).toHaveLength(1);
    expect(o.unsortedCount).toBe(1);
    expect(o.unsortedHt).toBe("300.00");
  });

  it("le résultat compte les factures rangées et signale le non catégorisé", async () => {
    const r = await getOperatingResult(A.ctx, [est], window);
    expect(r.chargesByCategory.find((c) => c.category === "food")?.amountHt).toBe("1110.05"); // 410,05 + 70 % de 1 000
    expect(r.chargesByCategory.find((c) => c.category === "beverage")?.amountHt).toBe("265.33");
    expect(r.chargesHt.sources.join(" ")).toMatch(/Pennylane/);
    expect(r.operatingResult.warnings.join(" ")).toMatch(/1 facture Pennylane non catégorisée.*300,00/);
  });

  it("facture reçue deux fois : la charge comptée deux fois est dite, sans rien retirer à Pennylane (C19-119)", async () => {
    const R = schema.pennylaneRecords;
    const before = await getOperatingResult(A.ctx, [est], window);
    expect(before.operatingResult.warnings.join(" ")).not.toMatch(/deux fois \(même fournisseur/);
    const [bev] = (await db.select().from(R).where(eq(R.establishmentId, est))).filter(
      (r) => r.kind === "supplier_invoice" && r.number && r.categories?.some((c) => c.label === "Beverage"),
    );
    const { id: _id, ...copy } = bev!;
    const [dup] = await db
      .insert(R)
      .values({ ...copy, externalId: `${copy.externalId}-bis` })
      .returning({ id: R.id });
    const r = await getOperatingResult(A.ctx, [est], window);
    expect(r.operatingResult.warnings.join(" ")).toMatch(
      /1 facture Pennylane reçue deux fois \(même fournisseur, même numéro, \d+,\d\d € HT\)/,
    );
    await db.delete(R).where(eq(R.id, dup!.id));
  });

  it("facture retirée de Pennylane ignorée, avoir écrit en positif déduit (C19-207, C19-208)", async () => {
    const R = schema.pennylaneRecords;
    const all = (await db.select().from(R).where(eq(R.establishmentId, est))).filter(
      (r) => r.kind === "supplier_invoice" && !(r.raw as { archived_at?: string | null }).archived_at,
    );
    const { id: _a, ...none } = all.find((r) => r.categories?.some((c) => /non cat/i.test(c.label)))!;
    const { id: _b, ...bev } = all.find((r) => r.categories?.some((c) => c.label === "Beverage"))!;
    const before = await pennylaneCategoriesOverview(A.ctx, [est], today);
    const ht = (o: typeof before, label: string) => o.rows.find((x) => x.label === label)!.invoicesHt;
    const added = await db
      .insert(R)
      .values([
        {
          ...none,
          externalId: `${none.externalId}-retiree`,
          raw: { ...(none.raw as object), archived_at: "2026-01-02T10:00:00Z" },
        },
        {
          ...bev,
          externalId: `${bev.externalId}-avoir`,
          raw: { ...(bev.raw as object), credit_note: true, invoice_type: "credit_note" },
        },
      ])
      .returning({ id: R.id });
    const o = await pennylaneCategoriesOverview(A.ctx, [est], today);
    expect(o.unsorted).toHaveLength(before.unsorted.length);
    expect(o.unsortedHt).toBe(before.unsortedHt);
    // L'avoir reprend la facture entière : la catégorie revient à zéro, jamais au double.
    expect([ht(before, "Beverage"), ht(o, "Beverage")]).toEqual(["265.33", "0.00"]);
    for (const a of added) await db.delete(R).where(eq(R.id, a.id));
  });

  it("choix manuel en secours, audité ; « Non catégorisé » ne se range pas ; droits", async () => {
    await setPennylaneCategoryTarget(A.ctx, { label: "Beverage", target: "other" });
    let r = await getOperatingResult(A.ctx, [est], window);
    expect(r.chargesByCategory.find((c) => c.category === "other")?.amountHt).toBe("265.33");
    await setPennylaneCategoryTarget(A.ctx, { label: "Beverage", target: "auto" });
    r = await getOperatingResult(A.ctx, [est], window);
    expect(r.chargesByCategory.find((c) => c.category === "beverage")?.amountHt).toBe("265.33");
    await expect(setPennylaneCategoryTarget(A.ctx, { label: "Non catégorisé", target: "food" })).rejects.toBeInstanceOf(
      PennylaneCategoryError,
    );
    await expect(
      setPennylaneCategoryTarget({ ...A.ctx, role: "manager" }, { label: "Food", target: "other" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(pennylaneCategoriesOverview(B.ctx, [est], today)).rejects.toThrow();
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "pennylane.category.map"));
    expect(audit).toHaveLength(2);
  });

  it("une charge saisie du même poste est remplacée par Pennylane (conservée)", async () => {
    await createExpense(A.ctx, {
      establishmentId: est,
      category: "beverage",
      label: "Boissons estimées",
      periodStart: window.from,
      periodEnd: today,
      amountHt: "999",
      vatRate: "20",
      dataStatus: "estimated",
    });
    const r = await getOperatingResult(A.ctx, [est], window);
    expect(r.chargesByCategory.find((c) => c.category === "beverage")?.amountHt).toBe("265.33");
    expect(r.operatingResult.warnings.join(" ")).toMatch(/1 charge saisie remplacée/);
  });

  it("étalement d'une catégorie : valeurs permises, droits, audit avec ancienne et nouvelle valeur", async () => {
    await setPennylaneCategorySpread(A.ctx, { label: "Loyers", months: 3 });
    await expect(setPennylaneCategorySpread(A.ctx, { label: "Loyers", months: 5 })).rejects.toBeInstanceOf(
      PennylaneCategoryError,
    );
    await expect(
      setPennylaneCategorySpread({ ...A.ctx, role: "manager" }, { label: "Loyers", months: 12 }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await setPennylaneCategorySpread(A.ctx, { label: "Loyers", months: 1 });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "pennylane.category.spread"))
      .orderBy(schema.auditLog.createdAt);
    expect(audit.map((a) => [(a.before as { months: number }).months, (a.after as { months: number }).months])).toEqual(
      [
        [1, 3],
        [3, 1],
      ],
    );
    expect(await db.select().from(schema.pennylaneCategorySpreads)).toHaveLength(0);
  });

  it("C12-141 : plus de 200 factures non comptées, la liste s'arrête mais le nombre et le montant les disent toutes", async () => {
    const avant = await pennylaneCategoriesOverview(A.ctx, [est], today);
    const R = schema.pennylaneRecords;
    const [modele] = await db.select({ raw: R.raw }).from(R).where(eq(R.id, avant.unsorted[0]!.id));
    await db.insert(R).values(
      Array.from({ length: 205 }, (_, i) => ({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: `c12-141-${i}`,
        date: addDays(today, -1),
        raw: modele!.raw,
        categories: [],
      })),
    );
    const o = await pennylaneCategoriesOverview(A.ctx, [est], today);
    expect(o.unsorted).toHaveLength(200);
    expect(o.unsortedCount).toBe(avant.unsortedCount + 205);
    expect(o.unsortedHt).toBe("205300.00"); // 300,00 (30 % d'une facture de 1 000) + 205 × 1 000,00
    await db.delete(R).where(like(R.externalId, "c12-141-%"));
  });

  it("déconnexion : correspondances effacées avec les pièces", async () => {
    await setPennylaneCategoryTarget(A.ctx, { label: "Food", target: "food" });
    await setPennylaneCategorySpread(A.ctx, { label: "Loyers", months: 3 });
    await disconnectPennylane(A.ctx, est);
    // Étalements effacés eux aussi, et gardés dans le journal d'audit de la déconnexion.
    expect(await db.select().from(schema.pennylaneCategorySpreads)).toHaveLength(0);
    const [d] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "pennylane.disconnect"));
    expect((d!.after as { spreadsDeleted: unknown }).spreadsDeleted).toEqual([{ categoryKey: "loyers", months: 3 }]);
    expect(
      await db
        .select()
        .from(schema.pennylaneCategoryMappings)
        .where(eq(schema.pennylaneCategoryMappings.organizationId, A.ctx.organizationId)),
    ).toHaveLength(0);
    const r = await getOperatingResult(A.ctx, [est], window);
    // Plus de pièces Pennylane : la charge saisie reprend sa place (secours).
    expect(r.chargesByCategory.find((c) => c.category === "beverage")?.amountHt).toBe("999.00");
  });
});

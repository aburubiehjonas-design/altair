import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment, updateEstablishment } from "@/lib/services/account/structure";
import {
  createExpense,
  deleteExpense,
  doubleCountWarning,
  expenseInputs,
  listExpenses,
} from "@/lib/services/finance/expenses";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { gettingStarted } from "@/lib/services/account/getting-started";
import { updateEmployer } from "@/lib/services/team/hr-documents";
import { importSalesFile } from "@/lib/services/finance/sales";
import { saveBudget } from "@/lib/services/finance/budget";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let co: string, est: string, est2: string, estB: string;
const SIRET = "732 082 902 00006";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Parcours");
  B = await makeTenant("Voisin");
  await db
    .update(schema.organizations)
    .set({ createdVia: "inscription" })
    .where(eq(schema.organizations.id, A.ctx.organizationId));
  co = (await createCompany(A.ctx, { legalName: "Parcours SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot" })).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Ailleurs",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("fiche de l'établissement : SIRET, APE, IDCC", () => {
  it("création : SIRET contrôlé par la clé de Luhn, APE normalisé en NN.NNL, IDCC à 4 chiffres", async () => {
    await expect(
      createEstablishment(A.ctx, { companyId: co, name: "Faux", siret: "123 456 789 00011" }),
    ).rejects.toThrow(/clé de contrôle/);
    await expect(createEstablishment(A.ctx, { companyId: co, name: "Court", siret: "1234" })).rejects.toThrow(
      /14 chiffres/,
    );
    await expect(createEstablishment(A.ctx, { companyId: co, name: "Ape", apeCode: "56A" })).rejects.toThrow(/NN\.NNL/);
    await expect(createEstablishment(A.ctx, { companyId: co, name: "Idcc", idcc: "19790" })).rejects.toThrow(/IDCC/);
    const e = await createEstablishment(A.ctx, {
      companyId: co,
      name: "Café",
      siret: SIRET,
      apeCode: "5630z",
      idcc: "1501",
    });
    est2 = e.id;
    expect(e).toMatchObject({ siret: "73208290200006", apeCode: "56.30Z", idcc: "1501" });
    // Champs vides : null, jamais une valeur inventée.
    const empty = await createEstablishment(A.ctx, { companyId: co, name: "Vide", siret: "", apeCode: "", idcc: "" });
    expect(empty).toMatchObject({ siret: null, apeCode: null, idcc: null });
  });

  it("modification : tracée dans l'audit, limitée à l'organisation et au périmètre, réservée à la direction", async () => {
    const e = await updateEstablishment(A.ctx, est, {
      name: "Bistrot du Port",
      addressLine: "1 quai Exemple",
      postalCode: "13002",
      city: "Marseille",
      siret: SIRET,
      apeCode: "56.10A",
      idcc: "1979",
    });
    expect(e).toMatchObject({
      name: "Bistrot du Port",
      siret: "73208290200006",
      apeCode: "56.10A",
      idcc: "1979",
      companyId: co,
    });
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "establishment.update"),
        ),
      );
    expect(audit).toMatchObject({ entityId: est });
    await expect(updateEstablishment(A.ctx, estB, { name: "Pirate" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(updateEstablishment({ ...A.ctx, role: "manager" }, est, { name: "Non" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(
      updateEstablishment({ ...A.ctx, establishmentIds: [est2] }, est, { name: "Hors périmètre" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(updateEstablishment(A.ctx, est, { name: "Bistrot du Port", siret: "73208290200007" })).rejects.toThrow(
      /clé de contrôle/,
    );
    const [after] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, est));
    expect(after!.siret).toBe("73208290200006");
  });

  it("mentions employeur : même contrôle du SIRET, APE au format officiel", async () => {
    await expect(updateEmployer(A.ctx, est2, { siret: "12345678900011" })).rejects.toThrow(/clé de contrôle/);
    await updateEmployer(A.ctx, est2, { representativeName: "Alex Exemple", siret: SIRET, apeCode: "5610c" });
    const [e] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, est2));
    expect(e).toMatchObject({ siret: "73208290200006", apeCode: "56.10C" });
  });
});

describe("charges fixes récurrentes", () => {
  it("validation : première échéance obligatoire, fin de récurrence postérieure, fin de période calculée", async () => {
    const base = {
      establishmentId: est,
      category: "rent" as const,
      label: "Loyer",
      amountHt: "3000",
      vatRate: "20",
      dataStatus: "real_unvalidated" as const,
    };
    await expect(createExpense(A.ctx, { ...base, periodStart: "2026-01-01", recurrence: "none" })).rejects.toThrow(
      /Date incomplète/,
    );
    await expect(
      createExpense(A.ctx, {
        ...base,
        periodStart: "2026-01-01",
        recurrence: "monthly",
        recurrenceUntil: "2025-12-01",
      }),
    ).rejects.toThrow(/fin de récurrence/);
    await expect(
      createExpense(A.ctx, {
        ...base,
        periodStart: "2026-01-01",
        periodEnd: "2026-01-31",
        recurrence: "none",
        recurrenceUntil: "2026-06-30",
      }),
    ).rejects.toThrow(/récurrente/);
    await expect(
      createExpense(A.ctx, { ...base, periodStart: "2026-01-01", recurrence: "weekly" as never }),
    ).rejects.toThrow();
    const r = await createExpense(A.ctx, {
      ...base,
      periodStart: "2026-01-01",
      periodEnd: "2099-12-31",
      recurrence: "monthly",
    });
    expect(r).toMatchObject({
      recurrence: "monthly",
      periodStart: "2026-01-01",
      periodEnd: "2026-01-31",
      recurrenceUntil: null,
      amountHt: "3000.0000",
      amountTtc: "3600.0000",
    });
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "expense.create"), eq(schema.auditLog.entityId, r.id)));
    expect(audit).toBeDefined();
  });

  it("une seule saisie alimente chaque mois, au prorata des jours, sans double comptage d'un mois à l'autre", async () => {
    await createExpense(A.ctx, {
      establishmentId: est,
      category: "insurance",
      label: "Assurance multirisque",
      periodStart: "2026-01-01",
      amountHt: "3650",
      vatRate: "0",
      dataStatus: "real_unvalidated",
      recurrence: "yearly",
    });
    await createExpense(A.ctx, {
      establishmentId: est,
      category: "energy",
      label: "Électricité",
      periodStart: "2026-04-01",
      amountHt: "910",
      vatRate: "20",
      dataStatus: "provisional",
      recurrence: "quarterly",
      recurrenceUntil: "2026-09-30",
    });
    // Novembre : loyer 3 000 + assurance 300 (30 j × 10 €) ; l'électricité s'arrête fin septembre.
    const nov = { from: "2026-11-01", to: "2026-11-30" };
    expect((await listExpenses(A.ctx, [est], nov)).map((e) => e.label).sort()).toEqual([
      "Assurance multirisque",
      "Loyer",
    ]);
    const inputs = await expenseInputs(A.ctx, [est], nov);
    expect(inputs.map((i) => [i.category, i.periodStart, i.periodEnd, i.amountHt])).toEqual(
      expect.arrayContaining([
        ["rent", "2026-11-01", "2026-11-30", "3000.0000"],
        ["insurance", "2026-01-01", "2026-12-31", "3650.0000"],
      ]),
    );
    await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "nov.csv",
      content: ["date;reference;categorie;montant_ttc;taux_tva;couverts", "2026-11-03;T1;Cuisine;11000,00;10;100"].join(
        "\n",
      ),
      today: "2026-11-29",
    });
    const r = await getOperatingResult(A.ctx, [est], nov);
    expect(r.chargesHt.value).toBe("3300.00");
    expect(r.operatingResult.value).toBe("6700.00");
    expect(r.operatingResult.status).toBe("estimated");
    // Mai : électricité du trimestre avril-juin (91 j × 10 €) → 310 € sur 31 jours.
    const may = await getOperatingResult(A.ctx, [est], { from: "2026-05-01", to: "2026-05-31" });
    expect(may.chargesByCategory.find((c) => c.category === "energy")?.amountHt).toBe("310.00");
    expect(may.chargesHt.value).toBe("3620.00");
    // Année 2026 : 12 loyers + 1 assurance + 2 trimestres d'électricité.
    const year = await getOperatingResult(A.ctx, [est], { from: "2026-01-01", to: "2026-12-31" });
    expect(year.chargesHt.value).toBe("41470.00");
    // Avant la première échéance : rien.
    expect(await expenseInputs(A.ctx, [est], { from: "2025-06-01", to: "2025-06-30" })).toEqual([]);
    // Isolation : l'autre organisation ne voit rien.
    expect(await listExpenses(B.ctx, [est], nov)).toEqual([]);
  });

  it("charge récurrente supprimée : plus comptée, conservée avec son motif", async () => {
    const r = await createExpense(A.ctx, {
      establishmentId: est,
      category: "marketing",
      label: "Abonnement annuaire",
      periodStart: "2026-11-01",
      amountHt: "100",
      vatRate: "20",
      dataStatus: "real_unvalidated",
      recurrence: "monthly",
    });
    expect(
      (await expenseInputs(A.ctx, [est], { from: "2026-12-01", to: "2026-12-31" })).some((i) => i.id === r.id),
    ).toBe(true);
    await deleteExpense(A.ctx, { id: r.id, reason: "Résilié" });
    expect(
      (await expenseInputs(A.ctx, [est], { from: "2026-12-01", to: "2026-12-31" })).some((i) => i.id === r.id),
    ).toBe(false);
  });

  it("double comptage (K-020) : avertissement pour les achats alimentaires et boissons, renforcé si des factures existent", async () => {
    const q = { establishmentId: est, periodStart: "2026-11-01", periodEnd: "2026-11-30" };
    expect(await doubleCountWarning(A.ctx, { ...q, category: "rent" })).toBeNull();
    const soft = await doubleCountWarning(A.ctx, { ...q, category: "food" });
    expect(soft).toMatchObject({ purchaseInvoices: 0, message: expect.stringMatching(/exclue automatiquement/) });
    const sup = (await createSupplier(A.ctx, { name: "Primeur" })).id;
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F1",
      invoiceDate: "2026-11-05",
      lines: [
        {
          label: "Tomates",
          category: "food",
          quantity: "10",
          unit: "kg",
          unitPriceHt: "2",
          vatRate: "5,5",
          trackPrice: false,
        },
      ],
    });
    expect(await doubleCountWarning(A.ctx, { ...q, category: "food" })).toMatchObject({
      purchaseInvoices: 1,
      message: expect.stringMatching(/Double comptage probable : 1 facture/),
    });
    expect(await doubleCountWarning(A.ctx, { ...q, category: "beverage" })).toMatchObject({ purchaseInvoices: 0 });
    // Récurrente sans fin : toutes les factures depuis la première échéance.
    expect(
      await doubleCountWarning(A.ctx, {
        establishmentId: est,
        category: "food",
        periodStart: "2026-01-01",
        periodEnd: "2026-01-31",
        recurrence: "monthly",
        recurrenceUntil: null,
      }),
    ).toMatchObject({ purchaseInvoices: 1 });
    expect(
      await doubleCountWarning(A.ctx, { ...q, periodStart: "2026-12-01", periodEnd: "2026-12-31", category: "food" }),
    ).toMatchObject({ purchaseInvoices: 0 });
    await expect(doubleCountWarning(B.ctx, { ...q, category: "food" })).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("liste « Bien démarrer » : étapes calculées sur les vraies données", () => {
  it("chaque étape mène à une vraie page et se coche d'après les données", async () => {
    // Organisation neuve : rien n'est coché.
    const C = await makeTenant("Neuf");
    await db
      .update(schema.organizations)
      .set({ createdVia: "inscription" })
      .where(eq(schema.organizations.id, C.ctx.organizationId));
    const cco = (await createCompany(C.ctx, { legalName: "Neuf SAS" })).id;
    const cest = (await createEstablishment(C.ctx, { companyId: cco, name: "Neuf" })).id;
    const g0 = await gettingStarted(C.ctx);
    expect(g0.done).toBe(0);
    const step = (g: typeof g0, k: string) => g.steps.find((s) => s.key === k)!;
    expect(step(g0, "etablissement")).toMatchObject({ done: false, href: `/administration/etablissements/${cest}` });
    expect(step(g0, "logiciels")).toMatchObject({ done: false, href: "/connect/comptes", optional: true });
    expect(step(g0, "rapports")).toMatchObject({ done: false, href: "/rapports" });
    expect(step(g0, "budget")).toMatchObject({ done: false, href: "/finance/budget" });
    expect(step(g0, "equipe")).toMatchObject({ done: false, href: "/administration" });
    expect(g0.steps.every((s) => s.soon || s.href?.startsWith("/"))).toBe(true);

    // Fiche incomplète (pas d'IDCC) : non cochée.
    await updateEstablishment(C.ctx, cest, {
      name: "Neuf",
      addressLine: "2 rue Exemple",
      postalCode: "69001",
      city: "Lyon",
      siret: SIRET,
      apeCode: "56.10A",
    });
    expect(step(await gettingStarted(C.ctx), "etablissement").done).toBe(false);
    await updateEstablishment(C.ctx, cest, {
      name: "Neuf",
      addressLine: "2 rue Exemple",
      postalCode: "69001",
      city: "Lyon",
      siret: SIRET,
      apeCode: "56.10A",
      idcc: "1979",
    });
    expect(step(await gettingStarted(C.ctx), "etablissement").done).toBe(true);
    // Un second établissement incomplet décoche l'étape et devient la cible du lien.
    const cest2 = (await createEstablishment(C.ctx, { companyId: cco, name: "Neuf 2" })).id;
    expect(step(await gettingStarted(C.ctx), "etablissement")).toMatchObject({
      done: false,
      href: `/administration/etablissements/${cest2}`,
    });

    // Charge ponctuelle : ne coche pas « charges fixes récurrentes » ; une récurrente, si.
    await createExpense(C.ctx, {
      establishmentId: cest,
      category: "rent",
      label: "Loyer novembre",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      amountHt: "1000",
      vatRate: "20",
      dataStatus: "real_unvalidated",
    });
    expect(step(await gettingStarted(C.ctx), "charges").done).toBe(false);
    // Récurrente terminée : ne compte pas.
    await createExpense(C.ctx, {
      establishmentId: cest,
      category: "rent",
      label: "Ancien loyer",
      periodStart: "2020-01-01",
      amountHt: "900",
      vatRate: "20",
      dataStatus: "real_unvalidated",
      recurrence: "monthly",
      recurrenceUntil: "2020-12-31",
    });
    expect(step(await gettingStarted(C.ctx), "charges").done).toBe(false);
    await createExpense(C.ctx, {
      establishmentId: cest,
      category: "rent",
      label: "Loyer",
      periodStart: "2026-11-01",
      amountHt: "1000",
      vatRate: "20",
      dataStatus: "real_unvalidated",
      recurrence: "monthly",
    });
    expect(step(await gettingStarted(C.ctx), "charges").done).toBe(true);

    await saveBudget(C.ctx, { establishmentId: cest, month: "2026-11", revenueHt: "10000" });
    expect(step(await gettingStarted(C.ctx), "budget").done).toBe(true);

    await db.insert(schema.reportSchedules).values({
      organizationId: C.ctx.organizationId,
      frequency: "monthly",
      recipients: ["direction@test.local"],
      createdBy: C.ctx.userId,
      active: false,
    });
    expect(step(await gettingStarted(C.ctx), "rapports").done).toBe(false);
    await db
      .update(schema.reportSchedules)
      .set({ active: true })
      .where(eq(schema.reportSchedules.organizationId, C.ctx.organizationId));
    expect(step(await gettingStarted(C.ctx), "rapports").done).toBe(true);

    // « Vos logiciels » : un connecteur seulement configuré ne suffit pas ; il faut un test réel réussi.
    await db
      .insert(schema.integrationConnections)
      .values({ organizationId: C.ctx.organizationId, provider: "pennylane", status: "pending_verification" });
    expect(step(await gettingStarted(C.ctx), "logiciels").done).toBe(false);
    await db
      .update(schema.integrationConnections)
      .set({ status: "connected" })
      .where(eq(schema.integrationConnections.organizationId, C.ctx.organizationId));
    expect(step(await gettingStarted(C.ctx), "logiciels").done).toBe(true);

    await db
      .insert(schema.memberships)
      .values({ userId: A.userId, organizationId: C.ctx.organizationId, role: "accountant" });
    expect(step(await gettingStarted(C.ctx), "equipe").done).toBe(true);

    // Les étapes facultatives ne comptent pas dans le total.
    const g = await gettingStarted(C.ctx);
    expect(g.total).toBe(g.steps.filter((s) => !s.optional).length);
    expect(g.done).toBe(g.steps.filter((s) => !s.optional && s.done).length);
    // Les données d'une autre organisation ne cochent rien.
    const D = await makeTenant("Isole");
    await db
      .update(schema.organizations)
      .set({ createdVia: "inscription" })
      .where(eq(schema.organizations.id, D.ctx.organizationId));
    expect((await gettingStarted(D.ctx)).done).toBe(0);
  });
});

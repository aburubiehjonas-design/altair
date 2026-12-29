import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense, deleteExpense, setDoubleCountDecision } from "@/lib/services/finance/expenses";
import { addManualEvent, approveEvent, cancelEvent } from "@/lib/services/team/clock-corrections";
import { ClockError } from "@/lib/services/team/clock-commun";
import { createInventory } from "@/lib/services/purchasing/stock";
import { StockError } from "@/lib/services/purchasing/stock-commun";
import {
  PennylaneMatchError,
  decidePennylaneMatch,
  undoPennylaneMatch,
} from "@/lib/services/finance/pennylane-matches";
import { cancelInvoice, createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { PurchaseError } from "@/lib/services/purchasing/purchases-commun";
import { createEmployee } from "@/lib/services/team/team";
import { addContract } from "@/lib/services/team/team-contrats";
import { TeamError } from "@/lib/services/team/team-commun";
import { lockRhMonth, unlockRhMonth } from "@/lib/services/team/rh-lock";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { PlanningError } from "@/lib/services/team/planning-commun";
import { validateShift } from "@/lib/services/team/planning-validation";
import { addDays } from "@/lib/finance";
import {
  PeriodCloseError,
  PeriodClosedError,
  closePeriod,
  periodCloseOverview,
  reopenPeriod,
} from "@/lib/services/finance/period-close";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { monthBounds } from "@/lib/services/finance/period-guard";
import { monthsShortOfPurchases, yearPurchasesGap } from "@/lib/services/finance/purchases-short";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { loadOperatingInputs } from "@/lib/services/steering/reporting-entrees";
import { importSalesFile } from "@/lib/services/finance/sales";
import { makeTenant, resetTestDatabase } from "./helpers";

// FIN-004 : clôture mensuelle, instantané, écritures refusées dans un mois clos, réouverture motivée, écart chiffré.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, sup: string, cook: string;
const TODAY = "2026-12-02";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Clotures");
  const co = await createCompany(A.ctx, { legalName: "Clotures SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Clos" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Ouvert" })).id;
  sup = (await createSupplier(A.ctx, { name: "Primeurs Martin" })).id;
  cook = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lina",
      birthName: "Exemple",
      email: "lina@exemple.test",
      phone: "0600000000",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Cuisinière",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "energy",
    label: "Électricité",
    periodStart: "2026-09-01",
    periodEnd: "2026-09-30",
    amountHt: "400",
    vatRate: "20",
    dataStatus: "real_unvalidated",
  });
});
afterAll(async () => {
  await pool.end();
});

const invoice = (date: string, ht: string, number: string, establishmentId = est) =>
  createInvoice(A.ctx, {
    establishmentId,
    supplierId: sup,
    invoiceNumber: number,
    invoiceDate: date,
    lines: [
      {
        label: "Légumes",
        category: "food",
        quantity: "1",
        unit: "pièce",
        unitPriceHt: ht,
        vatRate: "5.5",
        trackPrice: false,
      },
    ],
  });

describe("Clôture mensuelle des périodes (FIN-004)", () => {
  it("clôture : instantané des chiffres, mois en cours refusé, double clôture refusée, droits", async () => {
    await invoice("2026-09-10", "1000.00", "F-1");
    await expect(closePeriod(A.ctx, { establishmentId: est, month: "2026-12", today: TODAY })).rejects.toBeInstanceOf(
      PeriodCloseError,
    );
    const staff: AccessContext = { ...A.ctx, role: "staff" };
    await expect(closePeriod(staff, { establishmentId: est, month: "2026-09", today: TODAY })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    const r = await closePeriod(A.ctx, {
      establishmentId: est,
      month: "2026-09",
      note: "Chiffres envoyés au cabinet",
      today: TODAY,
    });
    expect(r.snapshot.chargesHt).not.toBeNull();
    expect(r.snapshot.costOfGoods).toBe("1000.00");
    expect(r.changeSincePrevious).toBeNull();
    await expect(closePeriod(A.ctx, { establishmentId: est, month: "2026-09", today: TODAY })).rejects.toBeInstanceOf(
      PeriodCloseError,
    );
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "period.close"), eq(schema.auditLog.entityId, `${est}:2026-09`)));
    expect(audit!.establishmentId).toBe(est);
  });

  it("écritures datées dans le mois clos refusées (factures, charges, planning, absences, contrats), l'autre établissement et les autres mois restent ouverts", async () => {
    await expect(invoice("2026-09-28", "4000.00", "F-late")).rejects.toBeInstanceOf(PurchaseError);
    await expect(invoice("2026-09-28", "4000.00", "F-late")).rejects.toThrow(/Septembre 2026 est clôturé/);
    await expect(
      createExpense(A.ctx, {
        establishmentId: est,
        category: "rent",
        label: "Loyer",
        periodStart: "2026-09-01",
        periodEnd: "2026-09-30",
        amountHt: "2000",
        vatRate: "20",
        dataStatus: "real_unvalidated",
      }),
    ).rejects.toBeInstanceOf(PeriodClosedError);
    // Charge récurrente commencée avant la clôture : ses occurrences tomberaient dans septembre.
    await expect(
      createExpense(A.ctx, {
        establishmentId: est,
        category: "rent",
        label: "Loyer",
        periodStart: "2026-08-01",
        periodEnd: "2026-08-31",
        amountHt: "2000",
        vatRate: "20",
        dataStatus: "real_unvalidated",
        recurrence: "monthly",
      }),
    ).rejects.toBeInstanceOf(PeriodClosedError);
    const [energy] = await db
      .select()
      .from(schema.expenseEntries)
      .where(eq(schema.expenseEntries.label, "Électricité"));
    await expect(deleteExpense(A.ctx, { id: energy!.id, reason: "doublon" })).rejects.toBeInstanceOf(PeriodClosedError);
    await expect(
      createShift(A.ctx, {
        establishmentId: est,
        employeeId: cook,
        date: "2026-09-15",
        startTime: "09:00",
        endTime: "15:00",
      }),
    ).rejects.toBeInstanceOf(PlanningError);
    await expect(
      setAbsence(A.ctx, { employeeId: cook, date: "2026-09-29", until: "2026-10-02", kind: "maladie" }),
    ).rejects.toBeInstanceOf(PlanningError);
    await expect(
      addContract(A.ctx, cook, {
        kind: "cdi",
        startDate: "2026-09-20",
        position: "Cuisinière",
        weeklyHours: "35",
        hourlyRateGross: "14",
        amendsId: (
          await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, cook))
        )[0]!.id,
      } as never),
    ).rejects.toBeInstanceOf(TeamError);
    // Octobre et l'autre établissement : ouverts.
    await invoice("2026-10-02", "100.00", "F-oct");
    await invoice("2026-09-28", "50.00", "F-est2", est2);
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: cook,
      date: "2026-10-05",
      startTime: "09:00",
      endTime: "15:00",
    });
  });

  it("réouverture motivée, puis nouvelle clôture : l'écart avec l'instantané précédent est chiffré et journalisé", async () => {
    await expect(reopenPeriod(A.ctx, { establishmentId: est, month: "2026-09", reason: "" })).rejects.toBeInstanceOf(
      PeriodCloseError,
    );
    await reopenPeriod(A.ctx, {
      establishmentId: est,
      month: "2026-09",
      reason: "Facture de septembre reçue en décembre",
    });
    const [re] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "period.reopen"));
    expect(re!.reason).toBe("Facture de septembre reçue en décembre");
    await invoice("2026-09-28", "4000.00", "F-late");
    const r = await closePeriod(A.ctx, { establishmentId: est, month: "2026-09", today: TODAY });
    expect(r.changeSincePrevious!.costOfGoods).toBe("4000.00");
    // Sans ventes, le résultat est « Donnée manquante » des deux côtés : pas d'écart inventé.
    expect(r.changeSincePrevious!.operatingResult).toBeNull();
  });

  it("écran : écart entre l'instantané et le calcul du jour quand une donnée arrive sans passer par ALTAIR", async () => {
    // Écriture directe (comme une synchronisation officielle) : le mois clos change, l'écart est montré, jamais masqué.
    const [inv] = await db
      .select()
      .from(schema.purchaseInvoices)
      .where(eq(schema.purchaseInvoices.invoiceNumber, "F-1"));
    await db
      .update(schema.purchaseInvoices)
      .set({ cancelledAt: new Date(), cancelledBy: A.userId, cancellationReason: "test" })
      .where(eq(schema.purchaseInvoices.id, inv!.id));
    const o = await periodCloseOverview(A.ctx, [est], TODAY);
    const sep = o.closed.find((c) => c.month === "2026-09")!;
    expect(sep.changed).toBe(true);
    expect(sep.drift.costOfGoods).toBe("-1000.00");
    expect(o.open.some((m) => m.month === "2026-09")).toBe(false);
    expect(o.open.some((m) => m.month === "2026-11")).toBe(true);
    // Un an plus tard, le mois reste fermé : il doit rester visible pour être rouvert (C19-102).
    const later = await periodCloseOverview(A.ctx, [est], "2027-12-02");
    expect(later.closed.some((c) => c.month === "2026-09")).toBe(false);
    expect(later.older).toContainEqual({ establishmentId: est, month: "2026-09" });
  });
});

describe("Réouverture, verrou RH et nouvelle clôture", () => {
  it("l'écart reste chiffré après un verrou posé puis levé dans RH (C19-330) ; une seule réouverture au journal (C19-331)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Verrou RH SAS" });
    const id = (await createEstablishment(A.ctx, { companyId: co.id, name: "Verrou RH" })).id;
    const mois = { establishmentId: id, month: "2026-09" };
    const achat = (amountHt: string) =>
      createExpense(A.ctx, {
        establishmentId: id,
        category: "food",
        label: "Marchandises",
        periodStart: "2026-09-10",
        periodEnd: "2026-09-10",
        amountHt,
        vatRate: "5.5",
        dataStatus: "real_unvalidated",
      });
    await achat("100");
    await closePeriod(A.ctx, { ...mois, today: TODAY });
    const essais = await Promise.allSettled(
      [1, 2].map(() => reopenPeriod(A.ctx, { ...mois, reason: "Facture oubliée" })),
    );
    expect(essais.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    const journal = await db
      .select({ id: schema.auditLog.id })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "period.reopen"), eq(schema.auditLog.entityId, `${id}:2026-09`)));
    expect(journal).toHaveLength(1);
    await achat("40");
    await lockRhMonth(A.ctx, { ...mois, today: TODAY });
    await unlockRhMonth(A.ctx, { ...mois, reason: "Verrou posé trop tôt" });
    const r = await closePeriod(A.ctx, { ...mois, today: TODAY });
    expect(r.changeSincePrevious!.costOfGoods).toBe("40.00");
  });
});

describe("Ventes pas toutes reçues avant la clôture (C19-137)", () => {
  it("le mois dont la fin manque est signalé, pas les mois complets ni sans caisse", async () => {
    const co = await createCompany(A.ctx, { legalName: "Fin manquante SAS" });
    const id = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fin manquante" })).id;
    const days: string[] = [];
    for (let d = "2026-08-01"; d <= "2026-11-20"; d = addDays(d, 1))
      if (d < "2026-08-10" || d > "2026-08-14") days.push(d);
    await importSalesFile(A.ctx, {
      establishmentId: id,
      fileName: "ventes.csv",
      content: [
        "date;reference;categorie;montant_ttc;taux_tva;couverts",
        ...days.map((d, i) => `${d};R${i};Cuisine;110,00;10;5`),
      ].join("\n"),
      today: TODAY,
    });
    const o = await periodCloseOverview(A.ctx, [id], TODAY);
    const gap = (m: string) => o.open.find((x) => x.month === m)!.salesGap;
    expect(gap("2026-11")).toContain("Dernière vente reçue le 20/11/2026, 10 jours");
    expect(gap("2026-10")).toBeNull();
    expect(gap("2026-08")).toBe("Aucune vente du 10/08/2026 au 14/08/2026, 5 jours d'ouverture.");
    expect(gap("2026-07")).toBeNull();
  });
});

describe("Factures d'achat pas toutes arrivées avant la clôture (C19-233)", () => {
  it("le mois sans ses achats est signalé, pas les mois habituels ; même alerte que Mon argent sur Résultat", async () => {
    const co = await createCompany(A.ctx, { legalName: "Achats en retard SAS" });
    const id = (await createEstablishment(A.ctx, { companyId: co.id, name: "Achats en retard" })).id;
    const none = (await createEstablishment(A.ctx, { companyId: co.id, name: "Sans achats" })).id;
    const months = ["2025-11", "2026-08", "2026-09", "2026-10", "2026-11"];
    for (const e of [id, none])
      await importSalesFile(A.ctx, {
        establishmentId: e,
        fileName: "ventes.csv",
        content: [
          "date;reference;categorie;montant_ttc;taux_tva;couverts",
          ...months.map((m) => `${m}-10;T${m};Cuisine;1100,00;10;5`),
        ].join("\n"),
        today: TODAY,
      });
    // 300 € d'achats pour 1 000 € de ventes, sauf novembre 2026 : 20 €. Octobre n'en a aucun.
    for (const [m, amountHt] of [
      ["2025-11", "300"],
      ["2026-08", "300"],
      ["2026-09", "300"],
      ["2026-11", "20"],
    ] as const)
      await createExpense(A.ctx, {
        establishmentId: id,
        category: "food",
        label: "Marchandises",
        periodStart: `${m}-10`,
        periodEnd: `${m}-10`,
        amountHt,
        vatRate: "5.5",
        dataStatus: "real_unvalidated",
      });
    const o = await periodCloseOverview(A.ctx, [id, none], TODAY);
    const short = o.open.filter((x) => x.purchasesShort);
    expect(short).toEqual([
      expect.objectContaining({ establishmentId: id, month: "2026-11" }),
      expect.objectContaining({ establishmentId: id, month: "2026-10" }),
    ]);
    // Lecture sans les salaires (tour 46) : mêmes mois signalés qu'avec tout le résultat.
    const an = { from: "2025-12-01", to: "2026-11-30" };
    const mois = ["2026-08", "2026-09", "2026-10", "2026-11"].map((m) => monthBounds(m));
    const complet = await loadOperatingInputs(A.ctx, [id], an);
    const leger = await loadOperatingInputs(A.ctx, [id], an, undefined, { sansSalaires: true });
    expect(await monthsShortOfPurchases(complet, [id], mois)).toEqual(["2026-10", "2026-11"]);
    expect(await monthsShortOfPurchases(leger, [id], mois)).toEqual(["2026-10", "2026-11"]);
    const nov = { from: "2026-11-01", to: "2026-11-30" };
    const gap = await yearPurchasesGap(A.ctx, [id], nov, await getOperatingResult(A.ctx, [id], nov));
    expect(gap).toEqual({ currentPct: "2.0", usualPct: "30.0", missingHt: "280.00" });
    const sep = { from: "2026-09-01", to: "2026-09-30" };
    expect(await yearPurchasesGap(A.ctx, [id], sep, await getOperatingResult(A.ctx, [id], sep))).toBeNull();
  });
});

describe("Mois clos : chemins d'écriture indirects (FIN-004, revue d'intégration)", () => {
  it("pointages : saisie manuelle, annulation et validation d'un pointage de septembre refusées", async () => {
    await expect(
      addManualEvent(A.ctx, { employeeId: cook, kind: "in", day: "2026-09-10", time: "09:00", reason: "Badge oublié" }),
    ).rejects.toThrow(ClockError);
    await expect(
      addManualEvent(A.ctx, { employeeId: cook, kind: "in", day: "2026-09-10", time: "09:00", reason: "Badge oublié" }),
    ).rejects.toThrow(/clôturé/);
    const base = {
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: cook,
      kind: "in",
      at: new Date("2026-09-11T07:00:00Z"),
      day: "2026-09-11",
      createdBy: A.userId,
    };
    const [ok] = await db
      .insert(schema.clockEvents)
      .values({ ...base, source: "borne", status: "ok" })
      .returning();
    const [pending] = await db
      .insert(schema.clockEvents)
      .values({ ...base, source: "hors_ligne", status: "a_valider" })
      .returning();
    await expect(cancelEvent(A.ctx, ok!.id, "Erreur de badge")).rejects.toThrow(/clôturé/);
    await expect(approveEvent(A.ctx, pending!.id)).rejects.toThrow(/clôturé/);
  });

  it("publication d'une semaine qui touche septembre refusée (elle décide si les heures prévues comptent)", async () => {
    await expect(setWeekPublished(A.ctx, est, "2026-09-30", true)).rejects.toBeInstanceOf(PlanningError);
    await expect(setWeekPublished(A.ctx, est, "2026-09-30", false)).rejects.toThrow(/clôturé/);
  });

  it("annulation d'une décision de rapprochement Pennylane datée dans le mois clos refusée", async () => {
    const [inv] = await db
      .select()
      .from(schema.purchaseInvoices)
      .where(eq(schema.purchaseInvoices.invoiceNumber, "F-1"));
    const [rec] = await db
      .insert(schema.pennylaneRecords)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: "pl-sep-1",
        number: "PL-1",
        date: "2026-09-10",
        amount: "1055.00",
      })
      .returning();
    await db.insert(schema.pennylaneMatchDecisions).values({
      organizationId: A.org.id,
      establishmentId: est,
      pennylaneRecordId: rec!.id,
      purchaseInvoiceId: inv!.id,
      decision: "distinct",
      decidedBy: A.userId,
    });
    await expect(undoPennylaneMatch(A.ctx, rec!.id)).rejects.toBeInstanceOf(PennylaneMatchError);
    await expect(undoPennylaneMatch(A.ctx, rec!.id)).rejects.toThrow(/clôturé/);
  });

  it("décision de double comptage d'une charge de septembre refusée", async () => {
    const [energy] = await db
      .select()
      .from(schema.expenseEntries)
      .where(eq(schema.expenseEntries.label, "Électricité"));
    await expect(setDoubleCountDecision(A.ctx, { id: energy!.id, decision: "keep" })).rejects.toBeInstanceOf(
      PeriodClosedError,
    );
  });

  it("stock : une écriture d'octobre dans l'intervalle d'inventaires qui commence en septembre est refusée, après l'inventaire suivant elle passe", async () => {
    const inv = (countDate: string) => ({
      organizationId: A.org.id,
      establishmentId: est,
      countDate,
      status: "validated",
      totalValue: "500.00",
      createdBy: A.userId,
      validatedBy: A.userId,
      validatedAt: new Date(),
    });
    // Table en ajout seul : ces inventaires restent (dernier test qui lit le coût des marchandises de cet établissement).
    // Inventaire d'ouverture au 31/08 : septembre est chiffré par la chaîne d'inventaires.
    await db.insert(schema.inventories).values([inv("2026-08-31"), inv("2026-09-25"), inv("2026-10-20")]);
    await expect(invoice("2026-10-05", "300.00", "F-oct-2")).rejects.toThrow(/entre deux inventaires/);
    await expect(createInventory(A.ctx, { establishmentId: est, countDate: "2026-10-10" })).rejects.toBeInstanceOf(
      StockError,
    );
    const [oct] = await db
      .select()
      .from(schema.purchaseInvoices)
      .where(eq(schema.purchaseInvoices.invoiceNumber, "F-oct"));
    await expect(cancelInvoice(A.ctx, { id: oct!.id, reason: "Doublon de saisie" })).rejects.toBeInstanceOf(
      PurchaseError,
    );
    // Après le dernier inventaire validé, seuls les jours à partir de la facture bougent : octobre est ouvert.
    await invoice("2026-10-25", "300.00", "F-oct-3");
    // Achat hors coût des marchandises (énergie) dans le même intervalle : seul son jour compte, octobre est ouvert.
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F-oct-energie",
      invoiceDate: "2026-10-05",
      lines: [
        {
          label: "Gaz",
          category: "energy",
          quantity: "1",
          unit: "pièce",
          unitPriceHt: "80.00",
          vatRate: "20",
          trackPrice: false,
        },
      ],
    });
    // Rapprochement Pennylane d'une pièce dans l'intervalle (relecture d'intégration) : même garde qu'une facture ALTAIR.
    const [rec] = await db
      .insert(schema.pennylaneRecords)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: "pl-oct-1",
        number: "PL-OCT",
        date: "2026-10-05",
        amount: "300.00",
      })
      .returning();
    await expect(
      decidePennylaneMatch(A.ctx, { recordId: rec!.id, purchaseInvoiceId: oct!.id, decision: "distinct" }),
    ).rejects.toThrow(/entre deux inventaires/);
    // Pièce hors marchandises (entretien, catégorie rangée par correspondance) : seul son jour compte, octobre est ouvert.
    await db.insert(schema.pennylaneCategoryMappings).values({
      organizationId: A.org.id,
      categoryKey: "entretien materiel",
      label: "Entretien matériel",
      target: "cleaning_maintenance",
      updatedBy: A.userId,
    });
    const [maint] = await db
      .insert(schema.pennylaneRecords)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: "pl-oct-2",
        number: "PL-OCT-2",
        date: "2026-10-06",
        amount: "480.00",
        categories: [{ id: "c-ent", label: "Entretien matériel", weight: null, groupId: null }],
      })
      .returning();
    await decidePennylaneMatch(A.ctx, { recordId: maint!.id, purchaseInvoiceId: oct!.id, decision: "distinct" });
  });

  it("C19-244 : premier inventaire en cours de mois clos, l'intervalle qui en part est protégé lui aussi", async () => {
    const co = (await db.select().from(schema.companies).where(eq(schema.companies.organizationId, A.org.id)))[0]!;
    const est3 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Neuf" })).id;
    await db.insert(schema.inventories).values({
      organizationId: A.org.id,
      establishmentId: est3,
      countDate: "2026-11-15",
      status: "validated",
      totalValue: "600.00",
      createdBy: A.userId,
      validatedBy: A.userId,
      validatedAt: new Date(),
    });
    await closePeriod(A.ctx, { establishmentId: est3, month: "2026-11", today: TODAY });
    // Après ce premier inventaire, l'achat de décembre ne change que son jour ; un inventaire recalcule novembre dès le 16.
    await invoice("2026-12-02", "150.00", "F-neuf-0", est3);
    await expect(createInventory(A.ctx, { establishmentId: est3, countDate: "2026-12-20" })).rejects.toThrow(
      /Novembre 2026 est clôturé/,
    );
    await db.insert(schema.inventories).values({
      organizationId: A.org.id,
      establishmentId: est3,
      countDate: "2026-12-07",
      status: "validated",
      totalValue: "650.00",
      createdBy: A.userId,
      validatedBy: A.userId,
      validatedAt: new Date(),
    });
    await expect(invoice("2026-12-03", "200.00", "F-neuf-1", est3)).rejects.toThrow(/Novembre 2026 est clôturé/);
    await invoice("2026-12-08", "200.00", "F-neuf-2", est3);
  });

  it("sans inventaire après un mois clos, les achats du mois suivant restent possibles ; un nouvel inventaire, lui, est refusé", async () => {
    // Autre établissement : inventaire le 31/10, aucun ensuite, novembre clôturé.
    await db.insert(schema.inventories).values({
      organizationId: A.org.id,
      establishmentId: est2,
      countDate: "2026-10-31",
      status: "validated",
      totalValue: "800.00",
      createdBy: A.userId,
      validatedBy: A.userId,
      validatedAt: new Date(),
    });
    await createShift(A.ctx, {
      establishmentId: est2,
      employeeId: cook,
      date: "2026-12-01",
      startTime: "09:00",
      endTime: "15:00",
    }).catch(() => null);
    await setWeekPublished(A.ctx, est2, "2026-11-30", true);
    await closePeriod(A.ctx, { establishmentId: est2, month: "2026-11", today: TODAY });
    await invoice("2026-12-01", "500.00", "F-dec-1", est2);
    const [dec] = await db
      .select()
      .from(schema.purchaseInvoices)
      .where(eq(schema.purchaseInvoices.invoiceNumber, "F-dec-1"));
    await cancelInvoice(A.ctx, { id: dec!.id, reason: "Erreur de saisie" });
    await expect(createInventory(A.ctx, { establishmentId: est2, countDate: "2026-12-01" })).rejects.toThrow(
      /Novembre 2026 est clôturé/,
    );
    // Semaine à cheval, déjà publiée : la republier (après un changement de décembre) est permis ; la retirer ne l'est pas.
    await setWeekPublished(A.ctx, est2, "2026-11-30", true);
    await expect(setWeekPublished(A.ctx, est2, "2026-11-30", false)).rejects.toThrow(/clôturé/);
  });

  it("contrat : un salarié rattaché à l'autre établissement mais planifié en septembre ici ne peut pas avoir d'avenant sur septembre", async () => {
    const moved = (
      await createEmployee(A.ctx, {
        establishmentId: est2,
        team: "Salle",
        firstName: "Marc",
        birthName: "Exemple",
        email: "marc@exemple.test",
        phone: "0600000001",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    await db.insert(schema.shifts).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: moved,
      team: "Salle",
      date: "2026-09-12",
      startTime: "11:00",
      endTime: "15:00",
      createdBy: A.userId,
    });
    const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, moved));
    await expect(
      addContract(A.ctx, moved, {
        kind: "cdi",
        startDate: "2026-09-01",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "14",
        amendsId: c!.id,
        retroReason: "Revalorisation",
      } as never),
    ).rejects.toThrow(/clôturé/);
  });
});

describe("Avenant rétroactif (FIN-013)", () => {
  it("motif obligatoire, effet chiffré sur la masse salariale déjà écoulée, journalisé", async () => {
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
    const day = addDays(today, -3);
    const shift = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: cook,
      date: day,
      startTime: "09:00",
      endTime: "15:00",
    });
    await validateShift(A.ctx, shift.id, {});
    const current = (
      await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, cook))
    ).find((c) => !c.endDate)!;
    const amend = {
      kind: "cdi",
      startDate: addDays(today, -10),
      position: "Cuisinière",
      weeklyHours: "35",
      hourlyRateGross: "14",
      amendsId: current.id,
    };
    await expect(addContract(A.ctx, cook, amend as never)).rejects.toThrow(/motif/);
    const row = await addContract(A.ctx, cook, {
      ...amend,
      retroReason: "Revalorisation négociée le mois dernier",
    } as never);
    expect(row.retroImpact).toMatchObject({
      from: addDays(today, -10),
      to: addDays(today, -1),
      weeks: 2,
      grossDelta: "6.60",
    }); // 6 h × 1 € × 1,10 (congés payés)
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "contract.amend"), eq(schema.auditLog.entityId, row.id)));
    expect(audit!.reason).toBe("Revalorisation négociée le mois dernier");
    expect((audit!.after as { retroImpact: { grossDelta: string } }).retroImpact.grossDelta).toBe("6.60");
    // Avenant à venir : ni motif ni calcul.
    const next = await addContract(A.ctx, cook, {
      kind: "cdi",
      startDate: addDays(today, 30),
      position: "Cuisinière",
      weeklyHours: "35",
      hourlyRateGross: "15",
      amendsId: row.id,
    } as never);
    expect(next.retroImpact).toBeNull();
  });
});

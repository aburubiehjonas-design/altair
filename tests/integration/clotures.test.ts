import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createExpense, deleteExpense } from "@/lib/services/expenses";
import { createInvoice, createSupplier, PurchaseError } from "@/lib/services/purchases";
import { createEmployee, addContract, TeamError } from "@/lib/services/team";
import { createShift, PlanningError, setAbsence, validateShift } from "@/lib/services/planning";
import { addDays } from "@/lib/finance";
import { PeriodCloseError, PeriodClosedError, closePeriod, periodCloseOverview, reopenPeriod } from "@/lib/services/period-close";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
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
  cook = (await createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName: "Lina", birthName: "Exemple", email: "lina@exemple.test", phone: "0600000000",
    contract: { kind: "cdi", startDate: "2026-01-01", position: "Cuisinière", weeklyHours: "35", hourlyRateGross: "13" } })).id;
  await createExpense(A.ctx, { establishmentId: est, category: "energy", label: "Électricité", periodStart: "2026-09-01", periodEnd: "2026-09-30", amountHt: "400", vatRate: "20", dataStatus: "real_unvalidated" });
});
afterAll(async () => { await pool.end(); });

const invoice = (date: string, ht: string, number: string, establishmentId = est) => createInvoice(A.ctx, { establishmentId, supplierId: sup, invoiceNumber: number, invoiceDate: date,
  lines: [{ label: "Légumes", category: "food", quantity: "1", unit: "pièce", unitPriceHt: ht, vatRate: "5.5", trackPrice: false }] });

describe("Clôture mensuelle des périodes (FIN-004)", () => {
  it("clôture : instantané des chiffres, mois en cours refusé, double clôture refusée, droits", async () => {
    await invoice("2026-09-10", "1000.00", "F-1");
    await expect(closePeriod(A.ctx, { establishmentId: est, month: "2026-12", today: TODAY })).rejects.toBeInstanceOf(PeriodCloseError);
    const staff: AccessContext = { ...A.ctx, role: "staff" };
    await expect(closePeriod(staff, { establishmentId: est, month: "2026-09", today: TODAY })).rejects.toBeInstanceOf(PermissionDeniedError);
    const r = await closePeriod(A.ctx, { establishmentId: est, month: "2026-09", note: "Chiffres envoyés au cabinet", today: TODAY });
    expect(r.snapshot.chargesHt).not.toBeNull();
    expect(r.snapshot.costOfGoods).toBe("1000.00");
    expect(r.changeSincePrevious).toBeNull();
    await expect(closePeriod(A.ctx, { establishmentId: est, month: "2026-09", today: TODAY })).rejects.toBeInstanceOf(PeriodCloseError);
    const [audit] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "period.close"), eq(schema.auditLog.entityId, `${est}:2026-09`)));
    expect(audit!.establishmentId).toBe(est);
  });

  it("écritures datées dans le mois clos refusées (factures, charges, planning, absences, contrats), l'autre établissement et les autres mois restent ouverts", async () => {
    await expect(invoice("2026-09-28", "4000.00", "F-late")).rejects.toBeInstanceOf(PurchaseError);
    await expect(invoice("2026-09-28", "4000.00", "F-late")).rejects.toThrow(/Septembre 2026 est clôturé/);
    await expect(createExpense(A.ctx, { establishmentId: est, category: "rent", label: "Loyer", periodStart: "2026-09-01", periodEnd: "2026-09-30", amountHt: "2000", vatRate: "20", dataStatus: "real_unvalidated" }))
      .rejects.toBeInstanceOf(PeriodClosedError);
    // Charge récurrente commencée avant la clôture : ses occurrences tomberaient dans septembre.
    await expect(createExpense(A.ctx, { establishmentId: est, category: "rent", label: "Loyer", periodStart: "2026-08-01", periodEnd: "2026-08-31", amountHt: "2000", vatRate: "20", dataStatus: "real_unvalidated", recurrence: "monthly" }))
      .rejects.toBeInstanceOf(PeriodClosedError);
    const [energy] = await db.select().from(schema.expenseEntries).where(eq(schema.expenseEntries.label, "Électricité"));
    await expect(deleteExpense(A.ctx, { id: energy!.id, reason: "doublon" })).rejects.toBeInstanceOf(PeriodClosedError);
    await expect(createShift(A.ctx, { establishmentId: est, employeeId: cook, date: "2026-09-15", startTime: "09:00", endTime: "15:00" })).rejects.toBeInstanceOf(PlanningError);
    await expect(setAbsence(A.ctx, { employeeId: cook, date: "2026-09-29", until: "2026-10-02", kind: "maladie" })).rejects.toBeInstanceOf(PlanningError);
    await expect(addContract(A.ctx, cook, { kind: "cdi", startDate: "2026-09-20", position: "Cuisinière", weeklyHours: "35", hourlyRateGross: "14",
      amendsId: (await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, cook)))[0]!.id } as never)).rejects.toBeInstanceOf(TeamError);
    // Octobre et l'autre établissement : ouverts.
    await invoice("2026-10-02", "100.00", "F-oct");
    await invoice("2026-09-28", "50.00", "F-est2", est2);
    await createShift(A.ctx, { establishmentId: est, employeeId: cook, date: "2026-10-05", startTime: "09:00", endTime: "15:00" });
  });

  it("réouverture motivée, puis nouvelle clôture : l'écart avec l'instantané précédent est chiffré et journalisé", async () => {
    await expect(reopenPeriod(A.ctx, { establishmentId: est, month: "2026-09", reason: "" })).rejects.toBeInstanceOf(PeriodCloseError);
    await reopenPeriod(A.ctx, { establishmentId: est, month: "2026-09", reason: "Facture de septembre reçue en décembre" });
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
    const [inv] = await db.select().from(schema.purchaseInvoices).where(eq(schema.purchaseInvoices.invoiceNumber, "F-1"));
    await db.update(schema.purchaseInvoices).set({ cancelledAt: new Date(), cancelledBy: A.userId, cancellationReason: "test" }).where(eq(schema.purchaseInvoices.id, inv!.id));
    const o = await periodCloseOverview(A.ctx, [est], TODAY);
    const sep = o.closed.find((c) => c.month === "2026-09")!;
    expect(sep.changed).toBe(true);
    expect(sep.drift.costOfGoods).toBe("-1000.00");
    expect(o.open.some((m) => m.month === "2026-09")).toBe(false);
    expect(o.open.some((m) => m.month === "2026-11")).toBe(true);
  });
});

describe("Avenant rétroactif (FIN-013)", () => {
  it("motif obligatoire, effet chiffré sur la masse salariale déjà écoulée, journalisé", async () => {
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
    const day = addDays(today, -3);
    const shift = await createShift(A.ctx, { establishmentId: est, employeeId: cook, date: day, startTime: "09:00", endTime: "15:00" });
    await validateShift(A.ctx, shift.id, {});
    const current = (await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, cook))).find((c) => !c.endDate)!;
    const amend = { kind: "cdi", startDate: addDays(today, -10), position: "Cuisinière", weeklyHours: "35", hourlyRateGross: "14", amendsId: current.id };
    await expect(addContract(A.ctx, cook, amend as never)).rejects.toThrow(/motif/);
    const row = await addContract(A.ctx, cook, { ...amend, retroReason: "Revalorisation négociée le mois dernier" } as never);
    expect(row.retroImpact).toMatchObject({ from: addDays(today, -10), to: addDays(today, -1), weeks: 2, grossDelta: "6.00" });
    const [audit] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "contract.amend"), eq(schema.auditLog.entityId, row.id)));
    expect(audit!.reason).toBe("Revalorisation négociée le mois dernier");
    expect((audit!.after as { retroImpact: { grossDelta: string } }).retroImpact.grossDelta).toBe("6.00");
    // Avenant à venir : ni motif ni calcul.
    const next = await addContract(A.ctx, cook, { kind: "cdi", startDate: addDays(today, 30), position: "Cuisinière", weeklyHours: "35", hourlyRateGross: "15", amendsId: row.id } as never);
    expect(next.retroImpact).toBeNull();
  });
});

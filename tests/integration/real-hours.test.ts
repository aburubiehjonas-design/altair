import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { importSalesFile } from "@/lib/services/sales";
import { PlanningError, createShift, deleteShift, setWeekBudget, unvalidateShift, updateShift, validateDay, validateShift, weekPerformance } from "@/lib/services/planning";
import { and, eq } from "drizzle-orm";
import type { AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, emp2: string, s1: string, s2: string;
const MON = "2026-11-23";
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Heures");
  const co = await createCompany(A.ctx, { legalName: "Heures SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Heures Paris" })).id;
  emp = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Eva", birthName: "Exemple", contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveuse", weeklyHours: "35", hourlyRateGross: "12" } })).id;
  emp2 = (await createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName: "Max", birthName: "Fictif", contract: { kind: "cdi", startDate: "2026-01-01", position: "Commis", weeklyHours: "35", hourlyRateGross: "15" } })).id;
  s1 = (await createShift(A.ctx, { establishmentId: est, employeeId: emp, date: MON, startTime: "11:00", endTime: "15:00" })).id;
  s2 = (await createShift(A.ctx, { establishmentId: est, employeeId: emp2, date: MON, startTime: "10:00", endTime: "15:00", breakMinutes: 30 })).id;
  const csv = ["date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement", `${MON};T1;Cuisine;1100,00;10;40;CB`].join("\n");
  const r = await importSalesFile(A.ctx, { establishmentId: est, fileName: "v.csv", content: csv, today: "2026-11-28" });
  expect(r.ok).toBe(true);
});
afterAll(async () => { await pool.end(); });

describe("Heures réelles et budget", () => {
  it("avant validation : ratios sur les heures planifiées", async () => {
    const p = await weekPerformance(A.ctx, est, MON);
    const d = p.days[0]!;
    expect(d.plannedMinutes).toBe(510);
    expect(d.realMinutes).toBeNull();
    expect(d.salesHt!.toFixed(2)).toBe("1000.00");
    expect(d.plannedCost!.toFixed(2)).toBe("115.50"); // 4 h × 12 + 4 h 30 × 15
    expect(d.productivity!.toFixed(2)).toBe("117.65"); // 1000 / 8,5 h
    expect(d.costPct!.toString()).toBe("11.6");
    expect(p.days[1]!.salesHt).toBeNull();
  });

  it("valide avec heures réelles, repas, absence ; refuse le futur", async () => {
    // V2 §5 : des heures différentes du planning (sans pointage) demandent un motif, inscrit au journal des corrections.
    await expect(validateShift(A.ctx, s1, { actualStart: "11:00", actualEnd: "16:00", meals: "1" })).rejects.toThrow(/motif/);
    await validateShift(A.ctx, s1, { actualStart: "11:00", actualEnd: "16:00", meals: "1", reason: "Fermeture retardée, groupe" });
    // « Pas venu » sans aucun pointage : motif factuel automatique.
    await validateShift(A.ctx, s2, { noShow: "on" });
    const adj = await db.select().from(schema.shiftTimeAdjustments).where(eq(schema.shiftTimeAdjustments.organizationId, A.org.id));
    expect(adj.map((a) => [a.field, a.oldSource, a.oldValue, a.newValue]).sort()).toEqual([["end", "prevu", "15:00", "16:00"], ["no_show", "prevu", "présent", "absent"]]);
    expect(adj.find((a) => a.field === "end")!.reason).toBe("Fermeture retardée, groupe");
    // Le planning prévu d'origine reste intact.
    const [orig] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, s1));
    expect([orig!.startTime, orig!.endTime, orig!.actualEnd]).toEqual(["11:00", "15:00", "16:00"]);
    const p = await weekPerformance(A.ctx, est, MON);
    const d = p.days[0]!;
    expect(d.realMinutes).toBe(300);
    expect(d.allValidated).toBe(true);
    expect(d.realCost!.toFixed(2)).toBe("60.00");
    expect(d.productivity!.toFixed(2)).toBe("200.00");
    expect(d.costPct!.toString()).toBe("6");
    expect(p.totals.meals).toBe(1);
    const future = (await createShift(A.ctx, { establishmentId: est, employeeId: emp, date: "2027-01-04", startTime: "11:00", endTime: "15:00" })).id;
    await expect(validateShift(A.ctx, future, {})).rejects.toThrow(PlanningError);
    await expect(validateShift(A.ctx, s1, { actualStart: "11:00", actualEnd: "12:00", actualBreakMinutes: "90", reason: "Correction de l'heure de départ" })).rejects.toThrow(/pause/i);
    await expect(validateShift(as("chef"), s1, {})).rejects.toThrow();
  });

  it("validation de la journée, annulation, budget de la semaine", async () => {
    await unvalidateShift(A.ctx, s2, "Absence finalement justifiée");
    expect(await validateDay(A.ctx, est, MON, { mealsPerShift: 1 })).toBe(1);
    const p = await weekPerformance(A.ctx, est, MON);
    expect(p.days[0]!.realMinutes).toBe(300 + 270);
    await setWeekBudget(A.ctx, est, "2026-11-25", { salesForecastHt: "5 000", hoursBudget: "40" });
    const q = await weekPerformance(A.ctx, est, MON);
    expect(q.forecast.salesHt!.toFixed(2)).toBe("5000.00");
    expect(q.forecast.hoursMinutes).toBe(2400);
    expect(q.forecast.productivity!.toFixed(2)).toBe("125.00");
    await expect(setWeekBudget(A.ctx, est, MON, { salesForecastHt: "abc" })).rejects.toThrow();
  });

  it("sans droit sur les ventes : CA en donnée manquante", async () => {
    const p = await weekPerformance(as("chef"), est, MON);
    expect(p.canSales).toBe(false);
    expect(p.days[0]!.salesHt).toBeNull();
    expect(p.days[0]!.productivity).toBeNull();
  });
});

describe("FIN-005 : un shift validé ne bouge pas en silence", () => {
  it("modification et suppression refusées, correction et annulation motivées et journalisées", async () => {
    const id = (await createShift(A.ctx, { establishmentId: est, employeeId: emp, date: "2026-11-24", startTime: "11:00", endTime: "15:00" })).id;
    await validateShift(A.ctx, id, { actualStart: "11:00", actualEnd: "15:00" });
    await expect(updateShift(A.ctx, id, { establishmentId: est, employeeId: emp, date: "2026-11-24", startTime: "09:00", endTime: "15:00" })).rejects.toThrow(/validé.*motif obligatoire/);
    await expect(deleteShift(A.ctx, id)).rejects.toThrow(/validé.*motif obligatoire/);
    await expect(validateShift(A.ctx, id, { actualStart: "11:00", actualEnd: "16:00" })).rejects.toThrow(/Motif obligatoire/);
    await validateShift(A.ctx, id, { actualStart: "11:00", actualEnd: "16:00", reason: "Départ réel à 16 h, vu au registre" });
    await expect(unvalidateShift(A.ctx, id, "  ")).rejects.toThrow(/Motif obligatoire/);
    await unvalidateShift(A.ctx, id, "Erreur de salarié sur la ligne");
    await expect(unvalidateShift(A.ctx, id, "Deuxième annulation")).rejects.toThrow(/pas validé/);
    const logs = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityId, id), eq(schema.auditLog.organizationId, A.ctx.organizationId)));
    const by = (a: string) => logs.find((l) => l.action === a);
    expect(by("shift.validation_corrected")?.after).toMatchObject({ actualEnd: "16:00", reason: "Départ réel à 16 h, vu au registre" });
    expect(by("shift.unvalidate")?.after).toEqual({ reason: "Erreur de salarié sur la ligne" });
    expect(by("shift.unvalidate")?.before).toMatchObject({ actualEnd: "16:00" });
    // Une fois la validation annulée, le shift redevient modifiable.
    await deleteShift(A.ctx, id);
  });
});

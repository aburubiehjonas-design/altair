import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { importSalesFile } from "@/lib/services/finance/sales";
import { PlanningError } from "@/lib/services/team/planning-commun";
import { createShift, deleteShift, updateShift } from "@/lib/services/team/planning";
import {
  setWeekBudget,
  unvalidateShift,
  validateDay,
  validateShift,
  weekPerformance,
} from "@/lib/services/team/planning-validation";
import { and, eq } from "drizzle-orm";
import type { AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { lockRhMonth, unlockRhMonth } from "@/lib/services/team/rh-lock";
import { todayParis } from "@/lib/services/team/employee-commun";
import { addDays } from "@/lib/team/planning";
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
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Eva",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
  emp2 = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Max",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Commis", weeklyHours: "35", hourlyRateGross: "15" },
    })
  ).id;
  s1 = (
    await createShift(A.ctx, { establishmentId: est, employeeId: emp, date: MON, startTime: "11:00", endTime: "15:00" })
  ).id;
  s2 = (
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: emp2,
      date: MON,
      startTime: "10:00",
      endTime: "15:00",
      breakMinutes: 30,
    })
  ).id;
  const csv = [
    "date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement",
    `${MON};T1;Cuisine;1100,00;10;40;CB`,
  ].join("\n");
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "v.csv",
    content: csv,
    today: "2026-11-28",
  });
  expect(r.ok).toBe(true);
});
afterAll(async () => {
  await pool.end();
});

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
    await validateShift(A.ctx, s1, { actualStart: "11:00", actualEnd: "16:00", meals: "1" });
    await validateShift(A.ctx, s2, { noShow: "on" });
    const p = await weekPerformance(A.ctx, est, MON);
    const d = p.days[0]!;
    expect(d.realMinutes).toBe(300);
    expect(d.allValidated).toBe(true);
    expect(d.realCost!.toFixed(2)).toBe("60.00");
    expect(d.productivity!.toFixed(2)).toBe("200.00");
    expect(d.costPct!.toString()).toBe("6");
    expect(p.totals.meals).toBe(1);
    const future = (
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: emp,
        date: addDays(todayParis(), 30),
        startTime: "11:00",
        endTime: "15:00",
      })
    ).id;
    await expect(validateShift(A.ctx, future, {})).rejects.toThrow(PlanningError);
    await expect(
      validateShift(A.ctx, s1, {
        actualStart: "11:00",
        actualEnd: "12:00",
        actualBreakMinutes: "90",
        reason: "Correction de l'heure de départ",
      }),
    ).rejects.toThrow(/pause/i);
    await expect(validateShift(as("chef"), s1, {})).rejects.toThrow();
  });

  it("validation de la journée, annulation, budget de la semaine", async () => {
    await unvalidateShift(A.ctx, s2, "Absence finalement justifiée");
    expect(await validateDay(A.ctx, est, MON, { mealsPerShift: 1 })).toBe(1);
    const p = await weekPerformance(A.ctx, est, MON);
    expect(p.days[0]!.realMinutes).toBe(300 + 270);
    // Audit ChatGPT PEO-02 : un salarié qui a pointé ne se valide pas « tel que prévu ».
    const TUE = "2026-11-24";
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: emp,
      date: TUE,
      startTime: "11:00",
      endTime: "15:00",
    });
    await db.insert(schema.clockEvents).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: emp,
      kind: "in",
      at: new Date(`${TUE}T11:20:00+01:00`),
      day: TUE,
      source: "manuel",
      status: "ok",
      createdBy: A.ctx.userId,
    });
    expect(await validateDay(A.ctx, est, TUE)).toBe(0);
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

describe("FIN-005 : un shift validé se modifie directement, jamais en silence", () => {
  it("modification directe (heures réelles suivies, journal), correction et annulation motivées et journalisées", async () => {
    const id = (
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: emp,
        date: "2026-11-24",
        startTime: "11:00",
        endTime: "15:00",
      })
    ).id;
    await validateShift(A.ctx, id, { actualStart: "11:00", actualEnd: "15:00" });
    // v0.242 (choix du porteur) : modifiable directement ; les nouveaux horaires deviennent les heures réelles, il reste validé.
    const upd = await updateShift(A.ctx, id, {
      establishmentId: est,
      employeeId: emp,
      date: "2026-11-24",
      startTime: "09:00",
      endTime: "15:00",
    });
    expect(upd).toMatchObject({ startTime: "09:00", actualStart: "09:00", actualEnd: "15:00" });
    expect(upd.validatedAt).not.toBeNull();
    await expect(validateShift(A.ctx, id, { actualStart: "11:00", actualEnd: "16:00" })).rejects.toThrow(
      /Motif obligatoire/,
    );
    await validateShift(A.ctx, id, {
      actualStart: "11:00",
      actualEnd: "16:00",
      reason: "Départ réel à 16 h, vu au registre",
    });
    await expect(unvalidateShift(A.ctx, id, "  ")).rejects.toThrow(/Motif obligatoire/);
    await unvalidateShift(A.ctx, id, "Erreur de salarié sur la ligne");
    await expect(unvalidateShift(A.ctx, id, "Deuxième annulation")).rejects.toThrow(/pas validé/);
    const logs = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, id), eq(schema.auditLog.organizationId, A.ctx.organizationId)));
    const by = (a: string) => logs.find((l) => l.action === a);
    expect(by("shift.validation_corrected")?.after).toMatchObject({
      actualEnd: "16:00",
      reason: "Départ réel à 16 h, vu au registre",
    });
    expect(by("shift.unvalidate")?.after).toEqual({ reason: "Erreur de salarié sur la ligne" });
    expect(by("shift.unvalidate")?.before).toMatchObject({ actualEnd: "16:00" });
    expect(by("shift.update_validated")?.before).toMatchObject({ actualStart: "11:00" });
    expect(by("shift.update_validated")?.after).toMatchObject({ actualStart: "09:00" });
    // Suppression directe d'un shift validé : tracée comme telle.
    const v2 = (
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: emp,
        date: "2026-11-25",
        startTime: "11:00",
        endTime: "15:00",
      })
    ).id;
    await validateShift(A.ctx, v2, {});
    await deleteShift(A.ctx, v2);
    const [del] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, v2), eq(schema.auditLog.action, "shift.delete_validated")));
    expect(del?.before).toMatchObject({ actualStart: "11:00" });
    await deleteShift(A.ctx, id);
  });
});

describe("v0.633.1 : « Dévalider » depuis la petite fenêtre (demande de Jonas du 19/12)", () => {
  it("sans motif : heures réelles effacées, repas prévus gardés, journal ; mois verrouillé refusé", async () => {
    const id = (
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: emp,
        date: "2026-11-26",
        startTime: "07:00",
        endTime: "17:00",
        breakMinutes: "30",
        meals: "1",
      })
    ).id;
    await validateShift(A.ctx, id, { actualStart: "07:00", actualEnd: "17:00", actualBreakMinutes: "30", meals: "1" });
    await expect(unvalidateShift(as("staff"), id, null)).rejects.toThrow();
    await unvalidateShift(A.ctx, id, null);
    const [row] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, id));
    expect(row).toMatchObject({ validatedAt: null, actualStart: null, actualEnd: null, meals: 1 });
    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, id), eq(schema.auditLog.action, "shift.unvalidate")));
    expect(log?.after).toEqual({ quick: true });
    expect(log?.before).toMatchObject({ actualStart: "07:00" });
    await expect(unvalidateShift(A.ctx, id, null)).rejects.toThrow(/pas validé/);

    // Mois verrouillé (RH › Fin de mois) : la validation ne s'annule plus.
    const oct = (
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: emp,
        date: "2026-10-14",
        startTime: "07:00",
        endTime: "12:00",
      })
    ).id;
    await validateShift(A.ctx, oct, {});
    await lockRhMonth(A.ctx, { establishmentId: est, month: "2026-10", today: "2026-12-19" });
    await expect(unvalidateShift(A.ctx, oct, null)).rejects.toThrow();
    const [still] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, oct));
    expect(still?.validatedAt).not.toBeNull();
    await unlockRhMonth(A.ctx, { establishmentId: est, month: "2026-10", reason: "Fin du test v0.633.1" });
  });
});

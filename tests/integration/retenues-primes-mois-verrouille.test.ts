/** Audit 360°, chantier 02, tour 13 (C02-052 à C02-055) : saisies, acomptes et primes dans la paie du mois. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { moveAbsences, removeAbsence, setAbsence } from "@/lib/services/team/planning-absences";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { validateShift } from "@/lib/services/team/planning-validation";
import {
  addCoverage,
  addTransport,
  deleteTransport,
  endCoverage,
  endTransport,
  listCoverages,
  listTransport,
} from "@/lib/services/team/employee-file";
import { monthCloseView } from "@/lib/services/finance/month-close";
import { lockRhMonth } from "@/lib/services/team/rh-lock";
import { createPayrollBonus, deletePayrollBonus } from "@/lib/services/team/payroll-bonuses";
import {
  createDeduction,
  decideAdvance,
  deleteDeduction,
  endDeduction,
  listAdvances,
  monthDeductions,
} from "@/lib/services/team/payroll-deductions";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, autre: string, tom: string, lea: string;
const total = async (month: string, id = tom) => (await monthDeductions(A.ctx, [est], month)).get(id);
const saisie = (monthFrom: string, monthTo?: string) =>
  createDeduction(A.ctx, {
    establishmentId: est,
    employeeId: tom,
    kind: "saisie",
    monthFrom,
    monthTo,
    amount: "152,40",
    creditor: "Trésor public",
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Retenues");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Retenues SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Retenues Paris" })).id;
  autre = (await createEstablishment(A.ctx, { companyId: co.id, name: "Retenues Lyon" })).id;
  const person = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
  tom = await person("Tom");
  lea = await person("Léa");
});
afterAll(async () => {
  await pool.end();
});

describe("saisie sur salaire : arrêter sans effacer le passé (C02-052)", () => {
  it("les mois déjà retenus restent, les suivants ne sont plus retenus", async () => {
    const s = await saisie("2026-08");
    await expect(endDeduction(B.ctx, s.id, "2026-09")).rejects.toThrow(/introuvable/);
    await expect(endDeduction({ ...A.ctx, role: "manager" }, s.id, "2026-09")).rejects.toThrow(PermissionDeniedError);
    await expect(endDeduction(A.ctx, s.id, "2026-07")).rejects.toThrow(/précède le début/);
    await endDeduction(A.ctx, s.id, "2026-09");
    expect((await total("2026-08"))?.saisie).toBe(15240n);
    expect((await total("2026-09"))?.saisie).toBe(15240n);
    expect(await total("2026-10")).toBeUndefined();
    // On n'allonge pas une saisie avec ce geste.
    await expect(endDeduction(A.ctx, s.id, "2026-12")).rejects.toThrow(/s'arrête déjà en septembre 2026/);
    const log = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "payroll.saisie.end"));
    expect(log).toHaveLength(1);
    await deleteDeduction(A.ctx, s.id);
  });
});

describe("acompte saisi par la direction (C02-056)", () => {
  it("déjà remis : « versé » avec sa date ; sans date : à verser", async () => {
    const base = { establishmentId: est, employeeId: tom, kind: "acompte", monthFrom: "2026-10" } as const;
    const paid = await createDeduction(A.ctx, { ...base, amount: "100", paidOn: "2026-10-15" });
    const due = await createDeduction(A.ctx, { ...base, amount: "80", paidOn: "" });
    await expect(createDeduction(A.ctx, { ...base, amount: "60", paidOn: "2026-02-31" })).rejects.toThrow();
    const ids = async (filter: "acceptes" | "verses") =>
      (await listAdvances(A.ctx, est, { filter })).rows.map((r) => r.d.id);
    expect(await ids("verses")).toEqual([paid.id]);
    expect(await ids("acceptes")).toEqual([due.id]);
  });
});

describe("export du mois", () => {
  it("un salarié muté sans heure ici garde sa prime et son acompte (C02-054)", async () => {
    const nina = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Nina",
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    await createPayrollBonus(A.ctx, {
      establishmentId: est,
      employeeId: nina,
      date: "2026-10-02",
      label: "Prime",
      amountGross: "90",
    });
    await createDeduction(A.ctx, {
      establishmentId: est,
      employeeId: nina,
      kind: "acompte",
      monthFrom: "2026-10",
      amount: "40",
    });
    await db.update(schema.employees).set({ establishmentId: autre }).where(eq(schema.employees.id, nina));
    const row = (await monthCloseView(A.ctx, est, "2026-10")).rows.find((r) => r.employeeId === nina);
    expect(row?.name).toBe("Nina Fictif");
    expect(row?.values.primes).toMatch(/^90,00 €/);
    expect(row?.values.acompte).toBe("40,00 €");
  });

  it("un salarié prêté n'a son transport et sa mutuelle que dans son restaurant (C02-055, C02-193)", async () => {
    await addTransport(A.ctx, lea, { kind: "transports_publics", monthlyAmount: "43,15", startDate: "2026-01-01" });
    await addCoverage(A.ctx, lea, {
      kind: "adhesion",
      insurer: "Mutuelle fictive",
      employerShare: "25,50",
      employeeShare: "18,20",
      startDate: "2026-01-05",
    });
    const s = await createShift(A.ctx, {
      establishmentId: autre,
      employeeId: lea,
      date: "2026-10-06",
      startTime: "10:00",
      endTime: "15:00",
    });
    await validateShift(A.ctx, s.id, {});
    const at = async (e: string) =>
      (await monthCloseView(A.ctx, e, "2026-10")).rows.find((r) => r.employeeId === lea)!.values;
    expect((await at(est)).transport).toContain("43,15");
    expect((await at(est)).mutuelle).toContain("18,20");
    expect((await at(autre)).transport).toBe("");
    expect((await at(autre)).mutuelle).toBe("");
  });
});

describe("mois verrouillé (C02-053)", () => {
  it("acomptes, saisies et primes du mois ne changent plus ; les mois suivants restent libres", async () => {
    const s = await saisie("2026-11");
    const adv = await createDeduction(A.ctx, {
      establishmentId: est,
      employeeId: tom,
      kind: "acompte",
      monthFrom: "2026-11",
      amount: "50",
    });
    const prime = { establishmentId: est, employeeId: tom, label: "Prime", amountGross: "30" };
    const p = await createPayrollBonus(A.ctx, { ...prime, date: "2026-11-10" });
    const [ask] = await db
      .insert(schema.payrollDeductions)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: tom,
        kind: "acompte",
        monthFrom: "2026-11",
        monthTo: "2026-11",
        amount: "20",
      })
      .returning();
    await lockRhMonth(A.ctx, { establishmentId: est, month: "2026-11", today: "2026-12-20" });
    const closed = /Novembre 2026 est clôturé/;
    await expect(saisie("2026-10", "2026-12")).rejects.toThrow(closed);
    await expect(deleteDeduction(A.ctx, s.id)).rejects.toThrow(closed);
    await expect(deleteDeduction(A.ctx, adv.id)).rejects.toThrow(closed);
    await expect(decideAdvance(A.ctx, ask!.id, true)).rejects.toThrow(closed);
    await expect(createPayrollBonus(A.ctx, { ...prime, date: "2026-11-30" })).rejects.toThrow(closed);
    await expect(deletePayrollBonus(A.ctx, { id: p.id, reason: "erreur" })).rejects.toThrow(closed);
    // Refuser une demande ne change pas la paie, et la saisie s'arrête après le mois verrouillé.
    await decideAdvance(A.ctx, ask!.id, false);
    await endDeduction(A.ctx, s.id, "2026-11");
    expect((await total("2026-11"))?.saisie).toBe(15240n);
    expect((await total("2026-12"))?.saisie).toBeUndefined();
    await createPayrollBonus(A.ctx, { ...prime, date: "2026-12-01" });
  });
});

describe("absence d'un salarié prêté (C02-057, C02-058)", () => {
  const monday = "2027-01-11";
  const status = async (e: string) => (await getWeek(A.ctx, e, monday)).status;
  const publish = () =>
    db.transaction(async (tx) => {
      const W = schema.planningWeeks;
      for (const e of [est, autre]) {
        await tx.delete(W).where(and(eq(W.establishmentId, e), eq(W.weekStart, monday)));
        await tx
          .insert(W)
          .values({ organizationId: A.org.id, establishmentId: e, weekStart: monday, publishedAt: new Date() });
      }
    });

  it("le planning du restaurant qui l'attend passe à « modifié »", async () => {
    await createShift(A.ctx, {
      establishmentId: autre,
      employeeId: lea,
      date: "2027-01-13",
      startTime: "10:00",
      endTime: "15:00",
    });
    await publish();
    // Un jour sans service là-bas : son planning ne bouge pas.
    await setAbsence(A.ctx, { employeeId: lea, date: "2027-01-12", kind: "maladie" });
    expect([await status(est), await status(autre)]).toEqual(["modifie", "publie"]);
    const A1 = schema.planningAbsences;
    const [abs] = await db
      .select()
      .from(A1)
      .where(and(eq(A1.employeeId, lea), eq(A1.date, "2027-01-12")));
    await moveAbsences(A.ctx, [abs!.id], { dayOffset: 1 });
    expect(await status(autre)).toBe("modifie");
    await publish();
    const [moved] = await db
      .select()
      .from(A1)
      .where(and(eq(A1.employeeId, lea), eq(A1.date, "2027-01-13")));
    await removeAbsence(A.ctx, moved!.id);
    expect([await status(est), await status(autre)]).toEqual(["modifie", "modifie"]);
  });

  it("mois verrouillé dans le restaurant qui l'emploie : l'absence n'y retire pas d'heures en silence", async () => {
    await createShift(A.ctx, {
      establishmentId: autre,
      employeeId: lea,
      date: "2026-10-20",
      startTime: "10:00",
      endTime: "15:00",
    });
    await lockRhMonth(A.ctx, { establishmentId: autre, month: "2026-10", today: "2026-12-20" });
    await expect(setAbsence(A.ctx, { employeeId: lea, date: "2026-10-20", kind: "maladie" })).rejects.toThrow(
      /Octobre 2026 est clôturé/,
    );
  });

  it("les alertes de durée ne comptent pas le service d'un absent, qui reste signalé", async () => {
    // Six jours de 9 h : 54 h, au-delà de 48 h. Absent le samedi : 45 h.
    for (let i = 0; i < 6; i++)
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: tom,
        date: `2027-01-${11 + i}`,
        startTime: "09:00",
        endTime: "18:00",
        breakMinutes: 0,
      });
    const messages = async () =>
      (await getWeek(A.ctx, est, monday)).alerts.filter((a) => a.employeeId === tom).map((a) => a.message);
    expect((await messages()).join()).toContain("48 h maximum par semaine");
    await setAbsence(A.ctx, { employeeId: tom, date: "2027-01-16", kind: "maladie" });
    const after = (await messages()).join();
    expect(after).not.toContain("48 h maximum par semaine");
    expect(after).not.toContain("jour de repos dans la semaine");
    expect(after).toContain("malgré");
  });
});

describe("arrêter une indemnité de transport ou une mutuelle (C02-070, C02-071)", () => {
  let lieu: string;
  beforeAll(async () => {
    const co = await createCompany(A.ctx, { legalName: "Transport SAS" });
    lieu = (await createEstablishment(A.ctx, { companyId: co.id, name: "Transport Nice" })).id;
  });
  const person = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: lieu,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
  const cell = async (month: string, id: string, key: "transport" | "mutuelle") =>
    (await monthCloseView(A.ctx, lieu, month)).rows.find((r) => r.employeeId === id)?.values[key] ?? "";

  it("les mois passés restent dans l'export, les suivants n'ont plus l'indemnité", async () => {
    const ugo = await person("Ugo");
    const t = await addTransport(A.ctx, ugo, {
      kind: "transports_publics",
      monthlyAmount: "44,20",
      startDate: "2026-01-01",
    });
    await expect(endTransport(B.ctx, t.id, "2026-06-30")).rejects.toThrow(/introuvable/);
    await expect(endTransport({ ...A.ctx, role: "staff" }, t.id, "2026-06-30")).rejects.toThrow(PermissionDeniedError);
    await expect(endTransport(A.ctx, t.id, "2025-12-31")).rejects.toThrow(/précède la date de début/);
    await expect(endTransport(A.ctx, t.id, "2026-06-31")).rejects.toThrow(/invalide/);
    await endTransport(A.ctx, t.id, "2026-06-30");
    expect(await cell("2026-06", ugo, "transport")).toContain("44,20");
    expect(await cell("2026-07", ugo, "transport")).toBe("");
    await expect(endTransport(A.ctx, t.id, "2026-08-31")).rejects.toThrow(/s'arrête déjà le 30\/06\/2026/);
  });

  it("une mutuelle arrêtée garde ses mois passés", async () => {
    const zoe = await person("Zoé");
    const c = await addCoverage(A.ctx, zoe, {
      kind: "adhesion",
      insurer: "Mutuelle fictive",
      employerShare: "25,50",
      startDate: "2026-01-05",
    });
    await expect(endCoverage(B.ctx, c.id, "2026-05-31")).rejects.toThrow(/introuvable/);
    await endCoverage(A.ctx, c.id, "2026-05-31");
    expect((await listCoverages(A.ctx, zoe))[0]!.endDate).toBe("2026-05-31");
    expect(await cell("2026-05", zoe, "mutuelle")).toBe("Adhésion");
    expect(await cell("2026-06", zoe, "mutuelle")).not.toBe("Adhésion");
  });

  it("un mois verrouillé garde son indemnité ; l'arrêt après ce mois reste possible", async () => {
    const lou = await person("Lou");
    const t = await addTransport(A.ctx, lou, {
      kind: "transports_publics",
      monthlyAmount: "44,20",
      startDate: "2026-02-01",
    });
    await db.insert(schema.periodCloses).values({
      organizationId: A.org.id,
      establishmentId: lieu,
      month: "2026-03",
      snapshot: {},
      closedBy: A.ctx.userId,
    } as never);
    await expect(deleteTransport(A.ctx, t.id)).rejects.toThrow(/clôturé/);
    await expect(endTransport(A.ctx, t.id, "2026-02-28")).rejects.toThrow(/clôturé/);
    await expect(
      addTransport(A.ctx, lou, { kind: "carburant", monthlyAmount: "10", startDate: "2026-03-01" }),
    ).rejects.toThrow(/clôturé/);
    await endTransport(A.ctx, t.id, "2026-03-31");
    expect((await listTransport(A.ctx, lou))[0]!.endDate).toBe("2026-03-31");
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { validateShift } from "@/lib/services/team/planning-validation";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, updateShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import {
  inMyCalendar,
  myCalendarShifts,
  myPlanningWeek,
  publishedWeek,
} from "@/lib/services/team/employee-mon-planning";
import { runPlanningNotices, sendWeekNotice } from "@/lib/services/team/planning-notices";
import { myCounters, myMonthHours, myWeekMinutes } from "@/lib/services/team/my-counters";
import { setHourBank } from "@/lib/services/team/hour-bank";
import { loadAccessContext } from "@/lib/services/core/access";
import type { AccessContext } from "@/lib/auth/permissions";
import { addDays, mondayOf } from "@/lib/team/planning";
import { db, pool, schema } from "@/lib/db/pool";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Lot RH E (v0.395) : heures, compteurs et alerte de planning modifié côté salarié.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const ids: Record<string, string> = {};
const shiftIds: Record<string, string> = {};
const contract = {
  kind: "cdi" as const,
  startDate: "2026-01-01",
  position: "Serveur",
  weeklyHours: "35",
  hourlyRateGross: "12",
};
const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
// Semaine prochaine : pas terminée, donc suivie par l'alerte.
const MON = addDays(mondayOf(today), 7);

async function ctxOf(employeeId: string): Promise<AccessContext> {
  const [e] = await db
    .select({ userId: schema.employees.userId })
    .from(schema.employees)
    .where(eq(schema.employees.id, employeeId));
  return (await loadAccessContext(e!.userId!, A.org.id))!;
}
const planningNotifs = async (employeeId: string) => {
  const [e] = await db
    .select({ userId: schema.employees.userId })
    .from(schema.employees)
    .where(eq(schema.employees.id, employeeId));
  return db
    .select()
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.organizationId, A.org.id),
        eq(schema.notifications.userId, e!.userId!),
        eq(schema.notifications.kind, "planning"),
      ),
    );
};
const later = (min: number) => new Date(Date.now() + min * 60_000);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("MesHeures");
  const co = await createCompany(A.ctx, { legalName: "Heures SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Heures Paris" })).id;
  for (const [k, first, email] of [
    ["eva", "Eva", "eva.h@test.local"],
    ["leo", "Léo", "leo.h@test.local"],
  ] as const) {
    ids[k] = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: first,
        birthName: "Exemple",
        email,
        contract,
      })
    ).id;
    await grantEmployeeAccess(A.ctx, ids[k]!, undefined, ["planning"], "soleil75-paris");
  }
  shiftIds.eva = (
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: ids.eva!,
      date: MON,
      startTime: "10:00",
      endTime: "15:00",
      team: "Salle",
    })
  ).id;
  shiftIds.leo = (
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: ids.leo!,
      date: addDays(MON, 1),
      startTime: "18:00",
      endTime: "23:00",
      team: "Salle",
    })
  ).id;
  await setWeekPublished(A.ctx, est, MON, true);
});
afterAll(async () => {
  await pool.end();
});

describe("Alerte « mes horaires ont changé » (v0.395)", () => {
  it("à la publication, la version envoyée est gardée ; rien n'est signalé comme modifié", async () => {
    const notices = await db
      .select()
      .from(schema.planningNotices)
      .where(eq(schema.planningNotices.organizationId, A.org.id));
    expect(notices).toHaveLength(2);
    expect(notices.find((n) => n.employeeId === ids.eva)!.lines).toEqual([{ date: MON, text: "10:00 – 15:00" }]);
    expect((await myPlanningWeek(await ctxOf(ids.eva!), MON)).myChange).toBeNull();
    expect(await planningNotifs(ids.eva!)).toHaveLength(1);
  });

  it("modification d'une semaine publiée : seul le salarié concerné est prévenu, une fois, 10 min après la dernière modification", async () => {
    await updateShift(A.ctx, shiftIds.eva!, {
      establishmentId: est,
      employeeId: ids.eva!,
      date: MON,
      startTime: "11:00",
      endTime: "16:00",
      team: "Salle",
    });
    // Changement visible tout de suite dans son appli, avant l'alerte.
    const w = await myPlanningWeek(await ctxOf(ids.eva!), MON);
    expect(w.myChange?.days).toEqual([MON]);
    expect(await runPlanningNotices(new Date())).toMatchObject({ notified: 0 });
    // Accès arrêté entre-temps : l'alerte attend la reprise au lieu d'être notée comme partie (C16-161).
    await accesArrete(A.org.id, true);
    expect(await runPlanningNotices(later(11))).toMatchObject({ notified: 0 });
    await accesArrete(A.org.id, false);
    expect(await runPlanningNotices(later(11))).toMatchObject({ notified: 1 });
    const evaN = await planningNotifs(ids.eva!);
    expect(evaN).toHaveLength(2);
    expect(evaN.some((n) => n.title.startsWith("Planning modifié") && /Jours? changés?/.test(n.body ?? ""))).toBe(true);
    expect(await planningNotifs(ids.leo!)).toHaveLength(1);
    // Deuxième passe : rien de nouveau.
    expect(await runPlanningNotices(later(30))).toMatchObject({ notified: 0 });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "planning.change_notice")));
    expect(audit).toHaveLength(1);
  });

  it("modifier puis revenir en arrière : aucune alerte", async () => {
    await updateShift(A.ctx, shiftIds.leo!, {
      establishmentId: est,
      employeeId: ids.leo!,
      date: addDays(MON, 1),
      startTime: "19:00",
      endTime: "23:00",
      team: "Salle",
    });
    await updateShift(A.ctx, shiftIds.leo!, {
      establishmentId: est,
      employeeId: ids.leo!,
      date: addDays(MON, 1),
      startTime: "18:00",
      endTime: "23:00",
      team: "Salle",
    });
    expect(await runPlanningNotices(later(11))).toMatchObject({ notified: 0 });
    expect(await planningNotifs(ids.leo!)).toHaveLength(1);
  });

  it("republier : seuls les salariés dont les horaires ont changé reçoivent « modifié »", async () => {
    await updateShift(A.ctx, shiftIds.leo!, {
      establishmentId: est,
      employeeId: ids.leo!,
      date: addDays(MON, 1),
      startTime: "17:00",
      endTime: "23:00",
      team: "Salle",
    });
    await setWeekPublished(A.ctx, est, MON, true);
    expect(await planningNotifs(ids.leo!)).toHaveLength(2);
    expect(await planningNotifs(ids.eva!)).toHaveLength(2);
  });

  it("une semaine en échec n'empêche pas les autres d'être traitées, et l'échec est signalé", async () => {
    const FAR = addDays(MON, 35);
    const add = (date: string) =>
      createShift(A.ctx, {
        establishmentId: est,
        employeeId: ids.eva!,
        date,
        startTime: "10:00",
        endTime: "10:30",
        team: "Salle",
      });
    await add(addDays(FAR, 1));
    await setWeekPublished(A.ctx, est, FAR, true);
    await add(addDays(MON, 2));
    await add(addDays(FAR, 2));
    let calls = 0;
    const broken = new Proxy(db, {
      get(target, prop) {
        const value = Reflect.get(target, prop) as unknown;
        if (prop !== "transaction") return typeof value === "function" ? value.bind(target) : value;
        return (...args: Parameters<typeof db.transaction>) =>
          ++calls === 1 ? Promise.reject(new Error("base coupée")) : target.transaction(...args);
      },
    });
    await expect(runPlanningNotices(later(11), broken)).rejects.toThrow("base coupée");
    expect(calls).toBe(2);
    // Une seule semaine traitée ; la suivante l'est à la passe d'après.
    expect(await planningNotifs(ids.eva!)).toHaveLength(4);
    expect(await runPlanningNotices(later(11))).toMatchObject({ notified: 1 });
    await db.delete(schema.shifts).where(eq(schema.shifts.endTime, "10:30"));
  });

  it("congé posé sur un service resté au planning : le salarié voit son congé, sans service, heures ni événement d'agenda", async () => {
    const TUE = addDays(MON, 1);
    const leo = await ctxOf(ids.leo!);
    expect((await myPlanningWeek(leo, MON)).shifts).toHaveLength(1);
    expect((await myCalendarShifts(leo, MON)).shifts).toHaveLength(1);
    await setAbsence(A.ctx, { employeeId: ids.leo!, date: TUE, kind: "conge_paye" });
    const w = await myPlanningWeek(leo, MON);
    expect(w).toMatchObject({ shifts: [], minutes: 0, absences: [{ date: TUE, kind: "conge_paye" }] });
    expect(w.myChange?.days).toEqual([TUE]);
    expect((await myCalendarShifts(leo, MON)).shifts).toEqual([]);
    // Le responsable garde le service sous les yeux, à confier à quelqu'un d'autre.
    const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, shiftIds.leo!));
    expect(s).toBeTruthy();
    // La collègue lit « Absent », sans le service.
    const seen = (await publishedWeek(await ctxOf(ids.eva!), MON)).people.find((p) => p.id === ids.leo)!;
    expect(seen).toMatchObject({ shifts: [], absences: [{ date: TUE, kind: "absent" }] });
    // Venu quand même et validé par le responsable : ses heures reviennent.
    await db.update(schema.shifts).set({ validatedAt: new Date() }).where(eq(schema.shifts.id, shiftIds.leo!));
    expect((await myPlanningWeek(leo, MON)).shifts).toHaveLength(1);
    await db.update(schema.shifts).set({ validatedAt: null }).where(eq(schema.shifts.id, shiftIds.leo!));
    await db.delete(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, ids.leo!));
  });
});

describe("Agenda du téléphone : semaines du fichier", () => {
  it("la semaine en cours et les quatre suivantes, jamais une semaine passée", () => {
    const at = (n: number) => inMyCalendar(addDays("2026-12-21", 7 * n), "2026-12-27");
    expect([-1, 0, 4, 5].map(at)).toEqual([false, true, true, false]);
  });
});

describe("Mes heures : mois, bande d'heures, congés (v0.395)", () => {
  it("heures du mois : semaines publiées seulement, jamais un brouillon", async () => {
    const eva = await ctxOf(ids.eva!);
    // Semaine suivante non publiée : son shift n'est pas compté.
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: ids.eva!,
      date: addDays(MON, 7),
      startTime: "10:00",
      endTime: "20:00",
      team: "Salle",
    });
    const m = (await myMonthHours(eva, MON.slice(0, 7)))!;
    expect(m.total).toBe(300);
    expect(m.validated).toBe(0);
    expect(m.contractMonth).toBe(Math.round((35 * 60 * 52) / 12));
    expect(m.weeks.find((x) => x.monday === MON)).toMatchObject({ published: true, minutes: 300, contract: 2100 });
    if (addDays(MON, 7).slice(0, 7) === MON.slice(0, 7))
      expect(m.weeks.find((x) => x.monday === addDays(MON, 7))!.published).toBe(false);
    await expect(myMonthHours(eva, "2026-13")).rejects.toThrow();
  });

  it("heures du contrat : seulement les jours sous contrat (embauche, départ)", async () => {
    const eva = await ctxOf(ids.eva!);
    const C = schema.employeeContracts;
    const mine = eq(C.employeeId, ids.eva!);
    const month = async (ym: string) => {
      const m = (await myMonthHours(eva, ym))!;
      return [m.contractMonth, m.contractPartial, m.weeklyHours.length ? Number(m.weeklyHours.at(-1)) : null];
    };
    const plein = (h: number) => (h * 60 * 52) / 12;
    // Juin : 30 jours. Embauche le 21, 10 jours sous contrat.
    await db.update(C).set({ startDate: "2025-06-21", endDate: "2025-08-31" }).where(mine);
    expect(await month("2025-05")).toEqual([null, false, null]);
    expect(await month("2025-06")).toEqual([Math.round(plein(35) / 3), true, 35]);
    expect(await month("2025-07")).toEqual([Math.round(plein(35)), false, 35]);
    expect(await month("2025-09")).toEqual([null, false, null]);
    await db.update(C).set({ startDate: contract.startDate, endDate: null }).where(mine);
    expect(await month("2026-03")).toEqual([Math.round(plein(35)), false, 35]);
  });

  it("bande d'heures : absente si non activée, son compteur seul si activée ; congés disponibles", async () => {
    const eva = await ctxOf(ids.eva!);
    expect((await myCounters(eva, { today }))!.bank).toBeNull();
    await setHourBank(A.ctx, est, true);
    const c = (await myCounters(eva, { today: addDays(MON, 6) }))!;
    expect(c.bank).not.toBeNull();
    expect(JSON.stringify(c)).not.toContain("Léo");
    expect(c.leave?.cp.eligible).toBe(true);
  });
});

describe("Alertes de planning qui se remplacent (audit 360°, chantier 16)", () => {
  it("jours déjà passés corrigés après coup : la cloche seule ; un jour à venir : le téléphone aussi (tour 27)", async () => {
    const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, ids.eva!));
    const D = schema.notificationDeliveries;
    await db.insert(schema.pushSubscriptions).values({
      organizationId: A.org.id,
      userId: e!.userId!,
      endpoint: "https://fcm.googleapis.com/fcm/send/eva-passe",
      p256dh: "B".repeat(87),
      auth: "a".repeat(22),
    });
    const rang = async (days: string[]) => {
      await db.delete(D);
      await sendWeekNotice(db, A.org.id, e!, {
        monday: MON,
        lines: [],
        minutes: 60 * days.length,
        changed: true,
        changedDays: days,
        cfg: null,
      });
      const rows = await db.select().from(D);
      return [
        rows.filter((d) => d.channel === "in_app").length,
        rows.filter((d) => d.channel === "push" && d.status === "en_attente").length,
      ];
    };
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
    expect(await rang([addDays(today, -1)])).toEqual([1, 0]);
    expect(await rang([addDays(today, -1), today])).toEqual([1, 1]);
    await db.delete(schema.pushSubscriptions);
    await db
      .delete(schema.notifications)
      .where(eq(schema.notifications.title, `Planning modifié : semaine du ${MON.slice(8, 10)}/${MON.slice(5, 7)}`));
  });

  it("plusieurs modifications non lues : une seule alerte, avec tous les jours ; planning retiré : le salarié sans e-mail l'apprend", async () => {
    const mon = addDays(MON, 14);
    const unread = async () =>
      (await planningNotifs(ids.eva!)).filter((n) => !n.readAt && n.href === `/mon-planning?date=${mon}`);
    const mk = (i: number) =>
      createShift(A.ctx, {
        establishmentId: est,
        employeeId: ids.eva!,
        date: addDays(mon, i),
        startTime: "10:00",
        endTime: "15:00",
        team: "Salle",
      });
    await mk(0);
    await setWeekPublished(A.ctx, est, mon, true);
    await mk(1);
    await runPlanningNotices(later(11));
    await mk(3);
    await runPlanningNotices(later(11));
    const [one, ...rest] = await unread();
    expect(rest).toEqual([]);
    expect(one!.title).toMatch(/^Planning modifié : semaine du /);
    expect(one!.body).toMatch(/^Jours changés : mar\. [\d/]+ \(10:00 – 15:00\), jeu\. [\d/]+ \(10:00 – 15:00\)\. /);
    // Alerte lue : la suivante ne redit que le nouveau jour.
    await db.update(schema.notifications).set({ readAt: new Date() }).where(eq(schema.notifications.id, one!.id));
    await mk(4);
    await runPlanningNotices(later(11));
    expect((await unread()).map((n) => n.body)).toEqual([
      expect.stringMatching(/^Jour changé : ven\. [\d/]+ \(10:00 – 15:00\)\. /),
    ]);
    await db.update(schema.employees).set({ email: null }).where(eq(schema.employees.id, ids.eva!));
    await setWeekPublished(A.ctx, est, mon, false);
    expect((await unread()).map((n) => n.title)).toEqual([expect.stringMatching(/^Planning retiré : semaine du /)]);
    await setWeekPublished(A.ctx, est, mon, true);
    expect((await unread()).map((n) => n.title)).toEqual([expect.stringMatching(/^Planning publié : semaine du /)]);
    await setWeekPublished(A.ctx, est, mon, false);
    await db.update(schema.employees).set({ email: "eva.h@test.local" }).where(eq(schema.employees.id, ids.eva!));
  });

  it("total de la semaine : une absence constatée n'est pas comptée, comme dans Mes heures (tour 59)", async () => {
    const eva = await ctxOf(ids.eva!);
    const past = addDays(mondayOf(today), -28);
    const add = (n: number) =>
      createShift(A.ctx, {
        establishmentId: est,
        employeeId: ids.eva!,
        date: addDays(past, n),
        startTime: "10:00",
        endTime: "14:00",
        team: "Salle",
      });
    const absent = await add(0);
    await add(1);
    await setWeekPublished(A.ctx, est, past, true);
    await validateShift(A.ctx, absent.id, { noShow: true });
    expect((await myPlanningWeek(eva, past)).minutes).toBe(480);
    expect(await myWeekMinutes(eva, past)).toBe(240);
    // Mois déjà lu par la page : même réponse ; semaine à venir : seul le planning compte.
    expect(await myWeekMinutes(eva, past, { month: await myMonthHours(eva, past.slice(0, 7)) })).toBe(240);
    expect(await myWeekMinutes(eva, addDays(MON, 70))).toBeNull();
  });
});

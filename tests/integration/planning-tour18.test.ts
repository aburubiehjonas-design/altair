/** Audit 360°, tour 18 (C02-082 à C02-088) : gestes de la grille du planning qui perdaient ou inventaient une information. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { Permission } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, updateShift } from "@/lib/services/team/planning";
import { duplicateWeek, setWeekPublished, whoWorks } from "@/lib/services/team/planning-publication";
import { moveAbsences, setAbsence } from "@/lib/services/team/planning-absences";
import { cumulativeBalances } from "@/lib/services/team/planning-cumuls";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { moveShift } from "@/lib/services/team/planning-rapide";
import { suggestReplacements } from "@/lib/services/team/planning-remplacant";
import { validateDay, validateShift, weekPerformance } from "@/lib/services/team/planning-validation";
import { autoPlanningProposal } from "@/lib/services/team/auto-planning";
import { planningMonthTotals, planningRealStrip } from "@/lib/services/team/planning-strip";
import { addDays, mondayOf, shiftInstants } from "@/lib/team/planning";
import { loadAccessContext } from "@/lib/services/core/access";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { todayParis } from "@/lib/services/team/employee-commun";
import { createUser } from "@/lib/services/core/auth";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, tom: string, zoe: string;
const NEXT = addDays(mondayOf(todayParis()), 7);
const PAST = addDays(mondayOf(todayParis()), -14);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour 18");
  const co = await createCompany(A.ctx, { legalName: "Tour 18 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Tour 18 Paris" })).id;
  const add = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: addDays(PAST, -60),
          position: "Équipier",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
  tom = await add("Tom");
  zoe = await add("Zoé");
});
afterAll(async () => {
  await pool.end();
});

const shift = (date: string, x: Partial<Parameters<typeof createShift>[1]> = {}) =>
  createShift(A.ctx, {
    establishmentId: est,
    employeeId: tom,
    date,
    startTime: "10:00",
    endTime: "15:00",
    ...x,
  });
const read = async (id: string) => (await db.select().from(schema.shifts).where(eq(schema.shifts.id, id)))[0]!;

describe("repas prévus", () => {
  it("un shift copié garde ses repas", async () => {
    const s = await shift(PAST, { meals: 2 });
    const copy = await moveShift(A.ctx, s.id, { date: addDays(PAST, 1), copy: true });
    expect(copy.meals).toBe(2);
  });

  it("valider la journée garde les repas prévus et complète les autres", async () => {
    const day = addDays(PAST, 2);
    const planned = await shift(day, { meals: 2 });
    const none = await shift(day, { employeeId: zoe });
    expect(await validateDay(A.ctx, est, day, { mealsPerShift: 1 })).toBe(2);
    expect((await read(planned.id)).meals).toBe(2);
    expect((await read(none.id)).meals).toBe(1);
  });
});

describe("shift validé modifié", () => {
  const base = { establishmentId: "", employeeId: "", date: "", startTime: "10:00", endTime: "15:00" };

  it("une note seule ne remplace pas les heures réelles, de nouveaux horaires oui", async () => {
    const day = addDays(PAST, 3);
    const s = await shift(day);
    await validateShift(A.ctx, s.id, { actualStart: "10:00", actualEnd: "16:30", actualBreakMinutes: "20" });
    const input = { ...base, establishmentId: est, employeeId: tom, date: day };
    const noted = await updateShift(A.ctx, s.id, { ...input, note: "Resté pour la livraison" });
    expect(noted).toMatchObject({ actualStart: "10:00", actualEnd: "16:30", actualBreakMinutes: 20 });
    const retimed = await updateShift(A.ctx, s.id, { ...input, endTime: "17:00" });
    expect(retimed).toMatchObject({ actualStart: "10:00", actualEnd: "17:00", actualBreakMinutes: 0 });
  });

  it("déplacé à un jour à venir : plus validé, repas gardés", async () => {
    const s = await shift(addDays(PAST, 4), { meals: 1 });
    await validateShift(A.ctx, s.id, { meals: 1 });
    const moved = await moveShift(A.ctx, s.id, { date: addDays(NEXT, 4) });
    expect(moved).toMatchObject({ validatedAt: null, validatedBy: null, actualStart: null, actualEnd: null, meals: 1 });
  });

  it("« Pas venu » ne suit pas le shift donné à un collègue", async () => {
    const s = await shift(addDays(PAST, 5));
    await validateShift(A.ctx, s.id, { noShow: true });
    const given = await moveShift(A.ctx, s.id, { employeeId: zoe });
    expect(given).toMatchObject({ employeeId: zoe, noShow: false, validatedAt: null });
  });
});

describe("absences", () => {
  it("copier une semaine n'ajoute pas un service couvert par une demi-journée d'absence", async () => {
    const from = addDays(NEXT, 14),
      to = addDays(NEXT, 21);
    await shift(from);
    await shift(from, { startTime: "18:00", endTime: "23:00" });
    await setAbsence(A.ctx, { employeeId: tom, date: to, kind: "conge_paye", part: "matin" });
    expect(await duplicateWeek(A.ctx, est, from, to)).toMatchObject({ copied: 1, skipped: 1 });
    const rows = await db
      .select()
      .from(schema.shifts)
      .where(and(eq(schema.shifts.employeeId, tom), eq(schema.shifts.date, to)));
    expect(rows.map((r) => r.startTime)).toEqual(["18:00"]);
  });

  it("déplacer une absence dit laquelle elle remplace", async () => {
    const day = addDays(NEXT, 28);
    await setAbsence(A.ctx, { employeeId: zoe, date: day, kind: "conge_paye" });
    await setAbsence(A.ctx, { employeeId: zoe, date: addDays(day, 1), kind: "maladie" });
    const [cp] = await db
      .select()
      .from(schema.planningAbsences)
      .where(and(eq(schema.planningAbsences.employeeId, zoe), eq(schema.planningAbsences.date, day)));
    const r = await moveAbsences(A.ctx, [cp!.id], { dayOffset: 1 });
    expect(r.moved).toBe(1);
    expect(r.replaced).toEqual([{ date: addDays(day, 1), kind: "maladie", part: "journee" }]);
  });

  it("« Qui travaille » ne compte pas une personne absente", async () => {
    const day = addDays(NEXT, 35);
    await shift(day);
    await shift(day, { employeeId: zoe });
    await setAbsence(A.ctx, { employeeId: tom, date: day, kind: "maladie" });
    expect((await whoWorks(A.ctx, [est], day)).map((r) => r.s.employeeId)).toEqual([zoe]);
  });
});

describe("compteurs de la semaine", () => {
  it("cumul : la matinée d'absence n'est pas retirée des heures pointées le soir (C02-089)", async () => {
    const week = addDays(PAST, 7);
    const balance = async () => (await cumulativeBalances(A.ctx, est, week)).get(zoe)!.minutes;
    await shift(addDays(week, 1), { employeeId: zoe });
    const evening = await shift(addDays(week, 1), { employeeId: zoe, startTime: "18:00", endTime: "23:00" });
    await setAbsence(A.ctx, { employeeId: zoe, date: addDays(week, 1), kind: "maladie", part: "matin" });
    const planned = await balance();
    await db.insert(schema.clockEvents).values(
      (["in", "out"] as const).map((kind) => ({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        employeeId: zoe,
        kind,
        at: shiftInstants(evening.date, "18:00", "23:30")[kind === "in" ? "start" : "end"],
        day: evening.date,
        source: "borne",
        status: "ok",
        createdBy: A.ctx.userId,
      })),
    );
    // Prévu 5 h le soir, pointé 5 h 30.
    expect((await balance()) - planned).toBe(30);
  });

  it("semaine en cours : productivité et coût sur les seuls jours dont le CA est connu (C02-090)", async () => {
    const week = addDays(PAST, -7);
    for (const i of [0, 1, 2]) await shift(addDays(week, i));
    const csv = `date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement\n${week};T1;Cuisine;1100,00;10;40;CB`;
    const r = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "v.csv",
      content: csv,
      today: todayParis(),
    });
    expect(r.ok).toBe(true);
    const t = (await weekPerformance(A.ctx, est, week)).totals;
    expect(t.productivity!.toFixed(2)).toBe("200.00"); // 1 000 € HT ÷ 5 h, et non ÷ 15 h
    expect(t.costPct!.toString()).toBe("6.5"); // 5 h × 13 €
    // Un seul jour connu donnerait le taux d'une personne : rien sans la lecture de la paie.
    const chef = await weekPerformance(
      { ...A.ctx, role: "chef", permissions: new Set<Permission>(["team.view", "sales.view"]) },
      est,
      week,
    );
    expect(chef.laborSeen).toBe(false);
    expect(chef.totals.productivity!.toFixed(2)).toBe("200.00");
    expect(chef.totals.costPct).toBeNull();
  });
});

describe("vue Réel, planning proposé et remplaçant", () => {
  const real = (week: string, clocked: [string, number][] = []) =>
    planningRealStrip(A.ctx, est, week, {
      today: todayParis(),
      clocked: new Map(clocked.map(([k, minutes]) => [k, { minutes }])),
    });

  it("coupure validée à moitié : les heures pointées de la journée comptent (C02-091)", async () => {
    const day = addDays(PAST, -14);
    const midi = await shift(day);
    await shift(day, { startTime: "18:00", endTime: "23:00" });
    await validateShift(A.ctx, midi.id, {});
    expect((await real(day, [[`${tom}|${day}`, 610]])).days[0]!.plannedMinutes).toBe(610);
    // Sans pointage : seul le service validé est réel.
    expect((await real(day)).days[0]!.plannedMinutes).toBe(300);
  });

  it("jours de fermeture sans vente ni heure : la semaine garde son total (C02-092)", async () => {
    const week = addDays(PAST, -21);
    const s = await shift(week);
    await validateShift(A.ctx, s.id, {});
    const csv = `date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement\n${week};T2;Cuisine;1100,00;10;40;CB`;
    await importSalesFile(A.ctx, { establishmentId: est, fileName: "w.csv", content: csv, today: todayParis() });
    const r = await real(week);
    expect(r.week).toMatchObject({ budget: { value: "1000.00" }, productivity: "200.00" });
    // Un jour travaillé sans vente connue : le total reste une donnée manquante.
    const t = await shift(addDays(week, 1));
    await validateShift(A.ctx, t.id, {});
    expect((await real(week)).week.productivity).toBeNull();
  });

  it("objectifs au mois : les jours de fermeture ne vident pas le total réel (C02-092)", async () => {
    const [e] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, est));
    const est2 = (await createEstablishment(A.ctx, { companyId: e!.companyId, name: "Tour 18 bis" })).id;
    const s = await createShift(A.ctx, {
      establishmentId: est2,
      employeeId: zoe,
      date: addDays(PAST, 3),
      startTime: "18:00",
      endTime: "23:00",
    });
    await validateShift(A.ctx, s.id, {});
    const csv = `date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement\n${s.date};M1;Cuisine;1100,00;10;40;CB`;
    await importSalesFile(A.ctx, { establishmentId: est2, fileName: "m.csv", content: csv, today: todayParis() });
    const t = await planningMonthTotals(A.ctx, est2, PAST, { mode: "reel", today: todayParis() });
    expect(t.cell).toMatchObject({ budget: { value: "1000.00" }, plannedMinutes: 300, productivity: "200.00" });
  });

  it("le shift d'une personne absente ne couvre pas le besoin et ne fatigue pas un remplaçant (C02-093, C02-094)", async () => {
    const week = addDays(NEXT, 56);
    for (let i = 1; i <= 8; i++) await shift(addDays(week, -7 * i));
    await shift(week);
    const before = await autoPlanningProposal(A.ctx, est, week);
    expect(before.days[0]).toMatchObject({ existingMinutes: 300, proposedMinutes: 0 });
    await setAbsence(A.ctx, { employeeId: tom, date: week, kind: "maladie" });
    const after = await autoPlanningProposal(A.ctx, est, week);
    expect(after.days[0]).toMatchObject({ existingMinutes: 0, proposedMinutes: 300 });
    expect(after.shifts[0]!.employeeId).toBe(zoe);

    // Zoé est absente le mercredi : son shift resté au planning n'est pas compté dans ses heures.
    await shift(addDays(week, 2), { employeeId: zoe });
    await setAbsence(A.ctx, { employeeId: zoe, date: addDays(week, 2), kind: "maladie" });
    const open = await shift(addDays(week, 4));
    const r = await suggestReplacements(A.ctx, open.id);
    expect(r.suggestions.find((x) => x.id === zoe)!.weekMinutes).toBe(0);
  });
});

describe("« Mes heures » côté salarié", () => {
  it("une semaine de congés n'affiche pas un écart de 35 h, même chiffre que le responsable (C02-095)", async () => {
    const lea = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Léa",
      birthName: "Fictif",
      email: "lea18@test.local",
      contract: {
        kind: "cdi",
        startDate: addDays(PAST, -60),
        position: "Équipier",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    });
    await grantEmployeeAccess(A.ctx, lea.id, undefined, ["planning"], "soleil75-paris");
    const week = addDays(PAST, 7);
    await setAbsence(A.ctx, { employeeId: lea.id, date: week, until: addDays(week, 2), kind: "conge_paye" });
    await shift(addDays(week, 3), { employeeId: lea.id });
    await setWeekPublished(A.ctx, est, week, true);
    const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, lea.id));
    const me = (await loadAccessContext(e!.userId!, A.org.id))!;
    const mine = (await myMonthHours(me, week.slice(0, 7)))!.weeks.find((w) => w.monday === week)!;
    const seen = (await getWeek(A.ctx, est, week)).rows.find((r) => r.employee.id === lea.id)!;
    expect(mine).toMatchObject({ published: true, minutes: 300, contract: 14 * 60 }); // 35 h − 3 jours de 7 h
    expect(mine.contract).toBe(seen.dueMinutes);
  });
});

describe("planning retiré", () => {
  it("prévient dans l'application le salarié qui a un accès, même sans boîte d'envoi", async () => {
    const week = addDays(NEXT, 42);
    await db.update(schema.employees).set({ userId: A.ctx.userId }).where(eq(schema.employees.id, tom));
    await shift(week);
    // Par un autre responsable : personne n'est prévenu de son propre geste (C16-312).
    const colleague = {
      ...A.ctx,
      userId: await createUser({ email: "sam@exemple.test", displayName: "Sam", password: "MotDePasseTest-123" }),
    };
    await setWeekPublished(colleague, est, week, true);
    await setWeekPublished(colleague, est, week, false);
    const rows = await db
      .select({ title: schema.notifications.title })
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, A.ctx.userId));
    expect(rows.filter((r) => /Planning retiré/.test(r.title))).toHaveLength(1);
  });
});

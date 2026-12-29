import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq, ne } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { emargementDay, kioskBoard } from "@/lib/services/team/emargement";
import { runMissedClockAlerts } from "@/lib/services/team/missed-clock";
import { myPhoneClock, punchPhone, setPhoneSettings } from "@/lib/services/team/clock-telephone";
import { applyToPlanning } from "@/lib/services/team/clock-validation";
import { addManualEvent } from "@/lib/services/team/clock-corrections";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { dayBoard } from "@/lib/services/team/clock-tableaux";
import { makeTenant, resetTestDatabase } from "./helpers";
import { testPng } from "../fixtures/png";

// Données fictives uniquement (appli Pointeuse, tour 18) : fournil et petits déjeuners. D est un lundi.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lea: string;
const D = "2026-11-23",
  VEILLE = "2026-11-22";
const CE = schema.clockEvents;
const at = (hhmm: string, day = D) => new Date(`${day}T${hhmm}:00+01:00`);
const shift = (date: string, startTime: string, endTime: string) =>
  createShift(A.ctx, { establishmentId: est, employeeId: lea, date, startTime, endTime, breakMinutes: 0 });
const pointer = (kind: "in" | "out", now: Date) =>
  punchPhone(A.ctx, { establishmentId: est, kind, position: null }, now, undefined, testPng());
const carte = async (now: Date) => (await kioskBoard(A.ctx, est, now)).cards.find((c) => c.employeeId === lea)!;
const telephone = async (now: Date) => (await myPhoneClock(A.ctx, now))[0]!;
const jours = () =>
  db
    .select({ kind: CE.kind, day: CE.day })
    .from(CE)
    .where(and(eq(CE.employeeId, lea), ne(CE.status, "annule")))
    .orderBy(asc(CE.at));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fournil");
  const co = await createCompany(A.ctx, { legalName: "Fournil SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Fournil" })).id;
  lea = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Léa", birthName: "Fictif" }))
    .id;
  await db.update(schema.employees).set({ userId: A.userId }).where(eq(schema.employees.id, lea));
  await setPhoneSettings(A.ctx, est, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false });
});
beforeEach(async () => {
  // Un pointage ne se supprime jamais : chaque essai annule ceux du précédent.
  await db.update(CE).set({ status: "annule", cancelReason: "essai suivant" }).where(ne(CE.status, "annule"));
  await db.delete(schema.shifts);
});
afterAll(async () => {
  await pool.end();
});

describe("ouverture à 4 h 30", () => {
  it("départ de la veille oublié : la borne et le téléphone proposent l'arrivée, rangée ce matin", async () => {
    await shift(VEILLE, "14:00", "22:00");
    await shift(D, "04:30", "12:00");
    await setWeekPublished(A.ctx, est, "2026-11-16", true);
    await setWeekPublished(A.ctx, est, D, true);
    await pointer("in", at("14:00", VEILLE));
    for (const vu of [await carte(at("04:25")), await telephone(at("04:25"))])
      expect(vu).toMatchObject({ eve: true, next: ["break_start", "out", "in"] });
    await pointer("in", at("04:28"));
    expect(await jours()).toEqual([
      { kind: "in", day: VEILLE },
      { kind: "in", day: D },
    ]);
    expect(await carte(at("04:40"))).toMatchObject({ eve: false, status: "en_cours", next: ["break_start", "out"] });
    await pointer("out", at("12:01"));
    expect((await jours()).at(-1)).toEqual({ kind: "out", day: D });
  });

  it("la borne montre le service de ce matin, pas celui d'hier, et signale le retard", async () => {
    await shift(VEILLE, "10:00", "15:00");
    await shift(D, "04:30", "12:00");
    await pointer("in", at("10:00", VEILLE));
    await pointer("out", at("15:00", VEILLE));
    expect(await carte(at("04:25"))).toMatchObject({
      status: "a_venir",
      planned: [{ start: "04:30", end: "12:00" }],
      clocked: { in: null, out: null },
      next: ["in"],
    });
    expect((await carte(at("04:45"))).status).toBe("en_retard");
    expect((await carte(at("08:00"))).status).toBe("en_retard");
    expect((await emargementDay(A.ctx, est, D, at("08:00"))).rows[0]!.status).toBe("en_retard");
  });

  it("oubli : le rappel part ce matin, un lundi, une seule fois et pas le lendemain", async () => {
    await shift(D, "04:30", "12:00");
    await setWeekPublished(A.ctx, est, D, true);
    // Restaurant qui se sert de la pointeuse.
    await pointer("in", at("10:00", "2026-11-20"));
    await pointer("out", at("15:00", "2026-11-20"));
    const passe = async (now: Date) => (await runMissedClockAlerts(now)).sent;
    expect(await passe(at("04:40"))).toBe(0);
    expect(await passe(at("04:46"))).toBe(1);
    expect(await passe(at("05:10"))).toBe(0);
    expect(await passe(at("04:46", "2026-11-24"))).toBe(0);
  });
});

describe("service de 5 h, arrivée à 4 h 55 après un jour de repos", () => {
  it("la journée est la bonne, sans retard inventé, et les heures se reportent au planning", async () => {
    const { id } = await shift(D, "05:00", "13:00");
    await pointer("in", at("04:55"));
    await pointer("out", at("13:00"));
    expect((await jours()).map((x) => x.day)).toEqual([D, D]);
    const row = (await dayBoard(A.ctx, est, D, at("14:00"))).rows.find((r) => r.employee.id === lea)!;
    expect(row.issues).toEqual([]);
    expect(await applyToPlanning(A.ctx, est, D, at("14:00"))).toEqual({ applied: 1, skipped: [] });
    const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, id));
    expect(s).toMatchObject({ actualStart: "04:55", actualEnd: "13:00" });
  });

  it("arrivée de 4 h 55 oubliée, saisie par le responsable : ce matin, pas la nuit suivante", async () => {
    await shift(D, "05:00", "13:00");
    const r = await addManualEvent(
      A.ctx,
      { establishmentId: est, employeeId: lea, kind: "in", day: D, time: "04:55", reason: "Oubli confirmé" },
      at("14:00"),
    );
    expect(r.at.toISOString()).toBe(at("04:55").toISOString());
  });
});

describe("service de 3 h, arrivée à 2 h 52", () => {
  it("pointée au téléphone après un jour de repos, elle reste ce matin et se reporte au planning", async () => {
    await shift(D, "03:00", "10:00");
    await setWeekPublished(A.ctx, est, D, true);
    expect(await carte(at("02:50"))).toMatchObject({ status: "a_venir", planned: [{ start: "03:00", end: "10:00" }] });
    await pointer("in", at("02:52"));
    await pointer("out", at("10:00"));
    expect((await jours()).map((x) => x.day)).toEqual([D, D]);
    expect(await applyToPlanning(A.ctx, est, D, at("11:00"))).toEqual({ applied: 1, skipped: [] });
  });

  it("oubliée, le responsable l'ajoute ce matin ; sans service prévu, 2 h 52 reste la nuit de la veille", async () => {
    const ajouter = (day: string) =>
      addManualEvent(
        A.ctx,
        { establishmentId: est, employeeId: lea, kind: "in", day, time: "02:52", reason: "Oubli confirmé" },
        at("14:00"),
      );
    expect((await ajouter(VEILLE)).at.toISOString()).toBe(at("02:52").toISOString());
    await db.update(CE).set({ status: "annule", cancelReason: "essai suivant" }).where(ne(CE.status, "annule"));
    await shift(D, "03:00", "10:00");
    expect((await ajouter(D)).at.toISOString()).toBe(at("02:52").toISOString());
  });
});

describe("planning d'une ouverture matinale", () => {
  it("absent l'après-midi : l'arrivée de 4 h 28 ne fait pas compter le service du soir", async () => {
    await shift(D, "04:30", "11:00");
    await shift(D, "18:00", "22:00");
    await setAbsence(A.ctx, { employeeId: lea, date: D, kind: "maladie", part: "apres_midi" });
    await pointer("in", at("04:28"));
    await pointer("out", at("11:00"));
    const rows = (await emargementDay(A.ctx, est, D, at("23:30"))).rows;
    expect(rows.map((r) => r.planned?.start)).toEqual(["04:30"]);
    await db.delete(schema.planningAbsences);
  });

  it("4 h 30 est une ouverture du jour ; 2 h reste à saisir la veille", async () => {
    await shift(D, "04:30", "11:00");
    await shift("2026-11-25", "02:00", "05:00");
    const dits = (await getWeek(A.ctx, est, D)).alerts.filter((x) => x.message.includes("nuit de la veille"));
    expect(dits.map((x) => x.date)).toEqual(["2026-11-25"]);
  });
});

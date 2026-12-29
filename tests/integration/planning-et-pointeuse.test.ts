/** Lien entre planning et pointeuse (appli Planning, tours 177 à 179). Données fictives. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { punch } from "@/lib/services/team/clock";
import { addManualEvent, cancelEvent } from "@/lib/services/team/clock-corrections";
import { fitsMissingOut } from "@/lib/services/team/clock-commun";
import { dayBoard } from "@/lib/services/team/clock-tableaux";
import { myPhoneClock, punchPhone, setPhoneSettings } from "@/lib/services/team/clock-telephone";
import { applyToPlanning } from "@/lib/services/team/clock-validation";
import { emargementDay, kioskBoard } from "@/lib/services/team/emargement";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { myClockDays } from "@/lib/services/team/my-clock-days";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { validateDay, validateShift } from "@/lib/services/team/planning-validation";
import { createEmployee } from "@/lib/services/team/team";
import { tellMissingOut } from "@/lib/services/team/tell-missing-out";
import { realDuration } from "@/lib/team/emargement";
import { testPng } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, noe: string, ctx: AccessContext;
let n = 0;
const DAY = "2026-12-01",
  PNG = testPng();
const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00+01:00`);
const shift = (startTime: string, endTime: string, breakMinutes = 0, date = DAY) =>
  createShift(A.ctx, { establishmentId: est, employeeId: noe, team: "Salle", date, startTime, endTime, breakMinutes });
const pointer = async (kind: string, quand: Date, day = DAY) =>
  (
    await db
      .insert(schema.clockEvents)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: noe,
        day,
        kind,
        at: quand,
        source: "borne",
        createdBy: A.ctx.userId,
      })
      .returning({ id: schema.clockEvents.id })
  )[0]!.id;
const publier = () => setWeekPublished(A.ctx, est, DAY, true);
const jour = async (now: Date, day = DAY) => (await myClockDays(ctx, "2026-12", now)).find((d) => d.day === day)!;
const alertes = async (kind: string) => {
  const N = schema.notifications;
  return db
    .select()
    .from(N)
    .where(and(eq(N.kind, kind), eq(N.userId, ctx.userId), isNull(N.readAt)));
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lien");
  const co = await createCompany(A.ctx, { legalName: "Lien SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  await setPhoneSettings(A.ctx, est, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false });
});
beforeEach(async () => {
  await db.delete(schema.shifts).where(eq(schema.shifts.organizationId, A.org.id));
  // Un pointage n'est jamais supprimé : un nouveau salarié à chaque test.
  noe = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Noe",
      birthName: "Fictif",
      email: `noe${++n}@exemple.test`,
    })
  ).id;
  await grantEmployeeAccess(A.ctx, noe);
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, noe));
  ctx = (await loadAccessContext(e!.userId!, A.org.id))!;
});
afterAll(async () => {
  await pool.end();
});

describe("coupure : départ du midi oublié (tour 177)", () => {
  it("le soir, l'arrivée est proposée et acceptée ; le départ du midi se dit pendant le service", async () => {
    await shift("10:00", "15:00");
    await shift("18:30", "23:00");
    await publier();
    await pointer("in", at("10:00"));
    // Avant l'heure du soir : le service est fini, rien de plus n'est proposé.
    const [apresMidi] = await myPhoneClock(ctx, at("16:30"));
    expect(apresMidi).toMatchObject({ next: ["break_start", "out"], overdue: { end: "15:00", restart: null } });
    await expect(
      punchPhone(ctx, { establishmentId: est, kind: "in", position: null }, at("16:30"), db, PNG),
    ).rejects.toThrow("Rien n'est enregistré");
    const [soir] = await myPhoneClock(ctx, at("18:25"));
    expect(soir).toMatchObject({
      next: ["break_start", "out", "in"],
      eve: false,
      overdue: { end: "15:00", restart: "18:30" },
    });
    const carte = (await kioskBoard(A.ctx, est, at("18:25"))).cards.find((c) => c.employeeId === noe)!;
    expect(carte).toMatchObject({ next: ["break_start", "out", "in"], overdue: { restart: "18:30" } });
    await punch(A.ctx, { establishmentId: est, employeeId: noe, kind: "in" }, at("18:25"), db, null, {
      signature: PNG,
    });
    expect((await myPhoneClock(ctx, at("18:40")))[0]).toMatchObject({ next: ["break_start", "out"], overdue: null });

    expect(await jour(at("19:00"))).toMatchObject({ running: true, missingOut: true, toldOut: null });
    const dire = (time: string) => tellMissingOut(ctx, { establishmentId: est, day: DAY, time }, at("19:00"));
    await expect(dire("18:30")).rejects.toThrow("avant votre arrivée suivante, à 18 h 25");
    await dire("15:10");
    expect((await jour(at("19:00"))).toldOut).toBe("15:10");
    await addManualEvent(
      A.ctx,
      { employeeId: noe, establishmentId: est, kind: "out", day: DAY, time: "15:10", reason: "Départ oublié" },
      at("19:05"),
    );
    expect(await jour(at("19:10"))).toMatchObject({ running: true, missingOut: false });
    // Le départ du soir est oublié à son tour : l'heure du midi ne répond pas à cet oubli.
    expect(await jour(at("12:00", "2026-12-02"))).toMatchObject({ missingOut: true, toldOut: null });
    const r = (await dayBoard(A.ctx, est, DAY, at("12:00", "2026-12-02"))).rows.find((x) => x.employee.id === noe);
    expect(fitsMissingOut(DAY, "15:10", r!.sessions)).toBe(false);
    expect(fitsMissingOut(DAY, "23:05", r!.sessions)).toBe(true);
    expect(fitsMissingOut(DAY, "00:20", r!.sessions)).toBe(true);
  });

  it("journée d'un seul service : l'arrivée reste refusée tant que le départ manque", async () => {
    await shift("10:00", "15:00");
    await publier();
    await pointer("in", at("10:00"));
    await expect(
      punchPhone(ctx, { establishmentId: est, kind: "in", position: null }, at("18:25"), db, PNG),
    ).rejects.toThrow("Rien n'est enregistré");
  });
});

describe("départ pointé bien après la fin (tour 177)", () => {
  it("signalé au responsable, jamais reporté seul ; un service prolongé d'une heure passe", async () => {
    const s = await shift("10:00", "15:00");
    await pointer("in", at("10:00"));
    const tard = await pointer("out", at("18:30"));
    const now = at("12:00", "2026-12-02");
    const r = (await dayBoard(A.ctx, est, DAY, now)).rows.find((x) => x.employee.id === noe);
    expect(r!.issues).toEqual(["Départ à 18:30, 3 h 30 après la fin prévue"]);
    const report = await applyToPlanning(A.ctx, est, DAY, now);
    expect(report).toEqual({
      applied: 0,
      skipped: ["Noe Fictif : départ à 18:30, 3 h 30 après la fin prévue, à vérifier"],
    });
    const ligne = async () => (await emargementDay(A.ctx, est, DAY, now)).rows.find((x) => x.shiftId === s.id)!;
    expect((await ligne()).real).toMatchObject({ end: "18:30", farFromPlan: expect.stringContaining("3 h 30") });
    await cancelEvent(A.ctx, tard, "Heure fausse", now);
    await pointer("out", at("16:00"));
    expect((await ligne()).real?.farFromPlan).toBeUndefined();
    expect((await applyToPlanning(A.ctx, est, DAY, now)).applied).toBe(1);
  });
});

describe("départ oublié : dit dès la fin du service (tour 178)", () => {
  it("une heure après la fin prévue, « Mes heures » demande l'heure, comme le rappel l'annonce", async () => {
    await shift("10:00", "15:00");
    await pointer("in", at("10:00"));
    expect(await jour(at("15:30"))).toMatchObject({ running: true, missingOut: false });
    expect(await jour(at("16:05"))).toMatchObject({
      running: false,
      missingOut: true,
      issues: ["Départ non pointé"],
    });
    await tellMissingOut(ctx, { establishmentId: est, day: DAY, time: "15:05" }, at("16:05"));
    expect((await jour(at("16:06"))).toldOut).toBe("15:05");
  });

  it("service de nuit fini à 6 h : l'heure dite puis ajoutée est celle du lendemain", async () => {
    await shift("20:00", "06:00");
    await pointer("in", at("20:00"));
    const now = at("12:00", "2026-12-02");
    await tellMissingOut(ctx, { establishmentId: est, day: DAY, time: "06:10" }, now);
    const e = await addManualEvent(
      A.ctx,
      { employeeId: noe, establishmentId: est, kind: "out", day: DAY, time: "06:10", reason: "Départ oublié" },
      now,
    );
    expect(e.at).toEqual(at("06:10", "2026-12-02"));
    expect((await jour(now)).minutes).toBe(610);
  });

  it("nuit du changement d'heure : l'émargement montre la durée payée", () => {
    expect(realDuration("22:00", "06:00", 0, "2027-03-27")).toBe(420);
    expect(realDuration("22:00", "06:00", 0, "2026-12-01")).toBe(480);
  });
});

describe("validation du responsable (tour 179)", () => {
  it("heures validées sous les pointages : une alerte par mois, arrondi et pause prévue sans un mot", async () => {
    const JOURS = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"] as const;
    const s: Awaited<ReturnType<typeof shift>>[] = [];
    for (const d of JOURS) {
      s.push(await shift("10:00", "18:00", 60, d));
      await pointer("in", at("10:00", d), d);
      await pointer("out", at("18:00", d), d);
    }
    const valider = (i: number, actualEnd: string, pause = 60) =>
      validateShift(A.ctx, s[i]!.id, { actualStart: "10:00", actualEnd, actualBreakMinutes: pause, meals: 0 });
    await valider(0, "18:00");
    await valider(1, "17:50");
    expect(await alertes("heures_reduites")).toEqual([]);
    await valider(2, "16:00");
    const [une] = await alertes("heures_reduites");
    expect(une!.title).toBe("Heures du 03/12/2026 validées sous vos pointages");
    await validateShift(A.ctx, s[3]!.id, { noShow: true });
    const toutes = await alertes("heures_reduites");
    expect(toutes).toHaveLength(1);
    expect(toutes[0]).toMatchObject({
      title: "Heures validées sous vos pointages, ou absence constatée : 2 jours",
      body: expect.stringContaining("03/12/2026, 04/12/2026. "),
      href: "/mon-planning/heures?mois=2026-12",
    });
  });

  it("« Valider la journée » : un pointage annulé ne met plus le salarié de côté", async () => {
    await shift("10:00", "15:00");
    const e = await pointer("in", at("10:00"));
    expect(await validateDay(A.ctx, est, DAY)).toBe(0);
    await cancelEvent(A.ctx, e, "Erreur de personne", at("12:00", "2026-12-02"));
    expect(await validateDay(A.ctx, est, DAY)).toBe(1);
  });
});

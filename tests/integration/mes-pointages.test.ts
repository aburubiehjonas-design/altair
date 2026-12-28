/** « Mes heures » : mes pointages du mois, jour par jour (tour 101). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { addManualEvent, cancelEvent } from "@/lib/services/team/clock-corrections";
import { createShift } from "@/lib/services/team/planning";
import { validateShift } from "@/lib/services/team/planning-validation";
import { loadAccessContext } from "@/lib/services/core/access";
import { myClockDays } from "@/lib/services/team/my-clock-days";
import { tellMissingBreakEnd, tellMissingOut, toldOutsOfDay } from "@/lib/services/team/tell-missing-out";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { punchNotes } from "@/app/mon-planning/heures/format";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, noe: string, ida: string, ctx: AccessContext;
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const pointer = async (employeeId: string, day: string, kind: string, quand: Date) =>
  (
    await db
      .insert(schema.clockEvents)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        employeeId,
        day,
        kind,
        at: quand,
        source: "borne",
        createdBy: A.ctx.userId,
      })
      .returning({ id: schema.clockEvents.id })
  )[0]!.id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Pointages");
  const co = await createCompany(A.ctx, { legalName: "Pointages SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  const make = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        email: `${firstName.toLowerCase()}@exemple.test`,
      })
    ).id;
  noe = await make("Noe");
  ida = await make("Ida");
  await grantEmployeeAccess(A.ctx, noe);
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, noe));
  ctx = (await loadAccessContext(e!.userId!, A.org.id))!;
});
afterAll(async () => {
  await pool.end();
});

describe("mes pointages du mois", () => {
  it("service de nuit, pause, départ oublié, service en cours : seulement les miens, le plus récent d'abord", async () => {
    await pointer(noe, "2026-12-01", "in", at("2026-12-01", "18:00"));
    await pointer(noe, "2026-12-01", "break_start", at("2026-12-01", "20:00"));
    await pointer(noe, "2026-12-01", "break_end", at("2026-12-01", "20:30"));
    await pointer(noe, "2026-12-01", "out", at("2026-12-02", "01:00"));
    await pointer(noe, "2026-12-03", "in", at("2026-12-03", "18:30"));
    await pointer(noe, "2026-12-10", "in", at("2026-12-10", "10:00"));
    await pointer(ida, "2026-12-04", "in", at("2026-12-04", "10:00"));
    await pointer(noe, "2026-11-30", "in", at("2026-11-30", "10:00"));
    const jours = await myClockDays(ctx, "2026-12", at("2026-12-10", "12:00"));
    expect(jours.map((d) => d.day)).toEqual(["2026-12-10", "2026-12-03", "2026-12-01"]);
    expect(jours[0]).toMatchObject({ running: true, issues: [], minutes: null });
    expect(jours[1]).toMatchObject({ running: false, issues: ["Départ non pointé"], minutes: null });
    expect(jours[2]).toMatchObject({
      minutes: 390,
      place: null,
      sessions: [{ start: "18:00", end: "01:00", breakMinutes: 30 }],
    });
    expect(punchNotes(jours[0]!)).toEqual(["En cours"]);
  });

  it("départ oublié : le salarié dit son heure, le responsable est prévenu, rien n'est pointé à sa place", async () => {
    const now = at("2026-12-10", "12:00");
    const dire = (time: string, day = "2026-12-03") => tellMissingOut(ctx, { establishmentId: est, day, time }, now);
    const alertes = () => db.select().from(schema.notifications).where(eq(schema.notifications.kind, "depart_indique"));
    const ouvertes = async () => (await alertes()).filter((n) => !n.readAt);
    await expect(dire("17:00")).rejects.toThrow("après votre arrivée, à 18 h 30");
    await expect(dire("22:00", "2026-12-01")).rejects.toThrow("Aucun départ ne manque");
    await expect(dire("22:00", "2026-12-04")).rejects.toThrow("Aucun départ ne manque"); // le jour d'Ida
    await expect(dire("")).rejects.toThrow();
    expect(await alertes()).toHaveLength(0);
    await dire("22:45");
    await dire("00:15"); // après minuit : même service ; la première heure n'est plus à traiter
    const [n, ...reste] = await ouvertes();
    expect(reste).toEqual([]);
    expect(n).toMatchObject({ userId: A.ctx.userId, href: `/pointeuse?e=${est}&d=2026-12-03&s=${noe}` });
    expect(n!.title).toMatch(/^Noe FICTIF indique son départ du .*00 h 15$/);
    const jour = (await myClockDays(ctx, "2026-12", now)).find((d) => d.day === "2026-12-03")!;
    expect(jour).toMatchObject({ missingOut: true, toldOut: "00:15", minutes: null });
    // Page Pointeuse du responsable : la dernière heure dite, pour ce jour et ces salariés seulement.
    expect([...(await toldOutsOfDay(A.ctx, est, "2026-12-03", [noe, ida]))]).toEqual([[noe, "00:15"]]);
    expect((await toldOutsOfDay(A.ctx, est, "2026-12-04", [noe, ida])).size).toBe(0);
    await expect(toldOutsOfDay(ctx, est, "2026-12-03", [noe])).rejects.toThrow();
    await settleSolvedAlerts();
    expect(await ouvertes()).toHaveLength(1);
  });

  it("heure ajoutée puis pointage retiré par le responsable : dit au salarié, sans le motif", async () => {
    const now = at("2026-12-11", "12:00");
    await addManualEvent(
      A.ctx,
      { employeeId: noe, kind: "out", day: "2026-12-03", time: "23:00", reason: "Oubli de départ" },
      now,
    );
    const faux = await pointer(noe, "2026-12-05", "in", at("2026-12-05", "09:00"));
    await cancelEvent(A.ctx, faux, "Pointé par erreur", now);
    const jours = await myClockDays(ctx, "2026-12", now);
    const corrige = jours.find((d) => d.day === "2026-12-03")!;
    expect(corrige).toMatchObject({ added: 1, minutes: 270, issues: [], missingOut: false, toldOut: null });
    // Départ ajouté : l'alerte du responsable se range toute seule.
    await settleSolvedAlerts();
    const N = schema.notifications;
    expect((await db.select().from(N).where(eq(N.kind, "depart_indique"))).filter((n) => !n.readAt)).toEqual([]);
    expect(punchNotes(corrige)).toEqual(["1 pointage saisi par votre responsable"]);
    const retire = jours.find((d) => d.day === "2026-12-05")!;
    expect(retire).toMatchObject({ removed: 1, sessions: [], minutes: null });
    expect(JSON.stringify(retire)).not.toContain("erreur");
  });

  it("fin de pause oubliée : le salarié dit sa reprise, le responsable l'ajoute, les heures sont justes (tour 135)", async () => {
    const JOUR = "2026-12-09",
      now = at("2026-12-11", "12:00"),
      N = schema.notifications;
    await pointer(noe, JOUR, "in", at(JOUR, "10:00"));
    await pointer(noe, JOUR, "break_start", at(JOUR, "14:00"));
    await pointer(noe, JOUR, "out", at(JOUR, "18:00"));
    const jour = async () => (await myClockDays(ctx, "2026-12", now)).find((d) => d.day === JOUR)!;
    expect(await jour()).toMatchObject({ missingBreakEnd: true, toldBreakEnd: null, missingOut: false, minutes: 240 });
    const dire = (time: string, day = JOUR) => tellMissingBreakEnd(ctx, { establishmentId: est, day, time }, now);
    for (const faux of ["13:50", "14:00", "18:00", "19:00"])
      await expect(dire(faux)).rejects.toThrow("entre 14 h 00 (début de pause) et 18 h 00 (départ)");
    await expect(dire("14:30", "2026-12-01")).rejects.toThrow("Aucune reprise ne manque");
    await dire("14:30");
    const ouvertes = async () =>
      (await db.select().from(N).where(eq(N.kind, "reprise_indiquee"))).filter((n) => !n.readAt);
    expect((await ouvertes()).map((n) => n.title.replace(/ du .* :/, " :"))).toEqual([
      "Noe FICTIF indique sa reprise après la pause : 14 h 30",
    ]);
    expect((await jour()).toldBreakEnd).toBe("14:30");
    // Dite comme une reprise, jamais comme un départ ; rien n'est pointé à sa place.
    expect([...(await toldOutsOfDay(A.ctx, est, JOUR, [noe], "break_end"))]).toEqual([[noe, "14:30"]]);
    expect((await toldOutsOfDay(A.ctx, est, JOUR, [noe])).size).toBe(0);
    await settleSolvedAlerts();
    expect(await ouvertes()).toHaveLength(1);
    await addManualEvent(
      A.ctx,
      { employeeId: noe, kind: "break_end", day: JOUR, time: "14:30", reason: "Fin de pause oubliée" },
      now,
    );
    expect(await jour()).toMatchObject({ missingBreakEnd: false, toldBreakEnd: null, minutes: 450, issues: [] });
    await settleSolvedAlerts();
    expect(await ouvertes()).toEqual([]);
  });

  it("heures validées autres que les pointages : dites au salarié, et plus rien à lui demander (tour 136)", async () => {
    const JOUR = "2026-12-02",
      now = at("2026-12-11", "12:00");
    const shift = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: noe,
      date: JOUR,
      startTime: "10:00",
      endTime: "18:00",
      breakMinutes: 0,
    });
    await pointer(noe, JOUR, "in", at(JOUR, "10:00"));
    const jour = async () => (await myClockDays(ctx, "2026-12", now)).find((d) => d.day === JOUR)!;
    expect(await jour()).toMatchObject({ missingOut: true, validated: null });
    await tellMissingOut(ctx, { establishmentId: est, day: JOUR, time: "17:30" }, now);
    const alertes = async () =>
      (await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "depart_indique"))).filter(
        (n) => !n.readAt,
      );
    await settleSolvedAlerts();
    expect(await alertes()).toHaveLength(1);
    // Départ oublié, heures saisies par le responsable : plus de demande au salarié, ni d'alerte.
    await validateShift(A.ctx, shift.id, {
      actualStart: "10:00",
      actualEnd: "17:00",
      actualBreakMinutes: 30,
      meals: 0,
    });
    expect(await jour()).toMatchObject({ missingOut: false, validated: { minutes: 390, hours: ["10:00 – 17:00"] } });
    expect(punchNotes(await jour())).toEqual(["Pause : 0h30", "Validé par votre responsable : 10h00 – 17h00"]);
    await settleSolvedAlerts();
    expect(await alertes()).toEqual([]);
    // Même durée que les pointages : rien de plus à dire.
    await pointer(noe, JOUR, "break_start", at(JOUR, "12:00"));
    await pointer(noe, JOUR, "break_end", at(JOUR, "12:30"));
    await pointer(noe, JOUR, "out", at(JOUR, "17:00"));
    expect(await jour()).toMatchObject({ minutes: 390, validated: null });
  });

  it("pointage fait sans réseau : dit « à valider » tant que le responsable ne l'a pas accepté", async () => {
    await pointer(noe, "2026-12-08", "in", at("2026-12-08", "10:00"));
    const depart = await pointer(noe, "2026-12-08", "out", at("2026-12-08", "14:00"));
    const lire = async () =>
      punchNotes((await myClockDays(ctx, "2026-12", at("2026-12-11", "12:00"))).find((d) => d.day === "2026-12-08")!);
    await db.update(schema.clockEvents).set({ status: "a_valider" }).where(eq(schema.clockEvents.id, depart));
    expect(await lire()).toEqual(["1 pointage fait sans réseau, à valider par votre responsable"]);
    await db.update(schema.clockEvents).set({ status: "ok" }).where(eq(schema.clockEvents.id, depart));
    expect(await lire()).toEqual([]);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq, ne } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { addManualEvent } from "@/lib/services/team/clock-corrections";
import { applyLate, applyToPlanning, approveDay, runClockAutoApply } from "@/lib/services/team/clock-validation";
import { dayBoard } from "@/lib/services/team/clock-tableaux";
import { getAutoReport, setAutoReport } from "@/lib/services/team/report-pointages";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { setPhoneSettings } from "@/lib/services/team/clock-telephone";
import { punchOffline } from "@/lib/services/team/clock-hors-ligne";
import { tellMissingOut } from "@/lib/services/team/tell-missing-out";
import { db, pool, schema } from "@/lib/db/pool";
import { loadAccessContext } from "@/lib/services/core/access";
import { makeTenant, resetTestDatabase } from "./helpers";
import { testPng } from "../fixtures/png";

// Données fictives uniquement (appli Pointeuse, tour 17).
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, zoe: string;
const CE = schema.clockEvents;
const D = "2026-11-24",
  APRES = "2026-11-25",
  VEILLE = "2026-11-23";
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const pointer = (day: string, kind: string, when: Date) =>
  db.insert(CE).values({
    organizationId: A.org.id,
    establishmentId: est,
    employeeId: zoe,
    kind,
    at: when,
    day,
    source: "borne",
    createdBy: A.userId,
  });
const ajouter = (kind: "in" | "out", time: string, now: Date) =>
  addManualEvent(A.ctx, { establishmentId: est, employeeId: zoe, kind, day: D, time, reason: "Oubli confirmé" }, now);
const shift = (date: string, startTime: string, endTime: string) =>
  createShift(A.ctx, { establishmentId: est, employeeId: zoe, date, startTime, endTime, breakMinutes: 0 });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Nuit");
  const co = await createCompany(A.ctx, { legalName: "Nuit SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bar de Nuit" })).id;
  zoe = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Zoé", birthName: "Fictif" }))
    .id;
  await db.update(schema.employees).set({ userId: A.userId }).where(eq(schema.employees.id, zoe));
});
beforeEach(async () => {
  // Un pointage ne se supprime jamais : chaque essai annule ceux du précédent.
  await db.update(CE).set({ status: "annule", cancelReason: "essai suivant" }).where(ne(CE.status, "annule"));
  await db.delete(schema.shifts);
});
afterAll(async () => {
  await pool.end();
});

describe("bar qui ferme après 5 h", () => {
  it("départ de 6 h ajouté par le responsable : la nuit retrouve ses heures et se reporte au planning", async () => {
    const { id } = await shift(D, "20:00", "06:00");
    await pointer(D, "in", at(D, "20:00"));
    const r = await ajouter("out", "06:00", at(APRES, "11:00"));
    expect(r.at.toISOString()).toBe(at(APRES, "06:00").toISOString());
    expect(r.day).toBe(D);
    expect(await applyToPlanning(A.ctx, est, D, at(APRES, "11:00"))).toEqual({ applied: 1, skipped: [] });
    const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, id));
    expect(s).toMatchObject({ actualStart: "20:00", actualEnd: "06:00" });
  });

  it("le salarié peut dire qu'il est parti à 6 h", async () => {
    await pointer(D, "in", at(D, "20:00"));
    const dire = (time: string, now: Date) => tellMissingOut(A.ctx, { establishmentId: est, day: D, time }, now);
    await expect(dire("06:00", at(APRES, "05:30"))).rejects.toThrow(/pas encore passée/);
    await expect(dire("19:00", at(APRES, "11:00"))).rejects.toThrow(/après votre arrivée/);
    // Seul dans la société : l'heure est acceptée, il manque seulement un autre responsable pour la recevoir.
    await expect(dire("06:00", at(APRES, "11:00"))).rejects.toThrow(/Aucun responsable/);
  });

  it("coupure dont le matin est oublié : le départ de 11 h reste au matin même, le soir comme le lendemain", async () => {
    for (const now of [at(D, "22:00"), at(APRES, "13:00")]) {
      await db.update(CE).set({ status: "annule", cancelReason: "essai suivant" }).where(ne(CE.status, "annule"));
      await pointer(D, "in", at(D, "20:00"));
      expect((await ajouter("out", "11:00", now)).at.toISOString()).toBe(at(D, "11:00").toISOString());
    }
  });

  it("midi, puis soir fini à 6 h : le départ est au lendemain, pour le responsable et pour le salarié", async () => {
    await pointer(D, "in", at(D, "11:00"));
    await pointer(D, "out", at(D, "15:00"));
    await pointer(D, "in", at(D, "20:00"));
    const now = at(APRES, "13:00");
    await expect(tellMissingOut(A.ctx, { establishmentId: est, day: D, time: "06:00" }, now)).rejects.toThrow(
      /Aucun responsable/,
    );
    expect((await ajouter("out", "06:00", now)).at.toISOString()).toBe(at(APRES, "06:00").toISOString());
  });
});

describe("feuille d'un jour passé (tour 28)", () => {
  it("un départ oublié ne laisse personne « présent » le lendemain", async () => {
    await shift(D, "11:00", "15:00");
    await pointer(D, "in", at(D, "11:00"));
    const lire = (now: Date) => dayBoard(A.ctx, est, D, now);
    expect(await lire(at(D, "13:00"))).toMatchObject({ present: 1, clocked: 1, forgotOut: 0 });
    const b = await lire(at(APRES, "10:00"));
    expect(b).toMatchObject({ present: 0, onBreak: 0, clocked: 1, forgotOut: 1, withIssues: 1 });
    expect(b.rows[0]).toMatchObject({ forgotOut: true, blocking: ["Départ non pointé"] });
  });
});

describe("ouverture avant 5 h", () => {
  const borne = (kind: "in" | "out", when: Date) =>
    punchOffline(
      A.ctx,
      { establishmentId: est, employeeId: zoe, kind, at: when.toISOString() },
      when,
      undefined,
      testPng(),
    );
  const jours = () =>
    db
      .select({ kind: CE.kind, day: CE.day })
      .from(CE)
      .where(and(eq(CE.employeeId, zoe), ne(CE.status, "annule")))
      .orderBy(asc(CE.at));

  it("arrivée de 4 h 30 oubliée : le matin même, pas la nuit suivante", async () => {
    await pointer(D, "out", at(D, "12:00"));
    const r = await ajouter("in", "04:30", at(D, "15:00"));
    expect(r.at.toISOString()).toBe(at(D, "04:30").toISOString());
  });

  it("prévu à 4 h 30 après un jour de repos : tout le service reste sur sa journée", async () => {
    await shift(D, "04:30", "12:00");
    await borne("in", at(D, "04:28"));
    await borne("out", at(D, "12:02"));
    expect(await jours()).toEqual([
      { kind: "in", day: D },
      { kind: "out", day: D },
    ]);
  });

  it("sans service prévu si tôt, la limite de 5 h reste la règle", async () => {
    await shift(D, "11:00", "15:00");
    await borne("in", at(D, "04:28"));
    expect(await jours()).toEqual([{ kind: "in", day: VEILLE }]);
  });
});

describe("report automatique du matin (tour 22)", () => {
  const passe = (hhmm: string) => runClockAutoApply(at(APRES, hhmm));
  beforeEach(async () => {
    const position = { lat: null, lng: null, radiusM: null };
    await setPhoneSettings(A.ctx, est, { phoneEnabled: true, ...position, autoApply: true });
    await db.update(schema.clockQrSettings).set({ autoAppliedDay: VEILLE });
  });

  it("attend la fin d'un service de 21 h à 7 h, puis reporte ses heures", async () => {
    const { id } = await shift(D, "21:00", "07:00");
    await pointer(D, "in", at(D, "21:00"));
    expect(await passe("06:05")).toEqual({ establishments: 0, applied: 0 });
    await pointer(D, "out", at(APRES, "07:05"));
    expect(await passe("07:30")).toEqual({ establishments: 0, applied: 0 });
    expect(await passe("08:00")).toEqual({ establishments: 1, applied: 1 });
    const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, id));
    expect(s).toMatchObject({ actualStart: "21:00", actualEnd: "07:05" });
    expect(await passe("08:15")).toEqual({ establishments: 0, applied: 0 });
  });

  it("parti à 8 h 20 au lieu de 7 h : ses heures sont attendues", async () => {
    const { id } = await shift(D, "21:00", "07:00");
    await pointer(D, "in", at(D, "21:00"));
    expect(await passe("08:15")).toEqual({ establishments: 0, applied: 0 });
    await pointer(D, "out", at(APRES, "08:20"));
    expect(await passe("08:30")).toEqual({ establishments: 1, applied: 1 });
    const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, id));
    expect(s).toMatchObject({ actualEnd: "08:20" });
  });

  it("départ de nuit oublié : la passe reprend à 11 h", async () => {
    await shift(D, "21:00", "07:00");
    await pointer(D, "in", at(D, "21:00"));
    expect(await passe("10:45")).toEqual({ establishments: 0, applied: 0 });
    expect(await passe("11:00")).toEqual({ establishments: 1, applied: 0 });
  });

  it("un service fini à 2 h, même sans départ pointé, ne retarde pas le report de 6 h", async () => {
    await shift(D, "18:00", "02:00");
    await pointer(D, "in", at(D, "18:00"));
    expect(await passe("06:05")).toEqual({ establishments: 1, applied: 0 });
  });

  const lu = async (id: string) => (await db.select().from(schema.shifts).where(eq(schema.shifts.id, id)))[0]!;
  const tard = (employeeIds: string[], ctx = A.ctx) =>
    applyLate(ctx, { establishmentId: est, day: D, employeeIds }, at(APRES, "11:00"));

  it("départ oublié ajouté après le passage du matin : les heures partent au planning (tour 26)", async () => {
    const { id } = await shift(D, "11:00", "15:00");
    await pointer(D, "in", at(D, "11:00"));
    // Avant le passage du matin : lui s'en chargera.
    expect(await tard([zoe])).toBeNull();
    expect(await passe("06:05")).toEqual({ establishments: 1, applied: 0 });
    await ajouter("out", "15:10", at(APRES, "11:00"));
    // Une autre personne complétée le même jour ne touche pas aux heures de Zoé.
    expect(await tard([A.userId])).toEqual({ applied: 0, skipped: [] });
    expect((await lu(id)).validatedAt).toBeNull();
    const autre = (await makeTenant("Caisse")).userId;
    // Responsable qui ne gère pas le planning : le report garde les droits de la personne qui l'a activé.
    const caisse = { ...A.ctx, role: "staff", permissions: new Set(["clock.manage"]) } as unknown as typeof A.ctx;
    expect(await tard([zoe], { ...caisse, userId: autre })).toEqual({ applied: 1, skipped: [] });
    const [trace] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "clock.apply_late"));
    expect(trace).toMatchObject({ userId: autre, entityId: est }); // qui a complété, pas qui a activé le report
    expect(await lu(id)).toMatchObject({ actualStart: "11:00", actualEnd: "15:10" });
    expect(await tard([zoe])).toEqual({ applied: 0, skipped: [] });
  });

  it("borne coupée la veille, pointages acceptés ensuite : reportés aussi ; sans report automatique, rien (tour 26)", async () => {
    const { id } = await shift(D, "11:00", "15:00");
    await passe("06:05");
    for (const [kind, h] of [
      ["in", "11:02"],
      ["out", "15:01"],
    ] as const)
      await punchOffline(
        A.ctx,
        { establishmentId: est, employeeId: zoe, kind, at: at(D, h).toISOString() },
        at(APRES, "10:00"),
        undefined,
        testPng(),
      );
    const r = await approveDay(A.ctx, est, D, at(APRES, "11:00"));
    expect(r).toMatchObject({ approved: 2, employeeIds: [zoe] });
    await db.update(schema.clockQrSettings).set({ autoApply: false });
    expect(await tard(r.employeeIds)).toBeNull();
    await db.update(schema.clockQrSettings).set({ autoApply: true });
    expect(await tard(r.employeeIds)).toEqual({ applied: 1, skipped: [] });
    expect(await lu(id)).toMatchObject({ actualStart: "11:02", actualEnd: "15:01" });
  });
});

describe("report automatique réglé depuis la borne (tour 29)", () => {
  let chef: Awaited<ReturnType<typeof member>>;
  const M = schema.memberships,
    N = schema.notifications;
  const member = async () => {
    const [u] = await db
      .insert(schema.users)
      .values({ email: "chef-report@exemple.test", displayName: "Chef Fictif", passwordHash: "x" })
      .returning();
    await db.insert(M).values({ organizationId: A.org.id, userId: u!.id, role: "admin" });
    return (await loadAccessContext(u!.id, A.org.id))!;
  };
  const role = (userId: string, r: "owner" | "admin" | "staff") =>
    db
      .update(M)
      .set({ role: r })
      .where(and(eq(M.userId, userId), eq(M.organizationId, A.org.id)));
  const alertes = () => db.select().from(N).where(eq(N.kind, "report_pointages_arrete"));
  const passe = (day: string) => runClockAutoApply(at(day, "07:30"));
  beforeAll(async () => {
    chef = await member();
  });

  it("s'active, se lit et se coupe sans toucher au pointage par téléphone", async () => {
    await setPhoneSettings(A.ctx, est, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false });
    expect(await getAutoReport(A.ctx, est)).toEqual({ enabled: false, stopped: false, byName: null });
    await setAutoReport(A.ctx, est, true);
    expect(await getAutoReport(A.ctx, est)).toMatchObject({ enabled: true, stopped: false });
    await setAutoReport(A.ctx, est, false);
    expect(await getAutoReport(A.ctx, est)).toMatchObject({ enabled: false });
    const [r] = await db.select().from(schema.clockQrSettings);
    expect(r).toMatchObject({ phoneEnabled: true, autoApply: false, autoApplyBy: null });
    await expect(setAutoReport({ ...A.ctx, role: "chef" }, est, true)).rejects.toThrow();
  });

  it("la personne qui l'avait activé part : une seule alerte, puis les journées manquantes sont reprises", async () => {
    await setAutoReport(chef, est, true);
    const { id } = await shift(D, "11:00", "15:00");
    await pointer(D, "in", at(D, "11:02"));
    await pointer(D, "out", at(D, "15:01"));
    await db.update(schema.clockQrSettings).set({ autoAppliedDay: VEILLE });
    await role(chef.userId, "staff");
    expect(await passe(APRES)).toEqual({ establishments: 0, applied: 0 });
    expect(await passe("2026-11-26")).toEqual({ establishments: 0, applied: 0 });
    const envoyees = await alertes();
    expect(envoyees.map((n) => n.userId)).toEqual([A.userId]);
    expect(envoyees[0]).toMatchObject({ href: `/pointeuse/reglages?e=${est}`, readAt: null });
    expect(await getAutoReport(A.ctx, est)).toEqual({ enabled: true, stopped: true, byName: "Chef Fictif" });

    expect(await setAutoReport(A.ctx, est, true)).toEqual({ takenOver: true });
    expect(await getAutoReport(A.ctx, est)).toMatchObject({ stopped: false });
    expect(await runClockAutoApply(at("2026-11-26", "07:45"))).toEqual({ establishments: 1, applied: 1 });
    const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, id));
    expect(s).toMatchObject({ actualStart: "11:02", actualEnd: "15:01" });
    await settleSolvedAlerts();
    expect((await alertes())[0]!.readAt).not.toBeNull();
  });

  it("un report arrêté se coupe sans devoir le reprendre (tour 30)", async () => {
    await setAutoReport(A.ctx, est, false);
    await role(chef.userId, "admin");
    await setAutoReport((await loadAccessContext(chef.userId, A.org.id))!, est, true);
    await role(chef.userId, "staff");
    expect(await getAutoReport(A.ctx, est)).toMatchObject({ enabled: true, stopped: true });
    await setAutoReport(A.ctx, est, false);
    expect(await getAutoReport(A.ctx, est)).toMatchObject({ enabled: false, stopped: false });
    expect(await passe("2026-11-28")).toEqual({ establishments: 0, applied: 0 });
  });
});

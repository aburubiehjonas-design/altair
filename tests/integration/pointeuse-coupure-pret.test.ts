/** Audit RH du 23/12/2026 : coupures, salariés prêtés et services de nuit à la pointeuse et à l'émargement. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { testPng } from "../fixtures/png";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { emargementDay, kioskBoard } from "@/lib/services/team/emargement";
import { runMissedClockAlerts } from "@/lib/services/team/missed-clock";
import { addManualEvent, cancelEvent } from "@/lib/services/team/clock-corrections";
import { applyToPlanning } from "@/lib/services/team/clock-validation";
import { dayBoard } from "@/lib/services/team/clock-tableaux";
import { kioskPhotoNeeded } from "@/lib/services/team/clock-preuves";
import { kioskQrToken, punchQr, setQrEnabled } from "@/lib/services/team/clock-qr";
import { myPhoneClock, punchPhone, setPhoneSettings } from "@/lib/services/team/clock-telephone";
import { punch } from "@/lib/services/team/clock";
import { punchOffline } from "@/lib/services/team/clock-hors-ligne";
import { loadAccessContext } from "@/lib/services/core/access";
import type { AccessContext } from "@/lib/auth/permissions";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let a1: string, a2: string, omar: string, zoe: string;
let tablet: AccessContext;
let n = 0;
const DAY = "2026-12-01";
const PNG = testPng();
const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00+01:00`);
const contract = {
  kind: "cdi" as const,
  startDate: "2026-01-01",
  position: "Serveur",
  weeklyHours: "35",
  hourlyRateGross: "13",
};
const shift = (est: string, employeeId: string, startTime: string, endTime: string, date = DAY) =>
  createShift(A.ctx, { establishmentId: est, employeeId, team: "Salle", date, startTime, endTime, breakMinutes: 30 });
const manual = (employeeId: string, kind: "in" | "out", time: string, establishmentId?: string) =>
  addManualEvent(A.ctx, { employeeId, kind, day: DAY, time, reason: "Oubli", establishmentId }, at("23:59"));
const ctxOf = async (employeeId: string) => {
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, employeeId));
  return (await loadAccessContext(e!.userId!, A.org.id))!;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Coupure");
  const co = await createCompany(A.ctx, { legalName: "Société A" });
  a1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto A1" })).id;
  a2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto A2" })).id;
  // Tablette appairée au restaurant A2 : elle n'a accès qu'à lui.
  tablet = { ...A.ctx, establishmentIds: [a2] };
});
beforeEach(async () => {
  await db.delete(schema.shifts).where(eq(schema.shifts.organizationId, A.org.id));
  // Un pointage n'est jamais supprimé (la base le refuse) : deux nouveaux salariés à chaque test.
  const make = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: a1,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        email: `${firstName.toLowerCase()}${++n}@test.local`,
        contract,
      })
    ).id;
  omar = await make("Omar");
  zoe = await make("Zoe");
  await grantEmployeeAccess(A.ctx, omar, undefined, ["planning"], "soleil75-paris");
});
afterAll(async () => {
  await pool.end();
});

describe("salarié prêté", () => {
  it("pointe à la tablette du restaurant d'accueil (en ligne et hors ligne), sans shift : refusé", async () => {
    await shift(a2, omar, "18:00", "23:00");
    const ask = { establishmentId: a2, employeeId: omar, kind: "in" as const };
    expect(typeof (await kioskPhotoNeeded(tablet, ask, undefined, at("18:00")))).toBe("boolean");
    await punch(tablet, ask, at("18:00"), undefined, null, { signature: PNG });
    await punchOffline(tablet, { ...ask, kind: "out", at: at("23:00").toISOString() }, at("23:30"), undefined, PNG);
    await expect(
      punch(tablet, { ...ask, employeeId: zoe }, at("18:00"), undefined, null, { signature: PNG }),
    ).rejects.toThrow(/ne pointe pas dans cet établissement/);
    const rows = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.employeeId, omar));
    expect(rows.map((r) => r.establishmentId)).toEqual([a2, a2]);
  });

  it("hors ligne : le repas pris est gardé, deux envois simultanés ne font qu'un pointage", async () => {
    await shift(a2, omar, "18:00", "23:00");
    await punch(tablet, { establishmentId: a2, employeeId: omar, kind: "in" }, at("18:00"), undefined, null, {
      signature: PNG,
    });
    const out = {
      establishmentId: a2,
      employeeId: omar,
      kind: "out" as const,
      at: at("23:00").toISOString(),
      mealTaken: true,
    };
    const sent = await Promise.all([1, 2, 3].map(() => punchOffline(tablet, out, at("23:30"), undefined, PNG)));
    expect(sent.filter((r) => !r.duplicate)).toHaveLength(1);
    const outs = await db
      .select()
      .from(schema.clockEvents)
      .where(and(eq(schema.clockEvents.employeeId, omar), eq(schema.clockEvents.kind, "out")));
    expect(outs.map((r) => r.mealTaken)).toEqual([true]);
  });

  it("borne coupée plusieurs jours : pointage et signature acceptés jusqu'à 7 jours, « à valider » (tour 25)", async () => {
    await shift(a2, omar, "18:00", "23:00");
    const ask = { establishmentId: a2, employeeId: omar, kind: "in" as const, at: at("18:00").toISOString() };
    const plus = (jours: number) => new Date(at("18:00").getTime() + jours * 86_400_000);
    await expect(punchOffline(tablet, ask, plus(7.1), undefined, PNG)).rejects.toThrow(/trop ancien/);
    const { id } = await punchOffline(tablet, ask, plus(6.9), undefined, PNG);
    const [row] = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.id, id));
    expect(row).toMatchObject({ status: "a_valider", day: DAY });
    expect(
      await db.select().from(schema.clockEventSignatures).where(eq(schema.clockEventSignatures.eventId, id)),
    ).toHaveLength(1);
  });

  it("pointe par QR code dans le restaurant d'accueil", async () => {
    await shift(a2, omar, "18:00", "23:00");
    await setQrEnabled(A.ctx, a2, true);
    const q = (await kioskQrToken(A.ctx, a2, at("18:00")))!;
    const me = await ctxOf(omar);
    await punchQr(me, { establishmentId: a2, token: q.token, kind: "in" }, at("18:00"), undefined, PNG);
    expect((await dayBoard(A.ctx, a2, DAY, at("18:05"))).rows.find((r) => r.employee.id === omar)!.state).toBe(
      "present",
    );
  });

  it("oubli saisi à la main : enregistré là où il a travaillé", async () => {
    await shift(a2, omar, "18:00", "23:00");
    expect((await dayBoard(A.ctx, a2, DAY, at("23:59"))).employees.map((e) => e.id)).toContain(omar);
    expect((await manual(omar, "in", "18:00", a2)).establishmentId).toBe(a2);
    await expect(manual(zoe, "in", "18:00", a2)).rejects.toThrow(/pas de shift dans cet établissement/);
    expect((await manual(zoe, "in", "10:00")).establishmentId).toBe(a1);
  });

  it("départ oublié la veille au soir : le lendemain, le téléphone propose aussi l'arrivée (tour 100)", async () => {
    await setPhoneSettings(A.ctx, a1, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false });
    const moi = await ctxOf(omar);
    const geste = (kind: "in" | "out", quand: Date) =>
      punchPhone(moi, { establishmentId: a1, kind, position: null }, quand, db, PNG);
    await geste("in", at("18:30"));
    expect((await myPhoneClock(moi, at("02:00", "2026-12-02")))[0]).toMatchObject({
      eve: false,
      next: ["break_start", "out"],
    });
    const matin = at("10:00", "2026-12-02");
    expect((await myPhoneClock(moi, matin))[0]).toMatchObject({ eve: true, next: ["break_start", "out", "in"] });
    await geste("in", matin);
    const apres = (await myPhoneClock(moi, at("10:05", "2026-12-02")))[0]!;
    expect(apres).toMatchObject({ eve: false, since: "10:00", next: ["break_start", "out"] });
    expect(apres.today).toHaveLength(1);
  });

  it("service de nuit : encore sur la borne après 5 h tant que le départ n'est pas pointé", async () => {
    await shift(a2, omar, "22:00", "06:00");
    await punch(tablet, { establishmentId: a2, employeeId: omar, kind: "in" }, at("22:00"), undefined, null, {
      signature: PNG,
    });
    const morning = at("06:00", "2026-12-02");
    const card = (await kioskBoard(tablet, a2, morning)).cards.find((c) => c.employeeId === omar);
    expect(card?.next).toContain("out");
    await punch(tablet, { establishmentId: a2, employeeId: omar, kind: "out" }, morning, undefined, null, {
      signature: PNG,
    });
    const after = await kioskBoard(tablet, a2, at("07:00", "2026-12-02"));
    expect(after.cards.map((c) => c.employeeId)).not.toContain(omar);
  });
});

describe("preuve abîmée (C12-134)", () => {
  const coupee = PNG.slice(0, PNG.length - 20);
  it("devant la borne : la signature ou la photo est redemandée, rien n'est enregistré", async () => {
    await shift(a2, omar, "10:00", "15:00");
    const ask = { establishmentId: a2, employeeId: omar, kind: "in" as const };
    await expect(punch(tablet, ask, at("10:00"), undefined, null, { signature: coupee })).rejects.toThrow(
      /signature n'est pas bien arrivée/,
    );
    const photo = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 1, 2, 3, 4, 5, 6, 7, 8]);
    await expect(punch(tablet, ask, at("10:00"), undefined, photo, { signature: PNG })).rejects.toThrow(
      /photo n'est pas bien arrivée/,
    );
    expect(await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.employeeId, omar))).toEqual([]);
  });
  it("après une coupure réseau : l'heure est gardée sans la signature, et le journal le dit", async () => {
    await shift(a2, omar, "10:00", "15:00");
    const ask = { establishmentId: a2, employeeId: omar, kind: "in" as const, at: at("10:00").toISOString() };
    const r = await punchOffline(tablet, ask, at("10:30"), undefined, coupee);
    const [event] = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.employeeId, omar));
    expect(event).toMatchObject({ id: r.id, at: at("10:00") });
    expect(
      await db.select().from(schema.clockEventSignatures).where(eq(schema.clockEventSignatures.eventId, r.id)),
    ).toEqual([]);
    const [line] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, r.id));
    expect(line).toMatchObject({
      action: "clock.punch_offline",
      after: { signature: false, signatureAbimee: true },
    });
  });
});

describe("coupure (deux services)", () => {
  it("report dans le planning : chaque service reçoit ses heures ; un service sans pointage reste à la main", async () => {
    const midi = await shift(a1, omar, "10:00", "15:00");
    const soir = await shift(a1, omar, "18:00", "23:00");
    await shift(a1, zoe, "10:00", "15:00");
    await shift(a1, zoe, "18:00", "23:00");
    for (const [k, t] of [
      ["in", "10:05"],
      ["out", "15:00"],
      ["in", "18:00"],
      ["out", "22:50"],
    ] as const)
      await manual(omar, k, t);
    await manual(zoe, "in", "10:00");
    await manual(zoe, "out", "15:00");
    const r = await applyToPlanning(A.ctx, a1, DAY, at("23:59"));
    expect(r.applied).toBe(3);
    expect(r.skipped).toEqual(["Zoe Fictif : service de 18:00 sans pointage"]);
    const got = await db.select().from(schema.shifts).where(eq(schema.shifts.employeeId, omar));
    const of = (id: string) => got.find((s) => s.id === id)!;
    expect([of(midi.id).actualStart, of(midi.id).actualEnd]).toEqual(["10:05", "15:00"]);
    expect([of(soir.id).actualStart, of(soir.id).actualEnd]).toEqual(["18:00", "22:50"]);
  });

  it("report : garde les repas prévus et celui coché au départ, et un service refusé n'arrête pas les autres", async () => {
    const S = schema.shifts;
    const omarMidi = await shift(a1, omar, "10:00", "15:00");
    const omarSoir = await shift(a1, omar, "18:00", "23:00");
    const zoeMidi = await shift(a1, zoe, "10:00", "15:00");
    await db.update(S).set({ meals: 2 }).where(eq(S.id, zoeMidi.id));
    // Omar : le midi, arrivée et départ à la même minute (refusé) ; le soir, repas coché en partant.
    await manual(omar, "in", "10:00");
    const leaves = (when: Date, mealTaken: boolean | null) =>
      db.insert(schema.clockEvents).values({
        organizationId: A.org.id,
        establishmentId: a1,
        employeeId: omar,
        kind: "out",
        at: when,
        day: DAY,
        source: "borne",
        status: "ok",
        createdBy: A.ctx.userId,
        mealTaken,
      });
    await leaves(new Date(at("10:00").getTime() + 30_000), null);
    await manual(omar, "in", "18:00");
    await leaves(at("23:00"), true);
    await manual(zoe, "in", "10:00");
    await manual(zoe, "out", "15:00");
    const r = await applyToPlanning(A.ctx, a1, DAY, at("23:59"));
    expect(r.applied).toBe(2);
    expect(r.skipped).toEqual([expect.stringMatching(/^Omar .* : Heures réelles/)]);
    const got = new Map((await db.select().from(S)).map((s) => [s.id, s]));
    expect(got.get(omarMidi.id)!.validatedAt).toBeNull();
    expect([omarSoir.id, zoeMidi.id].map((id) => got.get(id)!.meals)).toEqual([1, 2]);
  });

  it("report : un départ sans arrivée ou une période à cheval sur deux services n'est jamais reporté", async () => {
    await shift(a1, omar, "10:00", "15:00");
    await shift(a1, omar, "18:00", "23:00");
    await manual(omar, "in", "10:00");
    await manual(omar, "out", "23:00");
    await shift(a1, zoe, "10:00", "15:00");
    await manual(zoe, "in", "10:00");
    await manual(zoe, "out", "14:00");
    await manual(zoe, "out", "15:00");
    const r = await applyToPlanning(A.ctx, a1, DAY, at("23:59"));
    expect(r.applied).toBe(0);
    expect(r.skipped).toHaveLength(2);
  });

  it("émargement : un pointage annulé ou en attente reste visible sur le service le plus proche", async () => {
    await shift(a1, omar, "10:00", "15:00");
    await shift(a1, omar, "18:00", "23:00");
    const wrong = await manual(omar, "in", "17:50");
    await cancelEvent(A.ctx, wrong.id, "Erreur de personne", at("23:59"));
    const rows = (await emargementDay(A.ctx, a1, DAY, at("23:59"))).rows.filter((r) => r.employee.id === omar);
    expect(rows.map((r) => r.punches.map((p) => p.status))).toEqual([[], ["annule"]]);
  });

  it("rappel d'oubli : le soir est surveillé même si le midi est pointé ; un pointage annulé ne compte pas", async () => {
    await shift(a1, omar, "10:00", "15:00");
    await shift(a1, omar, "18:00", "23:00");
    await shift(a1, zoe, "18:00", "23:00");
    await setWeekPublished(A.ctx, a1, "2026-11-30", true);
    await manual(omar, "in", "10:00");
    await manual(omar, "out", "15:00");
    const z = await manual(zoe, "in", "17:55");
    expect((await runMissedClockAlerts(at("18:20"))).sent).toBe(1);
    await cancelEvent(A.ctx, z.id, "Erreur de personne", at("23:59"));
    expect((await runMissedClockAlerts(at("18:25"))).sent).toBe(1);
    const marked = await db
      .select()
      .from(schema.shifts)
      .where(and(eq(schema.shifts.organizationId, A.org.id), eq(schema.shifts.startTime, "10:00")));
    expect(marked[0]!.missedClockAlertAt).toBeNull();
  });

  it("absent toute la journée : ni rappel d'oubli, ni retard à la borne", async () => {
    await shift(a1, omar, "18:00", "23:00");
    await shift(a1, zoe, "18:00", "23:00");
    await setWeekPublished(A.ctx, a1, "2026-11-30", true);
    await setAbsence(A.ctx, { employeeId: omar, date: DAY, kind: "maladie" });
    const z = await manual(zoe, "in", "17:55");
    expect((await runMissedClockAlerts(at("18:20"))).sent).toBe(0);
    await cancelEvent(A.ctx, z.id, "Erreur de personne", at("23:59"));
    expect((await runMissedClockAlerts(at("18:25"))).sent).toBe(1);
    const rows = (await emargementDay(A.ctx, a1, DAY, at("23:59"))).rows;
    expect(rows.filter((r) => r.employee.id === omar)).toEqual([]);
  });
});

describe("téléphone", () => {
  it("service de nuit fini après 5 h : l'écran propose le départ, comme le serveur", async () => {
    await setPhoneSettings(A.ctx, a1, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false });
    await shift(a1, omar, "22:00", "06:00");
    await manual(omar, "in", "22:00");
    const [me] = await myPhoneClock(await ctxOf(omar), at("06:00", "2026-12-02"));
    expect(me).toMatchObject({ state: "present", since: "22:00" });
    expect(me!.next).toContain("out");
  });
});

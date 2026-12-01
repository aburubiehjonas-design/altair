import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { createUser } from "@/lib/services/auth";
import { createShift, setWeekPublished, updateShift } from "@/lib/services/planning";
import { ClockError, getPhoneSettings, myPhoneClock, punchPhone, runClockAutoApply, setPhoneSettings } from "@/lib/services/clock";
import { SwapError, answerSwap, cancelSwap, decideSwap, expireStaleSwaps, listSwaps, mySwaps, mySwapsToAnswer, pendingSwapCount, proposeSwap, swapOptions } from "@/lib/services/shift-swaps";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (coordonnées : centre de Paris, sans lien avec un établissement réel).
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, eva: string, leo: string, max: string, evaCtx: AccessContext, leoCtx: AccessContext;
const HERE = { lat: 48.8566, lng: 2.3522, accuracy: 15 };
const FAR = { lat: 48.8666, lng: 2.3522, accuracy: 15 };
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

async function staffUser(employeeId: string, email: string): Promise<AccessContext> {
  const userId = await createUser({ email, displayName: email, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role: "staff" });
  await db.update(schema.employees).set({ userId }).where(eq(schema.employees.id, employeeId));
  return { userId, organizationId: A.org.id, role: "staff", establishmentIds: [] };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("AppliSalarie");
  B = await makeTenant("AppliAutre");
  const co = await createCompany(A.ctx, { legalName: "Appli SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Appli" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Annexe Appli" })).id;
  const mk = (firstName: string, team: string, e = est) => createEmployee(A.ctx, { establishmentId: e, team, firstName, birthName: "Exemple",
    contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "12" } }).then((r) => r.id);
  eva = await mk("Eva", "Salle");
  leo = await mk("Léo", "Cuisine");
  max = await mk("Max", "Salle");
  evaCtx = await staffUser(eva, "eva.appli@test.local");
  leoCtx = await staffUser(leo, "leo.appli@test.local");
});
afterAll(async () => { await pool.end(); });

describe("pointage depuis le téléphone", () => {
  const T0 = new Date("2026-11-23T09:58:00+01:00");
  const at = (min: number) => new Date(T0.getTime() + min * 60_000);

  it("coupé par défaut ; réglage par un responsable de l'établissement seulement", async () => {
    await expect(punchPhone(evaCtx, { establishmentId: est, kind: "in", position: HERE }, T0)).rejects.toThrow(/pas activé/);
    await expect(setPhoneSettings(evaCtx, est, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false })).rejects.toThrow(PermissionDeniedError);
    await expect(setPhoneSettings(B.ctx, est, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false })).rejects.toThrow();
    await expect(setPhoneSettings(A.ctx, est, { phoneEnabled: true, lat: 48.85, lng: null, radiusM: 150, autoApply: false })).rejects.toThrow(/latitude et la longitude/);
    await expect(setPhoneSettings(A.ctx, est, { phoneEnabled: true, lat: 48.85, lng: 2.35, radiusM: 5, autoApply: false })).rejects.toThrow(/30 m/);
    const mine = await myPhoneClock(evaCtx, T0);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ establishmentName: "Bistrot Appli", phoneEnabled: false, state: "absent" });
  });

  it("sans zone : pointe d'où il veut, source « telephone », heure du serveur", async () => {
    await setPhoneSettings(A.ctx, est, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false });
    const r = await punchPhone(evaCtx, { establishmentId: est, kind: "in", position: null }, T0);
    expect(r).toMatchObject({ firstName: "Eva", kind: "in", time: "09:58" });
    const [ev] = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.id, r.id));
    expect(ev).toMatchObject({ source: "telephone", status: "ok", geoDistanceM: null });
    // Un autre établissement de la même organisation : pas de fiche, refusé.
    await setPhoneSettings(A.ctx, est2, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false });
    await expect(punchPhone(evaCtx, { establishmentId: est2, kind: "in", position: null }, T0)).rejects.toThrow(/aucune fiche/);
    // Max n'a pas de compte : le compte d'Eva ne pointe que pour Eva.
    expect((await myPhoneClock(evaCtx, at(1)))[0]).toMatchObject({ state: "present", next: ["break_start", "out"], since: "09:58" });
  });

  it("avec zone : hors zone ou sans position refusé (tracé, sans la position), sur place accepté avec la distance", async () => {
    await setPhoneSettings(A.ctx, est, { phoneEnabled: true, lat: HERE.lat, lng: HERE.lng, radiusM: 150, autoApply: false });
    expect(await getPhoneSettings(A.ctx, est)).toMatchObject({ phoneEnabled: true, zone: { lat: 48.8566, lng: 2.3522, radiusM: 150 }, autoApply: false });
    await expect(punchPhone(evaCtx, { establishmentId: est, kind: "break_start", position: FAR }, at(120))).rejects.toThrow(/1,1 km de l'établissement/);
    await expect(punchPhone(evaCtx, { establishmentId: est, kind: "break_start", position: null }, at(120))).rejects.toThrow(/Position introuvable/);
    const refused = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "clock.phone_refused")));
    expect(refused).toHaveLength(2);
    expect(JSON.stringify(refused[0]!.after)).not.toMatch(/48\.8|2\.35/);
    const ok = await punchPhone(evaCtx, { establishmentId: est, kind: "break_start", position: { lat: 48.8567, lng: 2.3523, accuracy: 12 } }, at(120));
    const [ev] = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.id, ok.id));
    expect(ev).toMatchObject({ source: "telephone", geoDistanceM: 13, geoAccuracyM: 12 });
    await punchPhone(evaCtx, { establishmentId: est, kind: "break_end", position: HERE }, at(150));
    await punchPhone(evaCtx, { establishmentId: est, kind: "out", position: HERE }, at(400));
    // L'enchaînement reste imposé.
    await expect(punchPhone(evaCtx, { establishmentId: est, kind: "out", position: HERE }, at(402))).rejects.toThrow(ClockError);
  });

  it("report automatique le lendemain matin, avec les droits de la personne qui l'a activé, une seule fois", async () => {
    const shift = await createShift(A.ctx, { establishmentId: est, employeeId: eva, date: "2026-11-23", startTime: "10:00", endTime: "17:00", breakMinutes: 30 });
    await expect(setPhoneSettings({ ...A.ctx, role: "chef" }, est, { phoneEnabled: true, lat: HERE.lat, lng: HERE.lng, radiusM: 150, autoApply: true })).rejects.toThrow(PermissionDeniedError);
    await setPhoneSettings(A.ctx, est, { phoneEnabled: true, lat: HERE.lat, lng: HERE.lng, radiusM: 150, autoApply: true });
    expect((await getPhoneSettings(A.ctx, est)).autoApplyBy).toBe(A.userId);
    // Avant 6 h : rien.
    expect(await runClockAutoApply(new Date("2026-11-24T05:30:00+01:00"))).toEqual({ establishments: 0, applied: 0 });
    expect(await runClockAutoApply(new Date("2026-11-24T06:10:00+01:00"))).toMatchObject({ establishments: 1, applied: 1 });
    const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, shift.id));
    expect(s).toMatchObject({ actualStart: "09:58", actualEnd: "16:38", actualBreakMinutes: 30 });
    expect(s!.validatedAt).not.toBeNull();
    // Deuxième passe du même matin : déjà fait.
    expect(await runClockAutoApply(new Date("2026-11-24T06:25:00+01:00"))).toEqual({ establishments: 0, applied: 0 });
  });

  it("report automatique suspendu si la personne n'a plus les droits", async () => {
    await db.update(schema.memberships).set({ role: "staff" }).where(and(eq(schema.memberships.userId, A.userId), eq(schema.memberships.organizationId, A.org.id)));
    try {
      expect(await runClockAutoApply(new Date("2026-11-25T07:00:00+01:00"))).toEqual({ establishments: 0, applied: 0 });
      const skipped = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "clock.auto_apply_skipped")));
      expect(skipped).toHaveLength(1);
    } finally {
      await db.update(schema.memberships).set({ role: "owner" }).where(and(eq(schema.memberships.userId, A.userId), eq(schema.memberships.organizationId, A.org.id)));
    }
  });
});

describe("échanges de shift", () => {
  let evaShift: string, leoShift: string, evaShift2: string;
  const d1 = future(8), d2 = future(9);

  beforeAll(async () => {
    evaShift = (await createShift(A.ctx, { establishmentId: est, employeeId: eva, date: d1, startTime: "18:00", endTime: "23:00" })).id;
    evaShift2 = (await createShift(A.ctx, { establishmentId: est, employeeId: eva, date: d2, startTime: "11:00", endTime: "15:00" })).id;
    leoShift = (await createShift(A.ctx, { establishmentId: est, employeeId: leo, date: d2, startTime: "18:00", endTime: "23:30" })).id;
  });

  it("seulement sur un planning publié, son propre shift, un collègue qui a un compte", async () => {
    await expect(swapOptions(evaCtx, evaShift)).rejects.toThrow(/pas encore publié/);
    await setWeekPublished(A.ctx, est, d1, true);
    await setWeekPublished(A.ctx, est, d2, true);
    await expect(swapOptions(leoCtx, evaShift)).rejects.toThrow(/pas le vôtre/);
    const o = await swapOptions(evaCtx, evaShift);
    expect(o.colleagues.map((c) => c.name)).toEqual(["Léo Exemple"]);
    expect(o.colleagues[0]!.shifts.map((s) => s.id)).toEqual([leoShift]);
    await expect(proposeSwap(evaCtx, { shiftId: evaShift, toEmployeeId: max })).rejects.toThrow(/pas encore accès/);
    await expect(proposeSwap(evaCtx, { shiftId: evaShift, toEmployeeId: leo, counterShiftId: evaShift2 })).rejects.toThrow(/pas celui de ce collègue/);
    await expect(proposeSwap(B.ctx, { shiftId: evaShift, toEmployeeId: leo })).rejects.toThrow();
  });

  it("échange : le collègue accepte, le responsable valide, le planning change", async () => {
    const r = await proposeSwap(evaCtx, { shiftId: evaShift, toEmployeeId: leo, counterShiftId: leoShift, message: "Rendez-vous médical" });
    await expect(proposeSwap(evaCtx, { shiftId: evaShift, toEmployeeId: leo })).rejects.toThrow(/déjà en cours/);
    expect(await mySwapsToAnswer(leoCtx)).toBe(1);
    expect((await mySwaps(evaCtx)).sent[0]).toMatchObject({ status: "attente_collegue", to: "Léo Exemple" });
    await expect(answerSwap(evaCtx, r.id, true)).rejects.toThrow(/pas adressée/);
    await expect(decideSwap(A.ctx, r.id, true)).rejects.toThrow(/pas encore accepté/);
    await answerSwap(leoCtx, r.id, true);
    expect(await pendingSwapCount(A.ctx)).toBe(1);
    expect((await listSwaps(A.ctx, [est])).pending).toHaveLength(1);
    expect((await listSwaps({ ...A.ctx, establishmentIds: [est2] }, [est])).pending).toHaveLength(0);
    await expect(decideSwap(evaCtx, r.id, true)).rejects.toThrow(PermissionDeniedError);
    await expect(decideSwap(B.ctx, r.id, true)).rejects.toThrow();
    await decideSwap(A.ctx, r.id, true);
    const shifts = await db.select().from(schema.shifts).where(eq(schema.shifts.establishmentId, est));
    expect(shifts.find((s) => s.id === evaShift)).toMatchObject({ employeeId: leo, team: "Cuisine" });
    expect(shifts.find((s) => s.id === leoShift)).toMatchObject({ employeeId: eva, team: "Salle" });
    const weeks = await db.select().from(schema.planningWeeks).where(eq(schema.planningWeeks.establishmentId, est));
    expect(weeks.every((w) => w.changedAt !== null)).toBe(true);
    await expect(decideSwap(A.ctx, r.id, false)).rejects.toThrow(/déjà tranché/);
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "shift.swap")));
    expect(audit).toHaveLength(1);
  });

  it("refuse un échange qui créerait un chevauchement", async () => {
    // Eva a maintenant 11:00-15:00 et 18:00-23:30 le jour 2 ; Léo lui donne… non : Eva cède 11:00-15:00 à Léo, qui travaille 12:00-14:00.
    await createShift(A.ctx, { establishmentId: est, employeeId: leo, date: d2, startTime: "12:00", endTime: "14:00" });
    const r = await proposeSwap(evaCtx, { shiftId: evaShift2, toEmployeeId: leo });
    await answerSwap(leoCtx, r.id, true);
    await expect(decideSwap(A.ctx, r.id, true)).rejects.toThrow(/chevauchement/);
    await decideSwap(A.ctx, r.id, false, "Léo travaille déjà");
    expect((await mySwaps(evaCtx)).sent.find((x) => x.id === r.id)).toMatchObject({ status: "refusee", decisionNote: "Léo travaille déjà" });
  });

  it("un shift modifié après la demande : validation impossible, puis expiration automatique", async () => {
    const r = await proposeSwap(evaCtx, { shiftId: evaShift2, toEmployeeId: leo });
    await answerSwap(leoCtx, r.id, true);
    await updateShift(A.ctx, evaShift2, { establishmentId: est, employeeId: eva, date: d2, startTime: "11:30", endTime: "15:00" });
    await expect(decideSwap(A.ctx, r.id, true)).rejects.toThrow(/modifié depuis la demande/);
    expect(await expireStaleSwaps(future(0))).toBe(1);
    expect((await mySwaps(evaCtx)).sent.find((x) => x.id === r.id)).toMatchObject({ status: "expiree" });
  });

  it("le demandeur annule tant que rien n'est tranché", async () => {
    const r = await proposeSwap(evaCtx, { shiftId: evaShift2, toEmployeeId: leo });
    await expect(cancelSwap(leoCtx, r.id)).rejects.toThrow(SwapError);
    await cancelSwap(evaCtx, r.id);
    await expect(answerSwap(leoCtx, r.id, true)).rejects.toThrow(/n'attend plus/);
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createUser } from "@/lib/services/core/auth";
import { createShift } from "@/lib/services/team/planning";
import { ClockError } from "@/lib/services/team/clock-commun";
import {
  getPhoneSettings,
  myPhoneClock,
  phoneClockOpen,
  punchPhone,
  punchPhoneOffline,
  setPhoneSettings,
} from "@/lib/services/team/clock-telephone";
import { runClockAutoApply } from "@/lib/services/team/clock-validation";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

const SIG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

// Données fictives uniquement (coordonnées : centre de Paris, sans lien avec un établissement réel).
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, eva: string, leo: string, _max: string, evaCtx: AccessContext, _leoCtx: AccessContext;
const HERE = { lat: 48.8566, lng: 2.3522, accuracy: 15 };
const FAR = { lat: 48.8666, lng: 2.3522, accuracy: 15 };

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
  const mk = (firstName: string, team: string, e = est) =>
    createEmployee(A.ctx, {
      establishmentId: e,
      team,
      firstName,
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "12" },
    }).then((r) => r.id);
  eva = await mk("Eva", "Salle");
  leo = await mk("Léo", "Cuisine");
  _max = await mk("Max", "Salle");
  evaCtx = await staffUser(eva, "eva.appli@test.local");
  _leoCtx = await staffUser(leo, "leo.appli@test.local");
});
afterAll(async () => {
  await pool.end();
});

describe("pointage depuis le téléphone", () => {
  const T0 = new Date("2026-11-23T09:58:00+01:00");
  const at = (min: number) => new Date(T0.getTime() + min * 60_000);

  it("coupé par défaut ; réglage par un responsable de l'établissement seulement", async () => {
    await expect(punchPhone(evaCtx, { establishmentId: est, kind: "in", position: HERE }, T0, db, SIG)).rejects.toThrow(
      /on ne pointe pas avec son téléphone/,
    );
    await expect(
      setPhoneSettings(evaCtx, est, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      setPhoneSettings(B.ctx, est, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false }),
    ).rejects.toThrow();
    await expect(
      setPhoneSettings(A.ctx, est, { phoneEnabled: true, lat: 48.85, lng: null, radiusM: 150, autoApply: false }),
    ).rejects.toThrow(/latitude et la longitude/);
    await expect(
      setPhoneSettings(A.ctx, est, { phoneEnabled: true, lat: 48.85, lng: 2.35, radiusM: 5, autoApply: false }),
    ).rejects.toThrow(/30 m/);
    const mine = await myPhoneClock(evaCtx, T0);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ establishmentName: "Bistrot Appli", phoneEnabled: false, state: "absent" });
    expect(await phoneClockOpen(evaCtx, T0)).toBe(false);
  });

  it("sans zone : pointe d'où il veut, source « telephone », heure du serveur", async () => {
    await setPhoneSettings(A.ctx, est, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false });
    expect(await phoneClockOpen(evaCtx, T0)).toBe(true);
    const r = await punchPhone(evaCtx, { establishmentId: est, kind: "in", position: null }, T0, db, SIG);
    expect(r).toMatchObject({ firstName: "Eva", kind: "in", time: "09:58" });
    const [ev] = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.id, r.id));
    expect(ev).toMatchObject({ source: "telephone", status: "ok", geoDistanceM: null });
    // Un autre établissement de la même organisation : pas de fiche, refusé.
    await setPhoneSettings(A.ctx, est2, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false });
    await expect(
      punchPhone(evaCtx, { establishmentId: est2, kind: "in", position: null }, T0, db, SIG),
    ).rejects.toThrow(/vous ne travaill(?:ez|iez) pas ici/);
    // Max n'a pas de compte : le compte d'Eva ne pointe que pour Eva.
    expect((await myPhoneClock(evaCtx, at(1)))[0]).toMatchObject({
      state: "present",
      next: ["break_start", "out"],
      since: "09:58",
    });
    // Page restée ouverte pendant un pointage à la borne (tour 81) : le dernier pointage est nommé, sans parler de borne.
    await expect(
      punchPhone(evaCtx, { establishmentId: est, kind: "in", position: null }, at(5), db, SIG),
    ).rejects.toThrow(/Rien n'est enregistré : votre dernier pointage est « Arrivée » à 09 h 58\. .*bouton ci-dessous/);
  });

  it("avec zone : hors zone ou sans position refusé (tracé, sans la position), sur place accepté avec la distance", async () => {
    await setPhoneSettings(A.ctx, est, {
      phoneEnabled: true,
      lat: HERE.lat,
      lng: HERE.lng,
      radiusM: 150,
      autoApply: false,
    });
    expect(await getPhoneSettings(A.ctx, est)).toMatchObject({
      phoneEnabled: true,
      zone: { lat: 48.8566, lng: 2.3522, radiusM: 150 },
      autoApply: false,
    });
    await expect(
      punchPhone(evaCtx, { establishmentId: est, kind: "break_start", position: FAR }, at(120), db, SIG),
    ).rejects.toThrow(/1,1 km de l'établissement/);
    await expect(
      punchPhone(evaCtx, { establishmentId: est, kind: "break_start", position: null }, at(120), db, SIG),
    ).rejects.toThrow(/Position introuvable/);
    const refused = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "clock.phone_refused")));
    expect(refused).toHaveLength(2);
    expect(JSON.stringify(refused[0]!.after)).not.toMatch(/48\.8|2\.35/);
    const ok = await punchPhone(
      evaCtx,
      { establishmentId: est, kind: "break_start", position: { lat: 48.8567, lng: 2.3523, accuracy: 12 } },
      at(120),
      db,
      SIG,
    );
    const [ev] = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.id, ok.id));
    expect(ev).toMatchObject({ source: "telephone", geoDistanceM: 13, geoAccuracyM: 12 });
    await punchPhone(evaCtx, { establishmentId: est, kind: "break_end", position: HERE }, at(150), db, SIG);
    await punchPhone(evaCtx, { establishmentId: est, kind: "out", position: HERE }, at(400), db, SIG);
    // L'enchaînement reste imposé.
    await expect(
      punchPhone(evaCtx, { establishmentId: est, kind: "out", position: HERE }, at(402), db, SIG),
    ).rejects.toThrow(ClockError);
  });

  it("report automatique le lendemain matin, avec les droits de la personne qui l'a activé, une seule fois", async () => {
    const shift = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: "2026-11-23",
      startTime: "10:00",
      endTime: "17:00",
      breakMinutes: 30,
    });
    await expect(
      setPhoneSettings({ ...A.ctx, role: "chef" }, est, {
        phoneEnabled: true,
        lat: HERE.lat,
        lng: HERE.lng,
        radiusM: 150,
        autoApply: true,
      }),
    ).rejects.toThrow(PermissionDeniedError);
    await setPhoneSettings(A.ctx, est, {
      phoneEnabled: true,
      lat: HERE.lat,
      lng: HERE.lng,
      radiusM: 150,
      autoApply: true,
    });
    expect((await getPhoneSettings(A.ctx, est)).autoApplyBy).toBe(A.userId);
    // Avant 6 h : rien.
    expect(await runClockAutoApply(new Date("2026-11-24T05:30:00+01:00"))).toEqual({ establishments: 0, applied: 0 });
    // Serveur arrêté avant la fin : la journée n'est pas marquée faite, elle est reprise à la passe suivante (C12-088).
    await pool.query(`CREATE FUNCTION essai_arret() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'arrêt simulé'; END $$`);
    await pool.query(
      "CREATE TRIGGER essai_arret BEFORE UPDATE ON clock_qr_settings FOR EACH ROW EXECUTE FUNCTION essai_arret()",
    );
    try {
      await expect(runClockAutoApply(new Date("2026-11-24T06:10:00+01:00"))).rejects.toThrow();
    } finally {
      await pool.query("DROP TRIGGER essai_arret ON clock_qr_settings; DROP FUNCTION essai_arret()");
    }
    expect(
      (await db.select().from(schema.shifts).where(eq(schema.shifts.id, shift.id)))[0]!.validatedAt,
    ).not.toBeNull();
    expect(await runClockAutoApply(new Date("2026-11-24T06:20:00+01:00"))).toMatchObject({ establishments: 1 });
    const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, shift.id));
    expect(s).toMatchObject({ actualStart: "09:58", actualEnd: "16:38", actualBreakMinutes: 30 });
    expect(s!.validatedAt).not.toBeNull();
    // Deuxième passe du même matin : déjà fait.
    expect(await runClockAutoApply(new Date("2026-11-24T06:25:00+01:00"))).toEqual({ establishments: 0, applied: 0 });
  });

  it("report automatique suspendu si la personne n'a plus les droits", async () => {
    await db
      .update(schema.memberships)
      .set({ role: "staff" })
      .where(and(eq(schema.memberships.userId, A.userId), eq(schema.memberships.organizationId, A.org.id)));
    try {
      expect(await runClockAutoApply(new Date("2026-11-25T07:00:00+01:00"))).toEqual({ establishments: 0, applied: 0 });
      const skipped = await db
        .select()
        .from(schema.auditLog)
        .where(
          and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "clock.auto_apply_skipped")),
        );
      expect(skipped).toHaveLength(1);
    } finally {
      await db
        .update(schema.memberships)
        .set({ role: "owner" })
        .where(and(eq(schema.memberships.userId, A.userId), eq(schema.memberships.organizationId, A.org.id)));
    }
  });

  it("client suspendu : rien n'est marqué fait, la veille de la suspension est reprise à la réouverture (C14-275)", async () => {
    const shift = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: "2026-12-07",
      startTime: "10:00",
      endTime: "17:00",
      breakMinutes: 30,
    });
    await db.insert(schema.clockEvents).values(
      (["in", "out"] as const).map((kind) => ({
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: eva,
        day: "2026-12-07",
        kind,
        at: new Date(kind === "in" ? "2026-12-07T10:00:00+01:00" : "2026-12-07T16:00:00+01:00"),
        source: "manuel",
        createdBy: A.userId,
        reason: "essai",
      })),
    );
    await db
      .update(schema.clockQrSettings)
      .set({ autoAppliedDay: "2026-12-06" })
      .where(eq(schema.clockQrSettings.establishmentId, est));
    const suspendre = (suspendedAt: Date | null) =>
      db.update(schema.organizations).set({ suspendedAt }).where(eq(schema.organizations.id, A.org.id));
    await suspendre(new Date("2026-12-07T18:00:00+01:00"));
    try {
      expect(await runClockAutoApply(new Date("2026-12-08T07:00:00+01:00"))).toEqual({ establishments: 0, applied: 0 });
    } finally {
      await suspendre(null);
    }
    expect((await getPhoneSettings(A.ctx, est)).autoAppliedDay).toBe("2026-12-06");
    expect(await runClockAutoApply(new Date("2026-12-11T07:00:00+01:00"))).toEqual({ establishments: 1, applied: 1 });
    const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, shift.id));
    expect(s).toMatchObject({ actualStart: "10:00", actualEnd: "16:00" });
    expect((await getPhoneSettings(A.ctx, est)).autoAppliedDay).toBe("2026-12-10");

    // Coupé exprès puis remis en marche : il repart de la veille, sans reprendre l'ancien temps.
    const reglages = { phoneEnabled: true, lat: HERE.lat, lng: HERE.lng, radiusM: 150 };
    await setPhoneSettings(A.ctx, est, { ...reglages, autoApply: false });
    await setPhoneSettings(A.ctx, est, { ...reglages, autoApply: true });
    expect((await getPhoneSettings(A.ctx, est)).autoAppliedDay).toBeNull();
  });
});

describe("pointage du téléphone sans réseau (PERF-17, v0.643)", () => {
  it("heure du téléphone, « à valider », zone contrôlée, renvoi sans doublon, trop ancien ou futur refusé", async () => {
    const at = "2026-11-25T10:00:00+01:00";
    const now = new Date("2026-11-25T10:40:00+01:00");
    const input = { establishmentId: est, kind: "in" as const, at, position: HERE };
    await expect(punchPhoneOffline(_leoCtx, { ...input, position: FAR }, now, db, SIG)).rejects.toThrow(ClockError);
    await expect(punchPhoneOffline(_leoCtx, input, now, db, null)).rejects.toThrow(/Signature obligatoire/);
    await expect(
      punchPhoneOffline(_leoCtx, { ...input, at: "2026-11-25T11:00:00+01:00" }, now, db, SIG),
    ).rejects.toThrow(/futur/);
    await expect(punchPhoneOffline(_leoCtx, input, new Date("2026-11-28T10:00:00+01:00"), db, SIG)).rejects.toThrow(
      /trop ancien/,
    );
    const r = await punchPhoneOffline(_leoCtx, input, now, db, SIG);
    expect(r.duplicate).toBe(false);
    const [ev] = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.id, r.id));
    expect(ev).toMatchObject({ employeeId: leo, source: "hors_ligne", status: "a_valider", kind: "in" });
    expect(ev!.at.toISOString()).toBe("2026-11-25T09:00:00.000Z");
    expect(await punchPhoneOffline(_leoCtx, input, now, db, SIG)).toEqual({ id: r.id, duplicate: true });
    await expect(punchPhoneOffline(evaCtx, { ...input, establishmentId: est2 }, now, db, SIG)).rejects.toThrow(
      /vous ne travaill(?:ez|iez) pas ici/,
    );
  });
});

describe("salarié prêté : pointage par téléphone dans le restaurant du renfort (audit RH du 21/12, RH-19)", () => {
  const DAY = new Date("2026-11-30T10:05:00+01:00");
  it("un shift ce jour-là dans l'autre restaurant ouvre son pointage par téléphone, pas les autres jours", async () => {
    await setPhoneSettings(A.ctx, est2, { phoneEnabled: true, lat: null, lng: null, radiusM: null, autoApply: false });
    await expect(
      punchPhone(_leoCtx, { establishmentId: est2, kind: "in", position: null }, DAY, db, SIG),
    ).rejects.toThrow(/vous ne travaill(?:ez|iez) pas ici/);
    await createShift(A.ctx, {
      establishmentId: est2,
      employeeId: leo,
      date: "2026-11-30",
      startTime: "10:00",
      endTime: "15:00",
    });
    const next = new Date("2026-12-02T10:05:00+01:00");
    // Onglet « Pointer » : téléphone coupé chez lui, ouvert seulement le jour où il est prêté à l'annexe.
    const home = (await myPhoneClock(_leoCtx, next))[0]!;
    const setHome = (phoneEnabled: boolean) =>
      setPhoneSettings(A.ctx, est, { phoneEnabled, lat: null, lng: null, radiusM: null, autoApply: false });
    await setHome(false);
    expect([await phoneClockOpen(_leoCtx, DAY), await phoneClockOpen(_leoCtx, next)]).toEqual([true, false]);
    await setHome(home.phoneEnabled);
    const spots = await myPhoneClock(_leoCtx, DAY);
    // Arrivée oubliée (tour 133) : dite une heure après le début, seulement si son planning est publié.
    const oubli = async (hhmm: string) =>
      (await myPhoneClock(_leoCtx, new Date(`2026-11-30T${hhmm}:00+01:00`))).find((x) => x.establishmentId === est2)!
        .forgottenIn;
    expect(await oubli("11:30")).toBeNull();
    const semaine = { organizationId: A.ctx.organizationId, establishmentId: est2, weekStart: "2026-11-30" };
    await db.insert(schema.planningWeeks).values({ ...semaine, publishedAt: DAY });
    expect([await oubli("10:20"), await oubli("11:30")]).toEqual([null, "10:00"]);
    expect(spots.map((x) => [x.establishmentName, x.loan])).toEqual([
      ["Bistrot Appli", false],
      ["Annexe Appli", true],
    ]);
    const r = await punchPhone(_leoCtx, { establishmentId: est2, kind: "in", position: null }, DAY, db, SIG);
    const [ev] = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.id, r.id));
    expect(ev).toMatchObject({ establishmentId: est2, employeeId: leo, source: "telephone" });
    // Deux jours plus tard, pas de shift dans l'annexe : plus de pointage par téléphone là-bas.
    expect((await myPhoneClock(_leoCtx, next)).map((x) => x.establishmentName)).toEqual(["Bistrot Appli"]);
    await expect(
      punchPhone(_leoCtx, { establishmentId: est2, kind: "in", position: null }, next, db, SIG),
    ).rejects.toThrow(/vous ne travaill(?:ez|iez) pas ici/);
  });
});

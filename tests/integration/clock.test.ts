import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { addManualEvent, approveEvent, cancelEvent } from "@/lib/services/team/clock-corrections";
import { applyToPlanning } from "@/lib/services/team/clock-validation";
import { dayBoard, weekBoard } from "@/lib/services/team/clock-tableaux";
import { punch } from "@/lib/services/team/clock";
import { punchOffline } from "@/lib/services/team/clock-hors-ligne";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { testPng } from "../fixtures/png";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, eva: string, max: string, shiftEva: string;
const DAY = "2026-11-23";
const t = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00+01:00`);
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
/** Pointage à la borne : la signature est obligatoire depuis le retrait du code PIN (RHP-11, v0.598). */
const SIGNED = { signature: testPng() };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Pointage");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Pointage SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Pointage Paris" })).id;
  eva = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Eva",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
  max = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Max",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Commis", weeklyHours: "35", hourlyRateGross: "12" },
    })
  ).id;
  shiftEva = (
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: DAY,
      startTime: "11:00",
      endTime: "15:00",
      breakMinutes: 30,
    })
  ).id;
  await createShift(A.ctx, { establishmentId: est, employeeId: max, date: DAY, startTime: "10:00", endTime: "15:00" });
});
afterAll(async () => {
  await pool.end();
});

describe("Pointeuse", () => {
  it("borne : plus de code PIN, la signature est toujours exigée (RHP-11)", async () => {
    const withOldPin = { establishmentId: est, employeeId: eva, kind: "in", pin: "4827" } as unknown as Parameters<
      typeof punch
    >[1];
    await expect(punch(as("cuisine"), withOldPin, t("10:40"))).rejects.toThrow(/Signature obligatoire/);
    expect(await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.employeeId, eva))).toHaveLength(0);
  });

  it("borne : signature, enchaînement imposé, double appui refusé", async () => {
    const kitchen = as("cuisine");
    const r = await punch(
      kitchen,
      { establishmentId: est, employeeId: eva, kind: "in" },
      t("11:02"),
      undefined,
      null,
      SIGNED,
    );
    expect(r).toMatchObject({ firstName: "Eva", kind: "in", time: "11:02" });
    await expect(
      punch(kitchen, { establishmentId: est, employeeId: eva, kind: "in" }, t("11:03"), undefined, null, SIGNED),
    ).rejects.toThrow(/ne suit pas/);
    await expect(
      punch(
        kitchen,
        { establishmentId: est, employeeId: eva, kind: "break_start" },
        new Date(t("11:02").getTime() + 20_000),
        undefined,
        null,
        SIGNED,
      ),
    ).rejects.toThrow(/moins d'une minute/);
    await punch(
      kitchen,
      { establishmentId: est, employeeId: eva, kind: "break_start" },
      t("12:30"),
      undefined,
      null,
      SIGNED,
    );
    await punch(
      kitchen,
      { establishmentId: est, employeeId: eva, kind: "break_end" },
      t("13:00"),
      undefined,
      null,
      SIGNED,
    );
    await punch(kitchen, { establishmentId: est, employeeId: eva, kind: "out" }, t("15:05"), undefined, null, SIGNED);
    await expect(
      punch(as("staff"), { establishmentId: est, employeeId: eva, kind: "in" }, t("16:00"), undefined, null, SIGNED),
    ).rejects.toThrow(PermissionDeniedError);
  });

  it("hors ligne : enregistré « à valider », sans doublon, refusé si trop vieux", async () => {
    const item = { establishmentId: est, employeeId: max, kind: "in" as const, at: t("10:01").toISOString() };
    const a = await punchOffline(A.ctx, item, t("10:30"));
    const again = await punchOffline(A.ctx, item, t("10:31"));
    expect(again).toEqual({ id: a.id, duplicate: true });
    // RH-06 : renvoi du même pointage à quelques secondes près (réponse perdue) = doublon aussi.
    const near = await punchOffline(A.ctx, { ...item, at: t("10:02").toISOString() }, t("10:31"));
    expect(near).toEqual({ id: a.id, duplicate: true });
    await expect(
      punchOffline(A.ctx, { ...item, at: t("10:00", "2026-11-21").toISOString() }, t("10:30")),
    ).rejects.toThrow(/trop ancien/);
    await expect(punchOffline(A.ctx, { ...item, at: t("11:00").toISOString() }, t("10:30"))).rejects.toThrow(/futur/);
    let b = await dayBoard(A.ctx, est, DAY, t("16:00"));
    const maxRow = b.rows.find((r) => r.employee.id === max)!;
    expect(maxRow.pending).toBe(1);
    expect(maxRow.sessions).toHaveLength(0); // pas compté tant qu'il n'est pas validé
    await approveEvent(A.ctx, a.id, t("16:00"));
    b = await dayBoard(A.ctx, est, DAY, t("16:00"));
    expect(b.rows.find((r) => r.employee.id === max)!.issues).toContain("Départ non pointé");
  });

  it("Wi-Fi sans internet : le premier envoi arrivé 4 minutes en retard et sa copie gardée ne font qu'un pointage", async () => {
    const jour = "2026-11-26";
    const e = { establishmentId: est, employeeId: max };
    const tard = await punch(A.ctx, { ...e, kind: "in" }, t("10:04", jour), db, null, SIGNED);
    const copie = await punchOffline(A.ctx, { ...e, kind: "in", at: t("10:00", jour).toISOString() }, t("10:05", jour));
    expect(copie).toEqual({ id: tard.id, duplicate: true });
    // Un autre pointage entre les deux, ou un écart plus long : ce sont bien deux gestes.
    await punch(A.ctx, { ...e, kind: "break_start" }, t("12:00", jour), db, null, SIGNED);
    await punch(A.ctx, { ...e, kind: "break_end" }, t("12:02", jour), db, null, SIGNED);
    const fin = await punchOffline(
      A.ctx,
      { ...e, kind: "break_start", at: t("12:05", jour).toISOString() },
      t("12:20", jour),
    );
    expect(fin.duplicate).toBe(false);
    const avant = await punchOffline(
      A.ctx,
      { ...e, kind: "break_end", at: t("11:58", jour).toISOString() },
      t("12:20", jour),
    );
    expect(avant.duplicate).toBe(false);
  });

  it("hors ligne : la signature dessinée part avec le pointage (v0.542, RH-06)", async () => {
    // PNG minimal (8 octets de signature + IHDR) : reconnu comme image PNG.
    const png = Uint8Array.from(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
    const r = await punchOffline(
      A.ctx,
      // Autre jour : la journée du ${DAY} des tests suivants reste intacte.
      { establishmentId: est, employeeId: max, kind: "in", at: t("15:00", "2026-11-25").toISOString() },
      t("15:10", "2026-11-25"),
      db,
      png,
    );
    const [sig] = await db
      .select()
      .from(schema.clockEventSignatures)
      .where(eq(schema.clockEventSignatures.eventId, r.id));
    expect(sig?.mime).toBe("image/png");
  });

  it("journée : heures, écarts ; correction avec motif ; report dans le planning", async () => {
    let b = await dayBoard(A.ctx, est, DAY, t("16:00"));
    const evaRow = b.rows.find((r) => r.employee.id === eva)!;
    expect(evaRow.worked).toBe(213); // 11:02 → 15:05 moins 30 min de pause
    expect(evaRow.planned).toBe(210);
    expect(evaRow.issues).toEqual([]);
    await expect(
      addManualEvent(A.ctx, { employeeId: max, kind: "out", day: DAY, time: "15:00", reason: "" }, t("16:00")),
    ).rejects.toThrow(/Motif/);
    const out = await addManualEvent(
      A.ctx,
      { employeeId: max, kind: "out", day: DAY, time: "15:00", reason: "Oubli, confirmé par le chef" },
      t("16:00"),
    );
    expect(out.at.toISOString()).toBe(t("15:00").toISOString());
    const r = await applyToPlanning(A.ctx, est, DAY, t("16:00"));
    expect(r.applied).toBe(2);
    const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, shiftEva));
    expect(s).toMatchObject({ actualStart: "11:02", actualEnd: "15:05", actualBreakMinutes: 30 });
    expect(s!.validatedAt).not.toBeNull();
    await cancelEvent(A.ctx, out.id, "Erreur de saisie", t("16:05"));
    b = await dayBoard(A.ctx, est, DAY, t("16:05"));
    const maxRow = b.rows.find((x) => x.employee.id === max)!;
    expect(maxRow.events.find((e) => e.id === out.id)!.status).toBe("annule");
    await expect(cancelEvent(A.ctx, out.id, "encore", t("16:06"))).rejects.toThrow(/déjà annulé/);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.organizationId, A.ctx.organizationId));
    expect(audit.some((x) => x.action === "clock.cancel")).toBe(true);
    expect(JSON.stringify(audit)).not.toMatch(/"4827"|pin":/i); // le code ne doit jamais figurer comme valeur
  });

  it("semaine et cloisonnement", async () => {
    const w = await weekBoard(A.ctx, est, DAY);
    expect(w.days[0]).toBe(DAY);
    expect(w.rows.find((r) => r.employee.id === eva)!.worked).toBe(213);
    await expect(dayBoard(B.ctx, est, DAY)).rejects.toThrow(PermissionDeniedError);
    await expect(
      punch(B.ctx, { establishmentId: est, employeeId: eva, kind: "in" }, t("16:00"), undefined, null, SIGNED),
    ).rejects.toThrow();
  });
});

describe("Pointeuse : appuis simultanés (TEC-006)", () => {
  it("trois « arrivée » simultanées pour le même salarié : un seul pointage enregistré", async () => {
    const zoe = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Zoé",
        birthName: "Course",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveuse",
          weeklyHours: "35",
          hourlyRateGross: "12",
        },
      })
    ).id;
    const at = t("10:00", "2026-11-24");
    const results = await Promise.allSettled(
      [0, 1, 2].map(() =>
        punch(as("cuisine"), { establishmentId: est, employeeId: zoe, kind: "in" }, at, undefined, null, SIGNED),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const events = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.employeeId, zoe));
    expect(events.map((e) => e.kind)).toEqual(["in"]);
  });
});

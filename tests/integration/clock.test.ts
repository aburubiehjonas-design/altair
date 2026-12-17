import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import {
  ClockError,
  addManualEvent,
  applyToPlanning,
  approveEvent,
  cancelEvent,
  dayBoard,
  kioskRoster,
  pinList,
  punch,
  punchOffline,
  setPin,
  weekBoard,
} from "@/lib/services/team/clock";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, eva: string, max: string, shiftEva: string;
const DAY = "2026-11-23";
const t = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00+01:00`);
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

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
  it("code PIN : refuse les codes simples, n'est jamais stocké en clair", async () => {
    await expect(setPin(A.ctx, eva, "1234")).rejects.toThrow(/simple/);
    await setPin(A.ctx, eva, "4827");
    await setPin(A.ctx, max, "5931");
    const [row] = await db.select().from(schema.clockPins).where(eq(schema.clockPins.employeeId, eva));
    expect(row!.pinHash).not.toContain("4827");
    expect((await pinList(A.ctx, est)).filter((p) => p.hasPin)).toHaveLength(2);
    await expect(setPin(as("chef"), eva, "4827")).rejects.toThrow(PermissionDeniedError);
    await expect(setPin(B.ctx, eva, "4827")).rejects.toThrow(ClockError);
  });

  it("borne : bon code, enchaînement imposé, double appui refusé", async () => {
    const kitchen = as("cuisine");
    const r = await punch(kitchen, { establishmentId: est, employeeId: eva, kind: "in", pin: "4827" }, t("11:02"));
    expect(r).toMatchObject({ firstName: "Eva", kind: "in", time: "11:02" });
    await expect(
      punch(kitchen, { establishmentId: est, employeeId: eva, kind: "in", pin: "4827" }, t("11:03")),
    ).rejects.toThrow(/ne suit pas/);
    await expect(
      punch(
        kitchen,
        { establishmentId: est, employeeId: eva, kind: "break_start", pin: "4827" },
        new Date(t("11:02").getTime() + 20_000),
      ),
    ).rejects.toThrow(/moins d'une minute/);
    await punch(kitchen, { establishmentId: est, employeeId: eva, kind: "break_start", pin: "4827" }, t("12:30"));
    await punch(kitchen, { establishmentId: est, employeeId: eva, kind: "break_end", pin: "4827" }, t("13:00"));
    await punch(kitchen, { establishmentId: est, employeeId: eva, kind: "out", pin: "4827" }, t("15:05"));
    const roster = await kioskRoster(kitchen, est, t("15:10"));
    expect(roster.people.find((p) => p.id === eva)).toMatchObject({ state: "parti", next: ["in"], label: "Eva E." });
    await expect(
      punch(as("staff"), { establishmentId: est, employeeId: eva, kind: "in", pin: "4827" }, t("16:00")),
    ).rejects.toThrow(PermissionDeniedError);
  });

  it("mauvais code : bloqué après 5 erreurs", async () => {
    for (let i = 0; i < 4; i++)
      await expect(
        punch(A.ctx, { establishmentId: est, employeeId: max, kind: "in", pin: "0001" }, t("09:55")),
      ).rejects.toThrow("Code incorrect.");
    await expect(
      punch(A.ctx, { establishmentId: est, employeeId: max, kind: "in", pin: "0001" }, t("09:55")),
    ).rejects.toThrow(/bloqué 5 minutes/);
    await expect(
      punch(A.ctx, { establishmentId: est, employeeId: max, kind: "in", pin: "5931" }, t("09:57")),
    ).rejects.toThrow(/réessayez/);
    expect((await pinList(A.ctx, est, t("09:57"))).find((p) => p.id === max)!.locked).toBe(true);
  });

  it("mauvais code : des essais simultanés ne contournent pas le blocage", async () => {
    // Établissement à part : n'influence pas les tableaux des autres tests.
    const co2 = await createCompany(A.ctx, { legalName: "Pointage Bis SAS" });
    const est2 = (await createEstablishment(A.ctx, { companyId: co2.id, name: "Pointage Lyon" })).id;
    const noa = (
      await createEmployee(A.ctx, {
        establishmentId: est2,
        team: "Salle",
        firstName: "Noa",
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "12",
        },
      })
    ).id;
    await setPin(A.ctx, noa, "7351");
    const tries = Array.from({ length: 12 }, (_, i) => String(1000 + i * 7));
    const results = await Promise.allSettled(
      tries.map((pin) => punch(A.ctx, { establishmentId: est2, employeeId: noa, kind: "in", pin }, t("09:00"))),
    );
    const messages = results.map((r) => (r.status === "rejected" ? String((r.reason as Error).message) : "accepté"));
    // Au plus 5 codes réellement vérifiés (4 « Code incorrect. » + celui qui bloque) ; tous les autres refusés sans vérification.
    expect(messages.filter((m) => m === "Code incorrect.")).toHaveLength(4);
    expect(messages.filter((m) => /bloqué 5 minutes/.test(m))).toHaveLength(1);
    expect(messages.filter((m) => /réessayez/.test(m))).toHaveLength(7);
    expect((await pinList(A.ctx, est2, t("09:01"))).find((p) => p.id === noa)!.locked).toBe(true);
    await expect(
      punch(A.ctx, { establishmentId: est2, employeeId: noa, kind: "in", pin: "7351" }, t("09:02")),
    ).rejects.toThrow(/réessayez/);
    // Après le délai : le bon code passe et remet le compteur à zéro.
    await punch(A.ctx, { establishmentId: est2, employeeId: noa, kind: "in", pin: "7351" }, t("09:06"));
    const [row] = await db.select().from(schema.clockPins).where(eq(schema.clockPins.employeeId, noa));
    expect(row).toMatchObject({ failedAttempts: 0, lockedUntil: null });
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
    await expect(kioskRoster(B.ctx, est)).rejects.toThrow(PermissionDeniedError);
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
    await setPin(A.ctx, zoe, "6284");
    const at = t("10:00", "2026-11-24");
    const results = await Promise.allSettled(
      [0, 1, 2].map(() => punch(as("cuisine"), { establishmentId: est, employeeId: zoe, kind: "in", pin: "6284" }, at)),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const events = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.employeeId, zoe));
    expect(events.map((e) => e.kind)).toEqual(["in"]);
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { punch } from "@/lib/services/team/clock";
import { setPhoneSettings } from "@/lib/services/team/clock-telephone";
import { matchingShifts, validateEmargement, validateMatching } from "@/lib/services/team/emargement";
import { runMissedClockAlerts } from "@/lib/services/team/missed-clock";
import { verifyAuditChain } from "@/lib/services/core/audit-chain";
import { completeMyFile, myMissingFields, quickHire } from "@/lib/services/account/onboarding";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { loadAccessContext } from "@/lib/services/core/access";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";
import { testPng } from "../fixtures/png";

// Données fictives uniquement (audit RH lot 2 : R-17 et R-18).
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, ana: string, bob: string, cyd: string;
const PNG = testPng();
const contract = {
  kind: "cdi" as const,
  startDate: "2026-01-01",
  position: "Serveur",
  weeklyHours: "35",
  hourlyRateGross: "12",
};
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lot2");
  B = await makeTenant("Voisin2");
  const co = await createCompany(A.ctx, { legalName: "Lot2 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Lot2 Paris" })).id;
  ana = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Ana",
      birthName: "Exemple",
      contract,
    })
  ).id;
  bob = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Bob",
      birthName: "Fictif",
      contract,
    })
  ).id;
  cyd = (
    await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Cyd", birthName: "Essai", contract })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Fin de mois : valider d'un coup ce qui colle (R-17)", () => {
  const DAY = "2026-11-24";
  it("valide seulement les journées pointées à un quart d'heure près", async () => {
    for (const id of [ana, bob, cyd])
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: id,
        date: DAY,
        startTime: "11:00",
        endTime: "15:00",
        breakMinutes: 0,
      });
    const k = as("cuisine");
    // Ana : 10 h 55 → 15 h 10, colle. Bob : 11 h 40 → 15 h 00, ne colle pas. Cyd : pas pointé.
    await punch(k, { establishmentId: est, employeeId: ana, kind: "in" }, at(DAY, "10:55"), undefined, null, {
      signature: PNG,
    });
    await punch(k, { establishmentId: est, employeeId: ana, kind: "out" }, at(DAY, "15:10"), undefined, null, {
      signature: PNG,
    });
    await punch(k, { establishmentId: est, employeeId: bob, kind: "in" }, at(DAY, "11:40"), undefined, null, {
      signature: PNG,
    });
    await punch(k, { establishmentId: est, employeeId: bob, kind: "out" }, at(DAY, "15:00"), undefined, null, {
      signature: PNG,
    });
    const now = at("2026-11-26", "10:00");
    const items = await matchingShifts(A.ctx, est, "2026-11-23", "2026-11-29", now);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ actualStart: "10:55", actualEnd: "15:10", date: DAY });
    expect(items[0]!.name).toBeTruthy();
    await expect(validateMatching(as("staff"), est, "2026-11-23", "2026-11-29", now)).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(validateMatching(B.ctx, est, "2026-11-23", "2026-11-29", now)).rejects.toThrow();
    const r = await validateMatching(A.ctx, est, "2026-11-23", "2026-11-29", now);
    expect(r).toEqual({ validated: 1, errors: [] });
    const rows = await db
      .select()
      .from(schema.shifts)
      .where(and(eq(schema.shifts.establishmentId, est), eq(schema.shifts.date, DAY)));
    expect(rows.find((s) => s.employeeId === ana)).toMatchObject({ actualStart: "10:55", actualEnd: "15:10" });
    expect(rows.find((s) => s.employeeId === ana)!.validatedAt).not.toBeNull();
    expect(rows.filter((s) => s.employeeId !== ana).every((s) => s.validatedAt === null)).toBe(true);
    expect(await matchingShifts(A.ctx, est, "2026-11-23", "2026-11-29", now)).toHaveLength(0);
  });
});

describe("Valider beaucoup de journées en une fois (audit vitesse, tour 21)", () => {
  it("chaque journée validée une fois, refus nommés dans l'ordre, journal intact", async () => {
    const ids: string[] = [];
    for (let d = 1; d <= 12; d++)
      ids.push(
        (
          await createShift(A.ctx, {
            establishmentId: est,
            employeeId: ana,
            date: `2026-10-${String(d).padStart(2, "0")}`,
            startTime: "11:00",
            endTime: "15:00",
            breakMinutes: 0,
          })
        ).id,
      );
    const heures = { actualStart: "11:05", actualEnd: "15:00", actualBreakMinutes: 0 };
    const r = await validateEmargement(
      A.ctx,
      ids.map((shiftId, i) => ({ shiftId, ...heures, ...(i === 2 || i === 9 ? { actualEnd: "11:05" } : {}) })),
    );
    expect(r.validated).toBe(10);
    expect(r.failed).toEqual([ids[2], ids[9]]);
    expect(r.errors[0]).toContain("03/10");
    expect(r.errors[1]).toContain("10/10");
    const lignes = async () =>
      (
        await db
          .select({ id: schema.auditLog.entityId })
          .from(schema.auditLog)
          .where(
            and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "shift.validate")),
          )
      ).filter((l) => ids.includes(l.id!));
    expect(await lignes()).toHaveLength(10);
    // Le même shift coché deux fois : validé une fois, une seule ligne au journal, aucun refus.
    const deux = { shiftId: ids[2]!, ...heures };
    expect(await validateEmargement(A.ctx, [deux, deux])).toEqual({ validated: 2, errors: [], failed: [] });
    expect(await lignes()).toHaveLength(11);
    expect((await verifyAuditChain(A.ctx)).ok).toBe(true);
  });
});

describe("Oubli de pointage signalé (R-18)", () => {
  const DAY = "2026-12-01"; // mardi
  it("rappel une seule fois, semaine publiée seulement, rien pour qui a pointé", async () => {
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: ana,
      date: DAY,
      startTime: "11:00",
      endTime: "15:00",
      breakMinutes: 0,
    });
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: bob,
      date: DAY,
      startTime: "11:00",
      endTime: "15:00",
      breakMinutes: 0,
    });
    await punch(
      as("cuisine"),
      { establishmentId: est, employeeId: bob, kind: "in" },
      at(DAY, "10:58"),
      undefined,
      null,
      { signature: PNG },
    );
    // Semaine pas publiée : personne n'est prévenu.
    expect(await runMissedClockAlerts(at(DAY, "11:20"))).toEqual({ sent: 0, establishments: 0 });
    await db.insert(schema.planningWeeks).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      weekStart: "2026-11-30",
      publishedAt: at(DAY, "08:00"),
    });
    // Trop tôt (11 h 10) : rien.
    expect((await runMissedClockAlerts(at(DAY, "11:10"))).sent).toBe(0);
    // Panne simulée pendant l'envoi : le shift n'est pas marqué prévenu, le rappel part à la passe suivante (C12-027).
    await db.execute(sql`ALTER TABLE notifications ADD CONSTRAINT zz_panne CHECK (kind <> 'oubli_pointage') NOT VALID`);
    try {
      await expect(runMissedClockAlerts(at(DAY, "11:20"))).rejects.toThrow();
    } finally {
      await db.execute(sql`ALTER TABLE notifications DROP CONSTRAINT zz_panne`);
    }
    await accesArrete(A.ctx.organizationId, true);
    expect((await runMissedClockAlerts(at(DAY, "11:20"))).sent).toBe(0);
    await accesArrete(A.ctx.organizationId, false);
    expect(await runMissedClockAlerts(at(DAY, "11:20"))).toEqual({ sent: 1, establishments: 1 });
    expect((await runMissedClockAlerts(at(DAY, "11:40"))).sent).toBe(0);
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.organizationId, A.ctx.organizationId),
          eq(schema.notifications.kind, "oubli_pointage"),
        ),
      );
    expect(notes).toHaveLength(1);
    expect(notes[0]!.title).toContain("Ana EXEMPLE");
    const [s] = await db
      .select()
      .from(schema.shifts)
      .where(and(eq(schema.shifts.employeeId, ana), eq(schema.shifts.date, DAY)));
    expect(s!.missedClockAlertAt).not.toBeNull();
  });

  it("le rappel du salarié ouvre l'écran « Pointer » quand le pointage au téléphone est activé, sinon son planning", async () => {
    const cydUser = (await makeTenant("Cyd2")).ctx.userId;
    await db.insert(schema.memberships).values({
      organizationId: A.ctx.organizationId,
      userId: cydUser,
      role: "staff",
    });
    await db.update(schema.employees).set({ userId: cydUser }).where(eq(schema.employees.id, cyd));
    const mine = () =>
      db
        .select()
        .from(schema.notifications)
        .where(and(eq(schema.notifications.userId, cydUser), eq(schema.notifications.kind, "oubli_pointage")));
    const late = async (startTime: string, endTime: string, hhmm: string) => {
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: cyd,
        date: DAY,
        startTime,
        endTime,
        breakMinutes: 0,
      });
      expect((await runMissedClockAlerts(at(DAY, hhmm))).sent).toBe(1);
    };
    await late("12:00", "14:00", "12:20");
    expect(await mine()).toEqual([expect.objectContaining({ href: "/mon-planning" })]);
    await setPhoneSettings(A.ctx, est, {
      phoneEnabled: true,
      lat: null,
      lng: null,
      radiusM: null,
      autoApply: false,
    });
    await late("18:00", "22:00", "18:20");
    const phone = (await mine()).find((n) => n.title.includes("18 h 00"));
    expect(phone).toMatchObject({ href: "/mon-planning/pointer" });
    expect(phone!.body).toContain("Pointez avec votre téléphone");
  });

  it("responsable lui-même en retard : son rappel, pas une seconde alerte à son nom (audit notifications, tour 25)", async () => {
    const mine = async () =>
      (
        await db
          .select()
          .from(schema.notifications)
          .where(and(eq(schema.notifications.userId, A.ctx.userId), eq(schema.notifications.kind, "oubli_pointage")))
      ).length;
    await db.update(schema.employees).set({ userId: A.ctx.userId }).where(eq(schema.employees.id, ana));
    const before = await mine();
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: ana,
      date: DAY,
      startTime: "19:00",
      endTime: "22:00",
      breakMinutes: 0,
    });
    expect((await runMissedClockAlerts(at(DAY, "19:20"))).sent).toBe(1);
    expect(await mine()).toBe(before + 1);
    await db.update(schema.employees).set({ userId: null }).where(eq(schema.employees.id, ana));
  });
});

describe("Embauche en 8 champs, le salarié complète sa fiche (R-13)", () => {
  it("crée salarié et contrat depuis le poste, ouvre l'accès, puis le salarié remplit seulement ce qui manque", async () => {
    await expect(
      quickHire(as("staff"), {
        establishmentId: est,
        firstName: "Eli",
        birthName: "Rapide",
        position: "Chef de partie",
        kind: "cdi",
        startDate: "2026-12-01",
        weeklyHours: "35",
        hourlyRateGross: "12,50",
        email: "eli.rapide@test.local",
        sendAccess: true,
      }),
    ).rejects.toThrow(PermissionDeniedError);
    const r = await quickHire(A.ctx, {
      establishmentId: est,
      firstName: "Eli",
      birthName: "Rapide",
      position: "Chef de partie",
      kind: "cdi",
      startDate: "2026-12-01",
      weeklyHours: "35",
      hourlyRateGross: "12,50",
      email: "eli.rapide@test.local",
      sendAccess: true,
    });
    expect(r.employee.team).toBe("Cuisine");
    expect(r.access?.token).toBeTruthy();
    const [k] = await db
      .select()
      .from(schema.employeeContracts)
      .where(eq(schema.employeeContracts.employeeId, r.employee.id));
    expect(k).toMatchObject({ position: "Chef de partie", level: "III", step: "1", kind: "cdi" });
    const s = await acceptInvite(r.access!.token!, "MotDePasseEli-2026", { ip: "203.0.113.9", userAgent: "vitest" });
    const me = (await loadAccessContext(s.userId, A.ctx.organizationId))!;
    expect(await myMissingFields(me)).toEqual([
      "birthDate",
      "birthPlace",
      "nationality",
      "addressLine",
      "postalCode",
      "city",
      "emergencyContact",
      "emergencyPhone",
      "socialSecurity",
      "iban",
    ]);
    await expect(completeMyFile(me, { socialSecurity: "123" })).rejects.toThrow(/sécurité sociale invalide/);
    await expect(completeMyFile(me, { birthDate: "2126-04-12" })).rejects.toThrow(/pas encore passée/);
    const filled = await completeMyFile(me, {
      birthDate: "1995-04-12",
      city: "Paris",
      iban: "FR76 3000 6000 0112 3456 7890 189",
    });
    expect(filled).toEqual(["birthDate", "city", "iban"]);
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, r.employee.id));
    expect(row!.ibanEnc).toBeTruthy();
    expect(row!.ibanEnc).not.toContain("FR76");
    // Déjà rempli : jamais écrasé par le salarié.
    await expect(completeMyFile(me, { city: "Lyon" })).rejects.toThrow(/Rien de nouveau/);
    expect((await db.select().from(schema.employees).where(eq(schema.employees.id, r.employee.id)))[0]!.city).toBe(
      "Paris",
    );
    // Rue d'une autre ville : le code postal et la ville la suivent (avant, « 12 rue de Lyon » restait à Paris).
    expect(await completeMyFile(me, { addressLine: "12 rue Mercière", postalCode: "69002", city: "Lyon" })).toEqual([
      "addressLine",
      "postalCode",
      "city",
    ]);
    // Adresse complète : la ville ne bouge plus sans la rue, ni la rue elle-même.
    await expect(
      completeMyFile(me, { addressLine: "1 rue de Rivoli", postalCode: "75001", city: "Paris" }),
    ).rejects.toThrow(/Rien de nouveau/);
    const [moved] = await db.select().from(schema.employees).where(eq(schema.employees.id, r.employee.id));
    expect([moved!.addressLine, moved!.postalCode, moved!.city]).toEqual(["12 rue Mercière", "69002", "Lyon"]);
    // Deux envois en même temps : un seul compte, l'autre le dit.
    const twice = await Promise.allSettled([
      completeMyFile(me, { emergencyContact: "Alice" }),
      completeMyFile(me, { emergencyContact: "Bruno" }),
    ]);
    expect(twice.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.organizationId, A.ctx.organizationId),
          eq(schema.notifications.kind, "fiche_completee"),
        ),
      );
    expect(notes.length).toBeGreaterThan(0);
    expect(notes[0]!.href).toBe(`/equipe/${r.employee.id}`);
  });
});

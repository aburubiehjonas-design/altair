import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { and, eq, gt } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addContract, endContract, endReasonsFor } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { leftAfterExit, setEmployeeArchived } from "@/lib/services/team/team-depart";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { punch } from "@/lib/services/team/clock";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { monthCloseView } from "@/lib/services/finance/month-close";
import { workedDays } from "@/lib/services/team/hour-bank";
import { leaveDetail } from "@/lib/services/team/leave";
import { payrollMonth } from "@/lib/services/team/payroll";
import { runEmployeeExits } from "@/lib/services/team/employee-exit";
import { createUser } from "@/lib/services/core/auth";
import type { AccessContext, Role } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
let n = 0;
const as = (role: Role): AccessContext => ({ ...A.ctx, role });
const cdi = {
  kind: "cdi",
  startDate: "2026-01-05",
  position: "Commis de cuisine",
  weeklyHours: "39",
  hourlyRateGross: "12,50",
  level: "I",
  step: "2",
} as const;

async function employee(opts: { email?: boolean } = {}) {
  n++;
  const e = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Cuisine",
    firstName: `Sortie${n}`,
    birthName: "Fictif",
    email: opts.email ? `sortie${n}@test.local` : undefined,
    contract: cdi,
  });
  const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, e.id));
  return { id: e.id, contractId: c!.id };
}
/** Relie la fiche à un compte membre de A avec le rôle donné (responsable salarié). */
async function linkMember(employeeId: string, role: Role) {
  n++;
  const userId = await createUser({
    email: `resp${n}@test.local`,
    displayName: `Resp ${n}`,
    password: "MotDePasseTest-123",
  });
  await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role });
  await db.update(schema.employees).set({ userId }).where(eq(schema.employees.id, employeeId));
  return userId;
}
const membership = async (userId: string, orgId = A.org.id) =>
  (
    await db
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.organizationId, orgId)))
  )[0];
const pinOf = async (employeeId: string) =>
  (await db.select().from(schema.clockPins).where(eq(schema.clockPins.employeeId, employeeId)))[0];
const userOf = async (employeeId: string) =>
  (
    await db
      .select({ userId: schema.employees.userId })
      .from(schema.employees)
      .where(eq(schema.employees.id, employeeId))
  )[0]!.userId!;
const auditFor = (employeeId: string, action: string) =>
  db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entityId, employeeId), eq(schema.auditLog.action, action)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Sorties");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Sorties SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Sorties Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});
/** Code PIN d'avant v0.598 (ALTAIR n'en crée plus, RHP-11) : la sortie le supprime toujours s'il en reste un. */
const legacyPin = (employeeId: string) =>
  db.insert(schema.clockPins).values({ organizationId: A.org.id, employeeId, pinHash: "ancien", updatedBy: A.userId });

describe("Sortie d'un salarié : accès ALTAIR et code PIN retirés", () => {
  it("fin de contrat passée : fiche sortie, appartenance supprimée, invitation annulée, sessions fermées, PIN supprimé, audit", async () => {
    const e = await employee({ email: true });
    await grantEmployeeAccess(A.ctx, e.id);
    await legacyPin(e.id);
    const userId = await userOf(e.id);
    await db.insert(schema.sessions).values({
      id: `sess-exit-${e.id}`,
      userId,
      organizationId: A.org.id,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    expect(await membership(userId)).toBeDefined();
    expect(await pinOf(e.id)).toBeDefined();

    const r = await endContract(A.ctx, e.contractId, { endDate: "2026-10-31", endReason: "demission" });
    expect(r.exited).toEqual({ membership: "revoked", pinRemoved: true });
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, e.id));
    expect(row!.archivedAt).not.toBeNull();
    expect(row!.userId).toBe(userId); // le lien reste pour l'historique
    expect(await membership(userId)).toBeUndefined();
    expect(await pinOf(e.id)).toBeUndefined();
    expect(await db.select().from(schema.sessions).where(eq(schema.sessions.userId, userId))).toHaveLength(0);
    const invites = await db.select().from(schema.accountInvites).where(eq(schema.accountInvites.userId, userId));
    expect(invites.length).toBeGreaterThan(0);
    expect(invites.every((i) => i.usedAt !== null)).toBe(true);
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
    expect(user).toBeDefined(); // le compte lui-même n'est pas supprimé
    const [audit] = await auditFor(e.id, "employee.exit_offboard");
    expect(audit!.organizationId).toBe(A.org.id);
    expect(audit!.userId).toBe(A.userId);
    expect(audit!.after).toMatchObject({ membership: "revoked", revokedRole: "staff", pinRemoved: true });
    // Les UUID (aléatoires) peuvent contenir « 4827 » : on les retire avant de vérifier que le PIN n'est pas journalisé.
    expect(
      JSON.stringify(audit!.after).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ""),
    ).not.toContain("4827");
    // La borne refuse ce salarié, et aucun nouveau code ne peut lui être donné.
    await expect(punch(A.ctx, { establishmentId: est, employeeId: e.id, kind: "in" })).rejects.toThrow(/ne pointe pas/);
  });

  it("fin de contrat à venir : rien n'est retiré tant que la date n'est pas passée", async () => {
    const e = await employee({ email: true });
    await grantEmployeeAccess(A.ctx, e.id);
    await legacyPin(e.id);
    const r = await endContract(A.ctx, e.contractId, { endDate: "2099-06-30", endReason: "demission" });
    expect(r.exited).toBeNull();
    expect(await membership(await userOf(e.id))).toBeDefined();
    expect(await pinOf(e.id)).toBeDefined();
  });

  it("shifts déjà posés après le dernier jour : comptés et signalés, jamais supprimés ; rien si un contrat suit", async () => {
    const e = await employee();
    for (const date of ["2099-06-30", "2099-07-02", "2099-07-05"])
      await db.insert(schema.shifts).values({
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: e.id,
        team: "Cuisine",
        date,
        startTime: "10:00",
        endTime: "15:00",
        breakMinutes: 0,
        createdBy: A.ctx.userId,
      });
    // Absences posées après la date (C02-287) : une journée en deux moitiés compte un jour, un repos n'est pas signalé.
    await db.insert(schema.planningAbsences).values(
      [
        ["2099-06-30", "conge_paye", "journee"],
        ["2099-07-06", "conge_paye", "matin"],
        ["2099-07-06", "maladie", "apres_midi"],
        ["2099-07-07", "conge_paye", "journee"],
        ["2099-07-08", "repos_hebdo", "journee"],
      ].map(([date, kind, part]) => ({
        organizationId: A.org.id,
        employeeId: e.id,
        date: date!,
        kind: kind as "conge_paye",
        part: part!,
        createdBy: A.ctx.userId,
      })),
    );
    const r = await endContract(A.ctx, e.contractId, { endDate: "2099-06-30", endReason: "demission" });
    expect(r.shiftsLeft).toEqual({ count: 2, first: "2099-07-02" });
    expect(r.absencesLeft).toEqual({ count: 2, first: "2099-07-06" });
    expect(await db.select().from(schema.shifts).where(eq(schema.shifts.employeeId, e.id))).toHaveLength(3);
    await addContract(A.ctx, e.id, { ...cdi, startDate: "2099-07-01" });
    const again = await endContract(A.ctx, e.contractId, { endDate: "2099-06-30", endReason: "demission" });
    expect([again.shiftsLeft, again.absencesLeft]).toEqual([null, null]);
  });

  it("heures prévues après le départ : hors de la préparation de la paie, sauf service pointé ou validé (C02-179)", async () => {
    const e = await employee();
    const shift = (date: string, validatedAt: Date | null = null) =>
      db.insert(schema.shifts).values({
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: e.id,
        team: "Cuisine",
        date,
        startTime: "10:00",
        endTime: "15:00",
        breakMinutes: 0,
        createdBy: A.ctx.userId,
        validatedAt,
      });
    const counted = async () =>
      (
        await db
          .select({ date: schema.shifts.date })
          .from(schema.shifts)
          .where(and(eq(schema.shifts.employeeId, e.id), expectedShift()))
          .orderBy(schema.shifts.date)
      ).map((x) => x.date);
    await shift("2026-10-09");
    await shift("2026-10-12");
    await shift("2026-10-13");
    await shift("2026-10-14", new Date());
    await db.insert(schema.clockEvents).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: e.id,
      kind: "in",
      at: new Date("2026-10-13T08:00:00Z"),
      day: "2026-10-13",
      source: "borne",
      createdBy: A.ctx.userId,
    });
    expect(await counted()).toHaveLength(4);
    await endContract(A.ctx, e.contractId, { endDate: "2026-10-10", endReason: "demission" });
    expect(await counted()).toEqual(["2026-10-09", "2026-10-13", "2026-10-14"]);
    // Réembauché ce jour-là : le service est de nouveau attendu.
    await addContract(A.ctx, e.id, { ...cdi, startDate: "2026-10-12" });
    expect(await counted()).toHaveLength(4);
  });

  it("CDD fini, sorti des effectifs, la personne continue : ses shifts passés sont signalés en fin de mois (C02-181)", async () => {
    const e = await employee();
    const rouge = async () =>
      (await monthCloseView(A.ctx, est, "2026-10")).checks.find((c) => c.key === "apres-contrat")?.detail ?? null;
    await db.insert(schema.shifts).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: e.id,
      team: "Cuisine",
      date: "2026-10-22",
      startTime: "10:00",
      endTime: "15:00",
      breakMinutes: 0,
      createdBy: A.ctx.userId,
    });
    expect(await rouge()).toBeNull();
    await endContract(A.ctx, e.contractId, { endDate: "2026-10-20", endReason: "demission" });
    expect(await rouge()).toContain("(22/10) : heures non comptées");
    await addContract(A.ctx, e.id, { ...cdi, startDate: "2026-10-21" });
    expect(await rouge()).toBeNull();
  });

  it("motif de fin : seulement ceux qui existent pour ce type de contrat (C02-222)", async () => {
    const codes = (kind: string) => endReasonsFor(kind).map((r) => r.code);
    expect(codes("cdi")).toEqual(expect.arrayContaining(["demission", "licenciement", "rupture_conventionnelle"]));
    expect(codes("cdi")).not.toContain("fin_cdd");
    expect(codes("cdd")).toEqual(expect.arrayContaining(["fin_cdd", "rupture_anticipee", "faute_grave"]));
    expect(codes("cdd")).not.toContain("licenciement");
    expect(codes("cdd")).not.toContain("rupture_conventionnelle");
    expect(endReasonsFor("cdd").find((r) => r.code === "faute_grave")?.label).toBe("Rupture pour faute grave");
    expect(codes("apprentissage")).toEqual(expect.arrayContaining(["fin_cdd", "rupture_anticipee"]));
    const e = await employee();
    await expect(endContract(A.ctx, e.contractId, { endDate: "2026-10-20", endReason: "fin_cdd" })).rejects.toThrow(
      /« Fin de CDD » n'existe pas pour ce type de contrat \(CDI\)/,
    );
    await endContract(A.ctx, e.contractId, { endDate: "2026-10-20", endReason: "faute_grave" });
    const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.id, e.contractId));
    expect(c).toMatchObject({ endDate: "2026-10-20", endReason: "faute_grave" });
  });

  it("bande d'heures : l'année gardée en mémoire est refaite après une sortie, sans autre changement (C02-179)", async () => {
    const [a, b] = [await employee(), await employee()];
    await db.insert(schema.shifts).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: a.id,
      team: "Cuisine",
      date: "2026-10-27",
      startTime: "10:00",
      endTime: "15:00",
      breakMinutes: 0,
      createdBy: A.ctx.userId,
    });
    const minutes = async () =>
      (await workedDays(A.ctx, [a.id, b.id], "2026-01-01", "2026-12-31", db)).reduce((t, d) => t + d.minutes, 0);
    expect(await minutes()).toBe(300);
    await endContract(A.ctx, a.contractId, { endDate: "2026-10-25", endReason: "demission" });
    expect(await minutes()).toBe(0);
  });

  it("congé resté au planning après le départ : hors de l'export de paie et du solde de congés (C02-180)", async () => {
    const e = await employee();
    for (const date of ["2026-10-08", "2026-10-20", "2026-10-21"])
      await db.insert(schema.planningAbsences).values({
        organizationId: A.org.id,
        employeeId: e.id,
        date,
        kind: "conge_paye",
        createdBy: A.ctx.userId,
      });
    const read = async () => {
      const { rows } = await payrollMonth(A.ctx, est, "2026-10");
      const { row } = (await leaveDetail(A.ctx, e.id, { today: "2026-11-02" }))!;
      return { paie: rows.find((r) => r.employee.id === e.id)?.absences.conge_paye, solde: Number(row.cp!.total) };
    };
    const before = await read();
    expect(before.paie).toBe(3);
    await endContract(A.ctx, e.contractId, { endDate: "2026-10-10", endReason: "demission" });
    const after = await read();
    expect(after.paie).toBe(1);
    await db
      .delete(schema.planningAbsences)
      .where(and(eq(schema.planningAbsences.employeeId, e.id), gt(schema.planningAbsences.date, "2026-10-10")));
    expect(await read()).toEqual(after); // le même solde qu'en retirant ces congés à la main
  });

  it("fiche d'un salarié sorti : les shifts posés après son départ restent signalés (C02-175)", async () => {
    const e = await employee();
    const shift = (date: string) =>
      db
        .insert(schema.shifts)
        .values({
          organizationId: A.org.id,
          establishmentId: est,
          employeeId: e.id,
          team: "Cuisine",
          date,
          startTime: "10:00",
          endTime: "15:00",
          breakMinutes: 0,
          createdBy: A.ctx.userId,
        })
        .returning({ id: schema.shifts.id });
    await shift("2026-10-30");
    const [late] = await shift("2099-07-02");
    expect(await leftAfterExit(A.ctx, e.id)).toBeNull(); // encore dans l'équipe
    await endContract(A.ctx, e.contractId, { endDate: "2026-10-31", endReason: "demission" });
    expect((await leftAfterExit(A.ctx, e.id))?.shifts).toEqual({ count: 1, first: "2099-07-02" });
    expect(await leftAfterExit(B.ctx, e.id)).toBeNull();
    await expect(leftAfterExit(as("accountant"), e.id)).rejects.toThrow();
    await db.delete(schema.shifts).where(eq(schema.shifts.id, late!.id));
    expect(await leftAfterExit(A.ctx, e.id)).toBeNull();
  });

  it("planificateur : le lendemain de la fin, la fiche sort et l'accès et le PIN sont retirés (audit sans auteur), une seule fois", async () => {
    const e = await employee({ email: true });
    await grantEmployeeAccess(A.ctx, e.id);
    await legacyPin(e.id);
    await endContract(A.ctx, e.contractId, { endDate: "2099-12-31", endReason: "demission" });
    const userId = await userOf(e.id);
    await runEmployeeExits("2099-12-31"); // dernier jour du contrat : encore dans les effectifs
    expect((await db.select().from(schema.employees).where(eq(schema.employees.id, e.id)))[0]!.archivedAt).toBeNull();
    expect(await membership(userId)).toBeDefined();
    expect(await pinOf(e.id)).toBeDefined();
    const exited = await runEmployeeExits("2100-01-01");
    expect(exited).toBeGreaterThanOrEqual(1);
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, e.id));
    expect(row!.archivedAt).not.toBeNull();
    expect(await membership(userId)).toBeUndefined();
    expect(await pinOf(e.id)).toBeUndefined();
    const [audit] = await auditFor(e.id, "employee.exit_offboard");
    expect(audit!.userId).toBeNull();
    expect(audit!.after).toMatchObject({ by: "scheduler", membership: "revoked" });
    expect(await runEmployeeExits("2100-01-01")).toBe(0);
  });

  it("planificateur : un CDD arrivé à échéance perd toujours son accès et ses sessions, quel que soit son rôle", async () => {
    n++;
    const next = new Date().getFullYear() + 1;
    const e = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: `Cdd${n}`,
      birthName: "Fictif",
      contract: {
        kind: "cdd",
        cddReason: "accroissement",
        startDate: `${next}-06-01`,
        endDate: `${next}-08-31`,
        position: "Acheteur",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    });
    const userId = await linkMember(e.id, "purchasing");
    await db
      .insert(schema.sessions)
      .values({ userId, organizationId: A.org.id, id: `t-${n}`, expiresAt: new Date(Date.now() + 86_400_000) });
    await runEmployeeExits(`${next}-09-01`);
    expect(await membership(userId)).toBeUndefined();
    expect(await db.select().from(schema.sessions).where(eq(schema.sessions.userId, userId))).toHaveLength(0);
    const [audit] = await auditFor(e.id, "employee.exit_offboard");
    expect(audit!.after).toMatchObject({ by: "scheduler", membership: "revoked", revokedRole: "purchasing" });
  });

  it("accès conservé faute de droits suffisants : les responsables des membres sont prévenus", async () => {
    const e = await employee();
    await linkMember(e.id, "purchasing");
    n++;
    const mgrUser = await createUser({
      email: `mgr${n}@test.local`,
      displayName: `Mgr ${n}`,
      password: "MotDePasseTest-123",
    });
    await db.insert(schema.memberships).values({ userId: mgrUser, organizationId: A.org.id, role: "manager" });
    const r = await endContract({ ...A.ctx, userId: mgrUser, role: "manager" }, e.contractId, {
      endDate: "2026-09-30",
      endReason: "demission",
    });
    expect(r.exited?.membership).toBe("kept_role");
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.organizationId, A.org.id), eq(schema.notifications.userId, A.ctx.userId)));
    const alert = notes.find((x) => x.title.startsWith("Accès à retirer"))!;
    expect(alert.title).toBeTruthy();
    // Nom corrigé ensuite (C16-322) : l'accès reste ouvert, l'alerte aussi. Elle s'éteint quand l'accès est retiré.
    const unread = async () => {
      await settleSolvedAlerts();
      const [x] = await db.select().from(schema.notifications).where(eq(schema.notifications.id, alert.id));
      return !x!.readAt;
    };
    await db.update(schema.employees).set({ firstName: "Prénom corrigé" }).where(eq(schema.employees.id, e.id));
    expect(await unread()).toBe(true);
    const userId = new URLSearchParams(alert.href!.split("?")[1]).get("membre")!;
    await db.delete(schema.memberships).where(eq(schema.memberships.userId, userId));
    expect(await unread()).toBe(false);
  });

  it("planificateur : un salarié sans contrat ou avec un contrat suivant n'est pas sorti", async () => {
    const noContract = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Sans",
      birthName: "Contrat",
    });
    const e = await employee();
    await endContract(A.ctx, e.contractId, { endDate: "2099-03-31", endReason: "demission" });
    await addContract(A.ctx, e.id, { ...cdi, startDate: "2099-04-01" });
    await runEmployeeExits("2099-04-15");
    for (const id of [noContract.id, e.id]) {
      const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
      expect(row!.archivedAt, id).toBeNull();
    }
  });

  it("sortie manuelle (archivage) : même retrait ; la réintégration ne rend ni l'accès ni le code", async () => {
    const e = await employee({ email: true });
    await grantEmployeeAccess(A.ctx, e.id);
    await legacyPin(e.id);
    const userId = await userOf(e.id);
    await expect(setEmployeeArchived(A.ctx, e.id, true)).rejects.toThrow(/encore en cours/);
    // Contrat terminé à une date passée mais archivage déjà fait : la fin de contrat sort la fiche, l'archivage manuel est idempotent.
    await endContract(A.ctx, e.contractId, { endDate: "2026-02-28", endReason: "demission" });
    await setEmployeeArchived(A.ctx, e.id, false);
    expect(await membership(userId)).toBeUndefined();
    expect(await pinOf(e.id)).toBeUndefined();
    const again = await setEmployeeArchived(A.ctx, e.id, true);
    expect(again.exited).toEqual({ membership: "none", pinRemoved: false });
    expect(await auditFor(e.id, "employee.exit_offboard")).toHaveLength(1);
  });

  it("un responsable salarié perd aussi l'accès ; le propriétaire et un administrateur (hors propriétaire) le gardent, audit à l'appui", async () => {
    const director = await employee();
    const dirUser = await linkMember(director.id, "director");
    await legacyPin(director.id);
    // Un responsable (sans members.manage) ne retire pas l'accès d'un directeur ; le code PIN est quand même supprimé.
    const r0 = await endContract(as("manager"), director.contractId, { endDate: "2026-09-30", endReason: "demission" });
    expect(r0.exited).toEqual({ membership: "kept_role", pinRemoved: true });
    expect((await membership(dirUser))?.role).toBe("director");
    const director2 = await employee();
    const dir2User = await linkMember(director2.id, "director");
    const r1 = await endContract(as("admin"), director2.contractId, { endDate: "2026-09-30", endReason: "demission" });
    expect(r1.exited).toEqual({ membership: "revoked", pinRemoved: false });
    expect(await membership(dir2User)).toBeUndefined();

    const admin = await employee();
    const adminUser = await linkMember(admin.id, "admin");
    await legacyPin(admin.id);
    const r2 = await endContract(as("director"), admin.contractId, { endDate: "2026-09-30", endReason: "demission" });
    expect(r2.exited).toEqual({ membership: "kept_admin", pinRemoved: true });
    expect((await membership(adminUser))?.role).toBe("admin");
    const [kept] = await auditFor(admin.id, "employee.exit_access_kept");
    expect(kept!.after).toMatchObject({ membership: "kept_admin" });

    const owner = await employee();
    const ownerUser = await linkMember(owner.id, "owner");
    const r3 = await endContract(A.ctx, owner.contractId, { endDate: "2026-09-30", endReason: "demission" });
    expect(r3.exited?.membership).toBe("kept_owner");
    expect(await membership(ownerUser)).toBeDefined();

    const self = await employee();
    await db.update(schema.employees).set({ userId: A.userId }).where(eq(schema.employees.id, self.id));
    const r4 = await endContract(A.ctx, self.contractId, { endDate: "2026-09-30", endReason: "demission" });
    expect(r4.exited?.membership).toBe("kept_owner");
    expect(await membership(A.userId)).toBeDefined();
  });

  it("seule l'appartenance à l'organisation du salarié est retirée : son accès à une autre organisation reste", async () => {
    const e = await employee();
    const userId = await linkMember(e.id, "chef");
    await db.insert(schema.memberships).values({ userId, organizationId: B.org.id, role: "manager" });
    await db
      .insert(schema.sessions)
      .values({ id: `sess-b-${e.id}`, userId, organizationId: B.org.id, expiresAt: new Date(Date.now() + 86_400_000) });
    await endContract(A.ctx, e.contractId, { endDate: "2026-09-30", endReason: "demission" });
    expect(await membership(userId)).toBeUndefined();
    expect(await membership(userId, B.org.id)).toBeDefined();
    expect(
      await db
        .select()
        .from(schema.sessions)
        .where(and(eq(schema.sessions.userId, userId), eq(schema.sessions.organizationId, B.org.id))),
    ).toHaveLength(1);
  });

  it("planificateur : à l'échéance, l'accès est retiré quel que soit l'auteur de la fin (administrateur saisi par un directeur, directeur sur sa propre fin)", async () => {
    const admin = await employee();
    const adminUser = await linkMember(admin.id, "admin");
    await legacyPin(admin.id);
    n++;
    const dirUser = await createUser({
      email: `dir${n}@test.local`,
      displayName: `Dir ${n}`,
      password: "MotDePasseTest-123",
    });
    await db.insert(schema.memberships).values({ userId: dirUser, organizationId: A.org.id, role: "director" });
    await endContract({ ...A.ctx, userId: dirUser, role: "director" }, admin.contractId, {
      endDate: "2098-05-31",
      endReason: "demission",
    });
    await runEmployeeExits("2098-06-01");
    expect(
      (await db.select().from(schema.employees).where(eq(schema.employees.id, admin.id)))[0]!.archivedAt,
    ).not.toBeNull();
    expect(await membership(adminUser)).toBeUndefined();
    expect(await pinOf(admin.id)).toBeUndefined();
    const [off] = await auditFor(admin.id, "employee.exit_offboard");
    expect(off!.after).toMatchObject({ membership: "revoked", revokedRole: "admin", by: "scheduler" });

    const self = await employee();
    const selfUser = await linkMember(self.id, "director");
    await endContract({ ...A.ctx, userId: selfUser, role: "director" }, self.contractId, {
      endDate: "2098-05-31",
      endReason: "demission",
    });
    await runEmployeeExits("2098-06-01");
    expect(await membership(selfUser)).toBeUndefined();
    const [offSelf] = await auditFor(self.id, "employee.exit_offboard");
    expect(offSelf!.after).toMatchObject({ membership: "revoked", by: "scheduler" });
  });

  it("un responsable limité à un établissement ne retire pas lui-même l'accès d'un chef qui voit tous les établissements", async () => {
    // Un responsable limité à un établissement ne retire pas l'accès d'un chef qui voit tous les établissements.
    const chef = await employee();
    const chefUser = await linkMember(chef.id, "chef");
    await db
      .update(schema.memberships)
      .set({ allEstablishments: true })
      .where(and(eq(schema.memberships.userId, chefUser), eq(schema.memberships.organizationId, A.org.id)));
    const r = await endContract({ ...A.ctx, role: "manager", establishmentIds: [est] }, chef.contractId, {
      endDate: "2026-09-30",
      endReason: "demission",
    });
    expect(r.exited?.membership).toBe("kept_scope");
    expect(await membership(chefUser)).toBeDefined();
  });

  it("planificateur : un salarié réintégré après la fin de son contrat n'est pas ressorti ; une fin trop ancienne n'est pas rattrapée", async () => {
    const e = await employee({ email: true });
    await endContract(A.ctx, e.contractId, { endDate: "2026-03-31", endReason: "demission" });
    await setEmployeeArchived(A.ctx, e.id, false);
    expect(await runEmployeeExits("2026-04-02")).toBe(0);
    await runEmployeeExits(todayParis());
    expect((await db.select().from(schema.employees).where(eq(schema.employees.id, e.id)))[0]!.archivedAt).toBeNull();
    // Le nouveau contrat s'ajoute normalement.
    const [next] = await db
      .select()
      .from(schema.employeeContracts)
      .where(eq(schema.employeeContracts.id, (await addContract(A.ctx, e.id, { ...cdi, startDate: "2097-01-01" })).id));
    await endContract(A.ctx, next!.id, { endDate: "2097-06-30", endReason: "demission" });
    await runEmployeeExits("2097-07-01");
    expect(
      (await db.select().from(schema.employees).where(eq(schema.employees.id, e.id)))[0]!.archivedAt,
    ).not.toBeNull();

    // Fin saisie à l'avance mais planificateur arrêté plus de 7 jours : la fiche reste à sortir à la main.
    const old = await employee();
    await endContract(A.ctx, old.contractId, { endDate: "2096-01-31", endReason: "demission" });
    await runEmployeeExits("2096-02-20");
    expect((await db.select().from(schema.employees).where(eq(schema.employees.id, old.id)))[0]!.archivedAt).toBeNull();
  });
});

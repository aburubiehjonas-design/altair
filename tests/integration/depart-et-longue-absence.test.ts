import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { addContract, endContract } from "@/lib/services/team/team-contrats";
import { leftAfterExit } from "@/lib/services/team/team-depart";
import { clearPlanningAfterExit } from "@/lib/services/team/planning-apres-depart";
import { freeAbsentShifts, shiftsOfAbsentees } from "@/lib/services/team/planning-shifts-absents";
import { exitDay, runEmployeeExits } from "@/lib/services/team/employee-exit";
import { myLastDay, runExitNotices } from "@/lib/services/team/depart-annonce";
import { contractDates, myEmployee, myLongLeave } from "@/lib/services/team/my-employee";
import { createShift } from "@/lib/services/team/planning";
import { moveAbsences, setAbsence } from "@/lib/services/team/planning-absences";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { sendForSignature } from "@/lib/services/team/planning-signatures";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { punch } from "@/lib/services/team/clock";
import { loadAccessContext } from "@/lib/services/core/access";
import { longLeaveOn, weekAway } from "@/lib/team/long-leave";
import { addDays, mondayOf, weekDates } from "@/lib/team/planning";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { testPng } from "../fixtures/png";

// Données fictives uniquement. Appli Planning, tours 186 à 188 : départ d'un salarié et longues absences.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string,
  other: string,
  n = 0;
// Mercredi 10/06/2026, 14:00 à Paris.
const NOW = new Date("2026-06-10T12:00:00Z");
const TODAY = "2026-06-10";
const cdi = {
  kind: "cdi" as const,
  startDate: "2026-01-01",
  position: "Serveur",
  weeklyHours: "35",
  hourlyRateGross: "13",
};

async function person() {
  n++;
  const { id } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: `Depart${n}`,
    birthName: "Exemple",
    email: `depart${n}@test.local`,
    contract: cdi,
  });
  await grantEmployeeAccess(A.ctx, id, undefined, ["planning"], "soleil75-paris");
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  await db.update(schema.users).set({ passwordMustChange: false }).where(eq(schema.users.id, e!.userId!));
  const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, id));
  return { id, userId: e!.userId!, contractId: c!.id };
}
const shift = (employeeId: string, date: string, startTime = "18:00", endTime = "23:00", establishmentId = est) =>
  createShift(A.ctx, { establishmentId, employeeId, date, startTime, endTime });
const row = async (id: string) => (await db.select().from(schema.employees).where(eq(schema.employees.id, id)))[0]!;
/** Envois (e-mail, téléphone) retenus : l'alerte est restée dans la cloche. */
const muted = async (userId: string) =>
  (
    await db
      .select()
      .from(schema.notificationDeliveries)
      .where(
        and(
          eq(schema.notificationDeliveries.userId, userId),
          eq(schema.notificationDeliveries.error, "Gardée dans la cloche."),
        ),
      )
  ).length;

beforeAll(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  await resetTestDatabase();
  A = await makeTenant("Departs");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Departs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Departs Paris" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Departs Lyon" })).id;
});
afterAll(async () => {
  vi.useRealTimers();
  await pool.end();
});

describe("tour 186 : le dernier jour", () => {
  it("service du dernier soir : le départ se pointe après minuit, la sortie attend midi", async () => {
    const e = await person();
    await shift(e.id, TODAY, "18:00", "01:00");
    await endContract(A.ctx, e.contractId, { endDate: TODAY, endReason: "demission" });
    const punchAt = async (iso: string, kind: "in" | "out") => {
      vi.setSystemTime(new Date(iso));
      return punch(A.ctx, { establishmentId: est, employeeId: e.id, kind }, new Date(iso), db, null, {
        signature: testPng(),
      });
    };
    await punchAt("2026-06-10T16:00:00Z", "in");
    const late = new Date("2026-06-10T23:05:00Z"); // 01:05 à Paris, le lendemain
    expect(exitDay(late)).toBe(TODAY);
    await runEmployeeExits(exitDay(late));
    expect((await row(e.id)).archivedAt).toBeNull();
    await punchAt("2026-06-10T23:05:00Z", "out");
    const noon = new Date("2026-06-11T10:00:00Z");
    expect(exitDay(noon)).toBe("2026-06-11");
    expect(await runEmployeeExits(exitDay(noon))).toBe(1);
    expect((await row(e.id)).archivedAt).not.toBeNull();
    vi.setSystemTime(NOW);
  });

  it("planning d'après le départ : shifts à pourvoir, absences retirées, le reste intact", async () => {
    const e = await person(),
      last = "2026-06-19";
    const kept = await shift(e.id, "2026-06-18");
    const gone = await shift(e.id, "2026-06-22", "11:00", "15:00");
    await setAbsence(A.ctx, { employeeId: e.id, date: "2026-06-24", until: "2026-06-25", kind: "conge_paye" });
    expect(await leftAfterExit(A.ctx, e.id)).toBeNull();
    await expect(clearPlanningAfterExit(A.ctx, e.id)).rejects.toThrow("Aucune fin de contrat");
    await endContract(A.ctx, e.contractId, { endDate: last, endReason: "demission" });
    // Signalé dès que la fin est saisie, sans attendre qu'il soit parti.
    expect(await leftAfterExit(A.ctx, e.id)).toEqual({
      lastDay: last,
      shifts: { count: 1, first: "2026-06-22" },
      absences: { count: 2, first: "2026-06-24" },
    });
    await expect(clearPlanningAfterExit(B.ctx, e.id)).rejects.toThrow("introuvable");
    await expect(clearPlanningAfterExit({ ...A.ctx, role: "staff" }, e.id)).rejects.toThrow();
    expect(await clearPlanningAfterExit(A.ctx, e.id)).toEqual({ lastDay: last, shifts: 1, absences: 2, elsewhere: 0 });
    const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, gone.id));
    expect(s).toMatchObject({ employeeId: null, team: "Salle", startTime: "11:00" });
    const [k] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, kept.id));
    expect(k!.employeeId).toBe(e.id);
    expect(await leftAfterExit(A.ctx, e.id)).toBeNull();
    expect(await clearPlanningAfterExit(A.ctx, e.id)).toMatchObject({ shifts: 0, absences: 0 });
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, e.id), eq(schema.auditLog.action, "planning.clear_after_exit")));
    expect(audits).toHaveLength(1);
  });

  it("prêté ailleurs : un responsable limité à son restaurant ne touche pas aux autres, et le sait", async () => {
    const e = await person();
    await shift(e.id, "2026-06-22");
    await db.insert(schema.shifts).values({
      organizationId: A.org.id,
      establishmentId: other,
      employeeId: e.id,
      team: "Salle",
      date: "2026-06-23",
      startTime: "11:00",
      endTime: "15:00",
      breakMinutes: 0,
      createdBy: A.userId,
    });
    await endContract(A.ctx, e.contractId, { endDate: "2026-06-19", endReason: "demission" });
    const r = await clearPlanningAfterExit({ ...A.ctx, role: "manager", establishmentIds: [est] }, e.id);
    expect(r).toMatchObject({ shifts: 1, elsewhere: 1 });
  });

  it("accueil : le dernier jour n'est rappelé qu'une fois l'alerte partie", async () => {
    const e = await person(),
      end = addDays(TODAY, 5);
    await db.insert(schema.employeeFiles).values({
      organizationId: A.org.id,
      employeeId: e.id,
      category: "bulletin",
      title: "Bulletin fictif",
      fileName: "b.pdf",
      mime: "application/pdf",
      size: 1,
      data: Buffer.from("x"),
      visibleToEmployee: true,
      uploadedBy: A.userId,
    } as never);
    await endContract(A.ctx, e.contractId, { endDate: end, endReason: "demission" });
    const seen = async (day: string) => myLastDay(await row(e.id), await contractDates(A.org.id, e.id), day);
    expect(await seen(TODAY)).toBeNull();
    const tomorrow = new Date(NOW.getTime() + 25 * 3_600_000);
    vi.setSystemTime(tomorrow);
    expect(await runExitNotices(tomorrow)).toBe(1);
    expect(await seen("2026-06-11")).toBe(end);
    expect(await seen(addDays(end, 1))).toBe(end);
    expect(await seen(addDays(end, 2))).toBeNull();
    // Un contrat suit : plus rien à rappeler.
    await addContract(A.ctx, e.id, { ...cdi, startDate: addDays(end, 1) });
    expect(await seen("2026-06-11")).toBeNull();
    vi.setSystemTime(NOW);
  });
});

describe("tour 187 : absences après la fin du contrat", () => {
  it("refusées comme un shift, posées, déplacées ou acceptées", async () => {
    const e = await person();
    await endContract(A.ctx, e.contractId, { endDate: "2026-06-19", endReason: "demission" });
    const set = (date: string, until = date) =>
      setAbsence(A.ctx, { employeeId: e.id, date, until, kind: "conge_paye" });
    await expect(set("2026-06-18", "2026-06-22")).rejects.toThrow("Contrat terminé le 19/06/2026");
    await set("2026-06-18", "2026-06-19");
    const rows = await db
      .select({ id: schema.planningAbsences.id })
      .from(schema.planningAbsences)
      .where(eq(schema.planningAbsences.employeeId, e.id));
    expect(rows).toHaveLength(2);
    await expect(
      moveAbsences(
        A.ctx,
        rows.map((r) => r.id),
        { dayOffset: 7 },
      ),
    ).rejects.toThrow("Contrat terminé");
    await addContract(A.ctx, e.id, { ...cdi, startDate: "2026-06-20" });
    await set("2026-06-22");
  });
});

describe("tour 188 : longue absence", () => {
  const days = (from: string, to: string, kind: string) => {
    const out = [];
    for (let d = from; d <= to; d = addDays(d, 1)) out.push({ date: d, kind, part: "journee" });
    return out;
  };
  it("reprise : repos de la semaine compris, prolongation et congés à la suite", () => {
    const sick = days("2026-06-01", "2026-06-19", "maladie");
    expect(longLeaveOn(sick, TODAY)).toEqual({
      kind: "maladie",
      from: "2026-06-01",
      to: "2026-06-19",
      returnOn: "2026-06-20",
    });
    const rest = [
      ...sick,
      ...days("2026-06-20", "2026-06-21", "repos_hebdo"),
      ...days("2026-06-22", "2026-06-26", "conge_paye"),
    ];
    expect(longLeaveOn(rest, TODAY)?.returnOn).toBe("2026-06-27");
    const more = [...sick, ...days("2026-06-22", "2026-10-11", "conge_maternite")];
    expect(longLeaveOn(more, TODAY)).toMatchObject({ kind: "maladie", to: "2026-10-11" });
    expect(longLeaveOn(more, "2026-07-01")).toMatchObject({ kind: "conge_maternite" });
    // Trop courte, finie, pas commencée, ou séparée par une reprise.
    expect(longLeaveOn(days("2026-06-08", "2026-06-12", "maladie"), TODAY)).toBeNull();
    expect(longLeaveOn(sick, "2026-06-20")).toBeNull();
    expect(longLeaveOn(sick, "2026-05-30")).toBeNull();
    expect(longLeaveOn([...sick, ...days("2026-08-01", "2026-08-30", "maladie")], TODAY)?.to).toBe("2026-06-19");
    expect(longLeaveOn(days("2026-06-01", "2026-06-30", "conge_paye"), TODAY)).toBeNull();
  });

  it("semaine entière d'absence, et elle seule", () => {
    const mon = mondayOf(TODAY);
    const week = weekDates(mon).map((date, i) => ({ date, kind: i > 4 ? "repos_hebdo" : "maladie", part: "journee" }));
    expect(weekAway(mon, [], week)).toBe(true);
    expect(weekAway(mon, [{}], week)).toBe(false);
    expect(weekAway(mon, [], week.slice(1))).toBe(false);
    expect(
      weekAway(
        mon,
        [],
        week.map((x) => ({ ...x, kind: "repos_hebdo" })),
      ),
    ).toBe(false);
  });

  it("en arrêt : planning publié gardé dans la cloche, reprise connue avant la publication ; un collègue est prévenu", async () => {
    const e = await person(),
      mate = await person();
    await setAbsence(A.ctx, { employeeId: e.id, date: "2026-06-01", until: "2026-08-30", kind: "maladie" });
    await shift(mate.id, "2026-06-16");
    const ctx = (await loadAccessContext(e.userId, A.org.id))!;
    expect(await myLongLeave((await myEmployee(ctx))!, TODAY)).toMatchObject({ returnOn: "2026-08-31" });
    await setWeekPublished(A.ctx, est, "2026-06-15", true);
    const title = "Planning publié : semaine du 15/06";
    const bell = async (userId: string) =>
      db
        .select()
        .from(schema.notifications)
        .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.title, title)));
    expect(await bell(e.userId)).toHaveLength(1);
    expect(await bell(mate.userId)).toHaveLength(1);
    expect(await muted(e.userId)).toBeGreaterThan(0);
    expect(await muted(mate.userId)).toBe(0);
  });

  it("mois à signer envoyé d'office : la demande l'attend sans le déranger ; envoyée par le responsable, elle sonne", async () => {
    const e = await person();
    await setAbsence(A.ctx, { employeeId: e.id, date: "2026-05-04", until: "2026-08-30", kind: "conge_maternite" });
    await sendForSignature(A.ctx, est, "mois", "2026-05-01", [e.id], db, { quietOn: TODAY });
    const kept = await muted(e.userId);
    expect(kept).toBeGreaterThan(0);
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    await sendForSignature(A.ctx, est, "mois", "2026-05-01", [e.id], db);
    expect(await muted(e.userId)).toBe(kept);
    vi.setSystemTime(NOW);
  });
});

describe("tour 239 : longue absence posée sur un planning déjà fait", () => {
  it("les shifts des semaines suivantes sont comptés, puis rendus à pourvoir en un geste", async () => {
    const e = await person();
    const past = await shift(e.id, "2026-06-09");
    const near = await shift(e.id, "2026-06-12");
    const far = await shift(e.id, "2026-07-17");
    const half = await shift(e.id, "2026-06-13");
    const away = await shift(e.id, "2026-06-20", "18:00", "23:00", other);
    const mine = async (ctx = A.ctx, from = "2026-06-08") =>
      (await shiftsOfAbsentees(ctx, est, from)).filter((x) => x.employeeId === e.id);
    expect(await mine()).toEqual([]);
    await setAbsence(A.ctx, { employeeId: e.id, date: "2026-06-08", until: "2026-06-12", kind: "maladie" });
    await setAbsence(A.ctx, { employeeId: e.id, date: "2026-06-13", kind: "maladie", part: "matin" });
    await setAbsence(A.ctx, { employeeId: e.id, date: "2026-06-14", until: "2026-08-30", kind: "conge_maternite" });
    // Ni le shift passé, ni la demi-journée, ni celui prêté à l'autre restaurant.
    expect(await mine()).toEqual([{ employeeId: e.id, count: 2, first: "2026-06-12", last: "2026-07-17" }]);
    expect(await mine(A.ctx, "2026-07-13")).toMatchObject([{ count: 1, first: "2026-07-17" }]);
    await db.update(schema.planningWeeks).set({ changedAt: null }).where(eq(schema.planningWeeks.establishmentId, est));
    const input = { establishmentId: est, employeeId: e.id, from: "2026-06-08" };
    await expect(freeAbsentShifts(B.ctx, input)).rejects.toThrow();
    await expect(freeAbsentShifts({ ...A.ctx, role: "staff" }, input)).rejects.toThrow();
    expect(await freeAbsentShifts(A.ctx, input)).toEqual({ shifts: 2 });
    expect(await freeAbsentShifts(A.ctx, input)).toEqual({ shifts: 0 });
    const owner = async (id: string) =>
      (await db.select().from(schema.shifts).where(eq(schema.shifts.id, id)))[0]!.employeeId;
    expect([await owner(near.id), await owner(far.id)]).toEqual([null, null]);
    for (const s of [past, half, away]) expect(await owner(s.id)).toBe(e.id);
    expect(await mine()).toEqual([]);
    // L'absence, elle, reste.
    const left = await db.select().from(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, e.id));
    expect(left.some((a) => a.date === "2026-07-17")).toBe(true);
  });
});

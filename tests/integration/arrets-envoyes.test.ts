/** Appli Planning, tours 201 et 202 : un arrêt envoyé depuis Mon espace, du papier au planning. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { mySickNotes, postSickNote, sickNotesToPost } from "@/lib/services/team/arrets-envoyes";
import { decideAbsenceRequest, myAbsenceRequests, requestAbsence } from "@/lib/services/team/employee-demandes";
import { myLeaveBalance } from "@/lib/services/team/leave";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { readEmployeeFile, uploadMyFile, withdrawMyFile } from "@/lib/services/team/employee-fichiers";
import { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { runPlanningNotices } from "@/lib/services/team/planning-notices";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { createEmployee } from "@/lib/services/team/team";
import { addDays, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let id: string, userId: string, est: string;
const MON = addDays(mondayOf(todayParis()), 14),
  day = (n: number) => addDays(MON, n);
const asMe = async () => (await loadAccessContext(userId, A.org.id))!;
const N = schema.notifications;
const said = (user: string, start: string) =>
  db
    .select({ title: N.title, body: N.body })
    .from(N)
    .where(and(eq(N.userId, user), like(N.title, `${start}%`)));
let n = 0;
const send = async (sickFrom = "", sickTo = "", category = "sante") =>
  uploadMyFile(await asMe(), {
    category,
    fileName: "arret.pdf",
    bytes: new TextEncoder().encode(`%PDF-1.4 fictif ${++n}`),
    sickFrom,
    sickTo,
  });
const post = (fileId: string, kind = "maladie") => postSickNote(A.ctx, { employeeId: id, fileId, kind });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Arrêts");
  const co = await createCompany(A.ctx, { legalName: "Arrêts SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Port" })).id;
  id = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Nina",
      birthName: "Fictive",
      email: "nina@test.local",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  await grantEmployeeAccess(A.ctx, id, undefined, ["planning"], "soleil75-paris");
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  userId = e!.userId!;
  for (const d of [1, 2, 5])
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: id,
      team: "Salle",
      date: day(d),
      startTime: "10:00",
      endTime: "15:00",
      breakMinutes: 0,
    });
  await setWeekPublished(A.ctx, est, MON, true);
});
afterAll(async () => {
  await pool.end();
});

let fileId: string;
it("le responsable apprend les dates et les services à confier, jamais le motif", async () => {
  fileId = await send(day(1), day(3));
  const [alert] = await said(A.ctx.userId, "Document déposé par Nina");
  expect(alert!.body).toContain("Services à confier");
  expect(alert!.body).toContain("(10:00 – 15:00)");
  expect(`${alert!.title} ${alert!.body}`).not.toMatch(/arr[êe]t|maladie|santé/i);
  const [todo] = await sickNotesToPost(A.ctx, id);
  expect(todo).toMatchObject({ fileId, dates: { from: day(1), to: day(3) } });
  expect(todo!.shifts.map((s) => s.date)).toEqual([day(1), day(2)]);
});

it("envoyé, ouvert, puis au planning : le salarié suit son papier, et n'est prévenu qu'une fois", async () => {
  const mine = async () => {
    const [x] = await mySickNotes(await asMe(), { id });
    return [x!.seen, x!.posted];
  };
  expect(await mine()).toEqual([false, false]);
  await readEmployeeFile(await asMe(), fileId);
  expect(await mine()).toEqual([false, false]);
  await readEmployeeFile(A.ctx, fileId);
  expect(await mine()).toEqual([true, false]);

  await expect(post(fileId, "conge_paye")).rejects.toThrow(/type d'arrêt/);
  expect((await post(fileId)).shifts).toHaveLength(2);
  expect((await post(fileId)).shifts).toEqual([]);
  expect(await mine()).toEqual([true, true]);
  expect(await sickNotesToPost(A.ctx, id)).toEqual([]);
  const w = await myPlanningWeek(await asMe(), MON);
  expect(w.absences.map((a) => a.date)).toEqual([1, 2, 3].map(day));

  await runPlanningNotices(new Date(Date.now() + 11 * 60_000));
  expect(await said(userId, "Votre absence est au planning")).toHaveLength(1);
  expect(await said(userId, "Planning modifié")).toEqual([]);
});

it("dates corrigées dans le planning d'après le papier : plus rien à poser", async () => {
  await send(day(8), day(12));
  expect(await sickNotesToPost(A.ctx, id)).toHaveLength(1);
  await setAbsence(A.ctx, { employeeId: id, date: day(8), until: day(10), kind: "maladie" });
  expect(await sickNotesToPost(A.ctx, id)).toEqual([]);
});

it("deux arrêts qui partagent un jour : poser le premier laisse sa prolongation à poser", async () => {
  const at = (n: number) => day(n + 21);
  const first = await send(at(0), at(1)),
    next = await send(at(1), at(12));
  await post(first);
  const [todo, ...rest] = await sickNotesToPost(A.ctx, id);
  expect(rest).toEqual([]);
  expect(todo).toMatchObject({ fileId: next, left: { from: at(2), to: at(12) } });
  const mine = async () => (await mySickNotes(await asMe(), { id })).find((x) => x.fileId === next);
  expect(await mine()).toMatchObject({ posted: false, left: { from: at(2), to: at(12) } });
  await post(next);
  expect(await mine()).toMatchObject({ posted: true, left: null });
  expect(await sickNotesToPost(A.ctx, id)).toEqual([]);
  expect(await said(userId, "Votre absence est au planning")).toHaveLength(3);
});

it("premier jour seul posé à la main : l'arrêt reste à poser tant qu'un service attend le salarié", async () => {
  const at = (n: number) => day(n + 42);
  const { id: shift } = await createShift(A.ctx, {
    establishmentId: est,
    employeeId: id,
    team: "Salle",
    date: at(2),
    startTime: "10:00",
    endTime: "15:00",
    breakMinutes: 0,
  });
  const note = await send(at(0), at(3));
  await setAbsence(A.ctx, { employeeId: id, date: at(0), kind: "maladie" });
  const [todo] = await sickNotesToPost(A.ctx, id);
  expect(todo).toMatchObject({ fileId: note, left: { from: at(1), to: at(3) } });
  expect(todo!.shifts.map((s) => s.date)).toEqual([at(2)]);
  // Confié à quelqu'un d'autre : les dates corrigées par le responsable font foi.
  await db.update(schema.shifts).set({ employeeId: null }).where(eq(schema.shifts.id, shift));
  expect(await sickNotesToPost(A.ctx, id)).toEqual([]);
});

it("malade pendant ses congés : le responsable et le salarié savent que ces jours reviennent au solde (tour 214)", async () => {
  // Du lundi au samedi, malade du mercredi au dimanche : 4 jours ouvrables rendus, le dimanche ne compte pas.
  const at = (n: number) => day(n + 63);
  await requestAbsence(await asMe(), { kind: "conge_paye", startDate: at(0), endDate: at(5) });
  const mine = async () => (await myAbsenceRequests(await asMe())).find((r) => r.startDate === at(0))!;
  await decideAbsenceRequest(A.ctx, (await mine()).id, true);
  const upcoming = async () => (await myLeaveBalance(await asMe()))!.cp.upcoming;
  expect(await mine()).toMatchObject({ sickDays: [] });
  const before = Number(await upcoming());

  const note = await send(at(2), at(6));
  const [todo] = await sickNotesToPost(A.ctx, id);
  expect(todo).toMatchObject({ fileId: note, leaveBack: "4" });
  const sent = async () => (await mySickNotes(await asMe(), { id })).find((x) => x.fileId === note)!;
  expect((await sent()).paidDays.map((d) => d.date).sort()).toEqual([2, 3, 4, 5].map(at));
  await post(note);
  expect(await sent()).toMatchObject({ posted: true, paidDays: [] });
  const after = await mine();
  expect(after.postedDays!.map((d) => d.date).sort()).toEqual([0, 1].map(at));
  expect(after.sickDays.map((d) => d.date).sort()).toEqual([2, 3, 4, 5].map(at));
  expect(after.removedDays).toEqual([]);
  expect(before - Number(await upcoming())).toBe(4);
});

it("sans dates, retiré ou autre document : rien à poser ; dates impossibles refusées", async () => {
  const blank = await send();
  expect((await mySickNotes(await asMe(), { id })).find((x) => x.fileId === blank)).toMatchObject({ dates: null });
  const other = await send(day(20), day(21), "autre");
  await expect(post(other)).rejects.toThrow(/plus sur la fiche/);
  await expect(send(day(3), day(1))).rejects.toThrow(/précède/);
  const wrong = await send(day(20), day(21));
  await withdrawMyFile(await asMe(), wrong);
  await expect(post(wrong)).rejects.toThrow(/plus sur la fiche/);
  expect(await sickNotesToPost(A.ctx, id)).toEqual([]);
});

it("un salarié ne pose pas son propre arrêt au planning", async () => {
  await expect(postSickNote(await asMe(), { employeeId: id, fileId, kind: "maladie" })).rejects.toThrow();
  expect(await sickNotesToPost(await asMe(), id)).toEqual([]);
});

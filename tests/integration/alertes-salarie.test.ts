import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { jourParis } from "@/lib/format/date-heure";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { addManualEvent, cancelEvent } from "@/lib/services/team/clock-corrections";
import { decideAbsenceRequest, myAbsenceRequests, requestAbsence } from "@/lib/services/team/employee-demandes";
import { moveAbsences, removeAbsence, setAbsence } from "@/lib/services/team/planning-absences";
import { deleteEmployeeFile, uploadEmployeeFile, uploadMyFile } from "@/lib/services/team/employee-fichiers";
import { addHourBankCorrection, setHourBank } from "@/lib/services/team/hour-bank";
import { addLeaveAdjustment } from "@/lib/services/team/leave";
import { saveNotice } from "@/lib/services/team/planning-notices";
import { createEmployee } from "@/lib/services/team/team";
import { addDays, mondayOf } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

// C16-251 et C16-252 : ce qu'un responsable change et que le salarié n'apprenait pas. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lina: string, me: AccessContext;
const today = jourParis();
/** Lundi dans trois semaines environ : toujours à venir, loin de tout changement de semaine. */
const monday = addDays(mondayOf(today), 21);
const N = schema.notifications;
const bells = (kind: string) =>
  db
    .select()
    .from(N)
    .where(and(eq(N.organizationId, A.org.id), eq(N.kind, kind)));
const posted = async () =>
  (await db.select().from(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, lina))).sort((a, z) =>
    a.date.localeCompare(z.date),
  );

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Retraits");
  const co = await createCompany(A.ctx, { legalName: "Retraits SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  const userId = await createUser({
    email: "lina@exemple.test",
    displayName: "Lina",
    password: "MotDePasseTest-123",
  });
  await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role: "staff" });
  lina = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Exemple",
      lastName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  await db.update(schema.employees).set({ userId }).where(eq(schema.employees.id, lina));
  me = { ...A.ctx, userId, role: "staff" };
});
afterAll(async () => {
  await pool.end();
});

describe("pointage corrigé à la main (C16-251)", () => {
  const day = addDays(today, -2);
  const add = (kind: "in" | "out", time: string, ctx = A.ctx) =>
    addManualEvent(ctx, { employeeId: lina, kind, day, time, reason: "Oubli de pointage" });

  it("arrivée et départ repris à la suite : une seule alerte, dans la cloche seulement", async () => {
    const start = await add("in", "10:00");
    await add("out", "15:00");
    await cancelEvent(A.ctx, start.id, "Mauvaise heure");
    const sent = await bells("pointage_corrige");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ userId: me.userId, href: `/mon-planning/heures?mois=${day.slice(0, 7)}` });
    expect(`${sent[0]!.title} ${sent[0]!.body}`).not.toMatch(/Oubli|Mauvaise/);
    const rows = await db
      .select()
      .from(schema.notificationDeliveries)
      .where(eq(schema.notificationDeliveries.title, sent[0]!.title));
    expect(rows.filter((r) => r.channel !== "in_app" && r.status !== "desactive")).toEqual([]);
  });

  it("trois jours repris à la suite : une seule alerte à lire, qui les nomme tous (C16-301)", async () => {
    await db.delete(N);
    // Trois jours du même mois, loin d'aujourd'hui.
    const month = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
    const days = ["10", "11", "12"].map((d) => `${month}-${d}`);
    const fix = (d: string) =>
      addManualEvent(A.ctx, { employeeId: lina, kind: "in", day: d, time: "10:00", reason: "Oubli de pointage" });
    for (const d of days) await fix(d);
    const unread = (await bells("pointage_corrige")).filter((n) => !n.readAt);
    expect(unread).toHaveLength(1);
    expect(unread[0]!.title).toBe("Pointages de 3 jours corrigés par votre responsable");
    for (const d of ["10", "11", "12"]) expect(unread[0]!.body).toContain(`${d}/${month.slice(5)}`);
    // Lue : la correction suivante est une nouvelle alerte, pour ce seul jour.
    await db.update(N).set({ readAt: new Date() }).where(eq(N.id, unread[0]!.id));
    await fix(`${month}-13`);
    const next = (await bells("pointage_corrige")).filter((n) => !n.readAt);
    expect(next.map((n) => n.title)).toEqual([expect.stringMatching(/^Pointage du 13/)]);
  });

  it("un responsable qui corrige son propre pointage ne reçoit rien", async () => {
    await db.delete(N);
    await add("in", "18:00", { ...A.ctx, userId: me.userId });
    expect(await bells("pointage_corrige")).toHaveLength(0);
  });
});

describe("compteur corrigé à la main (tour 117)", () => {
  it("solde de congés : une alerte sans le motif, dans la cloche seulement ; un doublon n'en ajoute pas", async () => {
    await db.delete(N);
    const saisie = { employeeId: lina, counter: "cp_n", effectiveDate: today, amount: "2", reason: "Erreur de Tom" };
    await addLeaveAdjustment(A.ctx, saisie as Parameters<typeof addLeaveAdjustment>[1]);
    await addLeaveAdjustment(A.ctx, saisie as Parameters<typeof addLeaveAdjustment>[1]);
    const sent = await bells("conges_corriges");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ userId: me.userId, href: "/mon-planning/heures" });
    expect(`${sent[0]!.title} ${sent[0]!.body}`).not.toMatch(/Tom/);
    const rows = await db
      .select()
      .from(schema.notificationDeliveries)
      .where(eq(schema.notificationDeliveries.title, sent[0]!.title));
    expect(rows.filter((r) => r.channel !== "in_app" && r.status !== "desactive")).toEqual([]);
  });

  it("corrigé encore trois jours plus tard sans avoir été lu : une seule alerte non lue (C16-309)", async () => {
    const old = new Date(Date.now() - 3 * 86_400_000);
    await db.update(N).set({ createdAt: old, readAt: null });
    await db.update(schema.notificationDeliveries).set({ createdAt: old });
    await addLeaveAdjustment(A.ctx, {
      employeeId: lina,
      counter: "cp_n",
      effectiveDate: today,
      amount: "-1",
      reason: "Reprise",
    } as Parameters<typeof addLeaveAdjustment>[1]);
    const all = await bells("conges_corriges");
    expect(all).toHaveLength(2);
    expect(all.filter((n) => !n.readAt).map((n) => n.createdAt > old)).toEqual([true]);
  });

  it("bande d'heures : rien tant qu'elle est éteinte (le salarié ne la voit pas), une alerte ensuite", async () => {
    await db.delete(N);
    const saisie = { establishmentId: est, employeeId: lina, date: today, reason: "Reprise" };
    await addHourBankCorrection(A.ctx, { ...saisie, minutes: 60 });
    expect(await bells("heures_corrigees")).toHaveLength(0);
    await setHourBank(A.ctx, est, true);
    await addHourBankCorrection(A.ctx, { ...saisie, minutes: 90 });
    expect((await bells("heures_corrigees")).map((n) => n.userId)).toEqual([me.userId]);
    await setHourBank(A.ctx, est, false);
  });
});

describe("document envoyé par le salarié, puis supprimé par le responsable (tour 118)", () => {
  const pdf = (n: number) => new TextEncoder().encode(`%PDF-1.4\n% document ${n}\n%%EOF`);
  const send = (n: number) =>
    uploadMyFile(me, { category: "identite", title: "Titre de séjour", fileName: `t${n}.pdf`, bytes: pdf(n) });
  const files = () =>
    db
      .select({ id: schema.employeeFiles.id })
      .from(schema.employeeFiles)
      .where(eq(schema.employeeFiles.employeeId, lina));

  it("prévenu dans la cloche, sans le nom du document", async () => {
    await db.delete(N);
    await send(1);
    for (const f of await files()) await deleteEmployeeFile(A.ctx, f.id);
    const sent = await bells("document_supprime");
    expect(sent.map((n) => [n.userId, n.href])).toEqual([[me.userId, "/mon-planning/documents"]]);
    expect(`${sent[0]!.title} ${sent[0]!.body}`).not.toMatch(/séjour|identité/);
  });

  it("rien pour un document déposé par le responsable, ni pour un envoi ancien", async () => {
    await db.delete(N);
    const own = await uploadEmployeeFile(A.ctx, lina, {
      category: "autre",
      title: "Note",
      fileName: "note.pdf",
      bytes: pdf(2),
    });
    await deleteEmployeeFile(A.ctx, own);
    await send(3);
    const [old] = await files();
    await db
      .update(schema.employeeFiles)
      .set({ createdAt: new Date(Date.now() - 40 * 86_400_000) })
      .where(eq(schema.employeeFiles.id, old!.id));
    await deleteEmployeeFile(A.ctx, old!.id);
    expect(await bells("document_supprime")).toHaveLength(0);
  });
});

describe("demande pour un jour déjà passé (tour 120)", () => {
  it("refusée en disant à qui en parler", async () => {
    const hier = addDays(today, -1);
    await expect(
      requestAbsence(me, { kind: "evenement_familial", part: "journee", startDate: hier, endDate: hier }),
    ).rejects.toThrow(/déjà pris, voyez avec votre responsable/);
  });
});

describe("congé accepté puis retiré du planning (C16-252)", () => {
  it("prévenu une fois, la demande le dit, et l'alerte se règle si le congé est reposé", async () => {
    await requestAbsence(me, { kind: "conge_paye", part: "journee", startDate: monday, endDate: addDays(monday, 4) });
    const [r] = await myAbsenceRequests(me);
    await decideAbsenceRequest(A.ctx, r!.id, true);
    const days = await posted();
    expect(days).toHaveLength(5);
    expect((await myAbsenceRequests(me))[0]!.removedDays).toEqual([]);

    await removeAbsence(A.ctx, days[0]!.id);
    await removeAbsence(A.ctx, days[1]!.id);
    const sent = await bells("conge_retire");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ userId: me.userId, href: "/mon-planning/absences", readAt: null });
    // Ni le motif ni le mot « congé payé » sur un écran verrouillé.
    expect(`${sent[0]!.title} ${sent[0]!.body}`).not.toMatch(/payé/);
    expect((await myAbsenceRequests(me))[0]!.removedDays).toEqual([monday, addDays(monday, 1)]);

    // Beaucoup de demandes plus récentes : celle que l'alerte annonce reste en haut de la liste (appli Planning, tour 106).
    const old = {
      organizationId: A.org.id,
      employeeId: lina,
      kind: "conge_paye" as const,
      part: "journee",
      createdBy: me.userId,
    };
    await db.insert(schema.absenceRequests).values(
      Array.from({ length: 101 }, (_, i) => ({
        ...old,
        startDate: addDays(monday, 60 + i),
        endDate: addDays(monday, 60 + i),
        status: "annulee",
        createdAt: new Date(Date.now() + 60_000 + i),
      })),
    );
    expect((await myAbsenceRequests(me))[0]!.id).toBe(r!.id);
    await db.delete(schema.absenceRequests).where(eq(schema.absenceRequests.status, "annulee"));

    await settleSolvedAlerts();
    expect((await bells("conge_retire"))[0]!.readAt).toBeNull();
    await setAbsence(A.ctx, { employeeId: lina, date: monday, until: addDays(monday, 1), kind: "conge_paye" });
    await settleSolvedAlerts();
    expect((await bells("conge_retire"))[0]!.readAt).not.toBeNull();
  });

  it("retrait lu, puis congé reposé en entier : le salarié l'apprend une fois (C16-311)", async () => {
    await db.delete(N);
    await db.delete(schema.notificationDeliveries);
    const [first, second] = await posted();
    await removeAbsence(A.ctx, first!.id);
    await removeAbsence(A.ctx, second!.id);
    await db
      .update(N)
      .set({ readAt: new Date(Date.now() + 1000) })
      .where(eq(N.kind, "conge_retire"));
    // Un jour sur deux : rien n'est encore réglé.
    await setAbsence(A.ctx, { employeeId: lina, date: monday, kind: "conge_paye" });
    expect(await bells("conge_remis")).toHaveLength(0);
    await setAbsence(A.ctx, { employeeId: lina, date: addDays(monday, 1), kind: "conge_paye" });
    const back = await bells("conge_remis");
    expect(back).toHaveLength(1);
    expect(back[0]!.title).toMatch(/est de nouveau au planning$/);
    await setAbsence(A.ctx, { employeeId: lina, date: monday, kind: "conge_paye" });
    expect(await bells("conge_remis")).toHaveLength(1);
  });

  it("jour déplacé : prévenu ; semaine déjà publiée : « Planning modifié » suffit", async () => {
    await db.delete(N);
    const [first] = await posted();
    await moveAbsences(A.ctx, [first!.id], { dayOffset: 6 });
    expect(await bells("conge_retire")).toHaveLength(1);
    await db.delete(N);
    await db.delete(schema.notificationDeliveries);
    await saveNotice(db, {
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: lina,
      monday,
      lines: [],
      changedDays: [],
    });
    const [next] = await posted();
    await removeAbsence(A.ctx, next!.id);
    expect(await bells("conge_retire")).toHaveLength(0);
  });

  it("absence jamais demandée par le salarié : aucune alerte", async () => {
    const free = addDays(monday, 14);
    await setAbsence(A.ctx, { employeeId: lina, date: free, kind: "repos_hebdo" });
    const rest = (await posted()).find((p) => p.date === free);
    await removeAbsence(A.ctx, rest!.id);
    expect(await bells("conge_retire")).toHaveLength(0);
  });
});

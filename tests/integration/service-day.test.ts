import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/auth";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { createShift } from "@/lib/services/planning";
import { importSalesFile } from "@/lib/services/sales";
import { getChecklistTemplate, readChecklistPhoto, saveChecklistTemplate, submitChecklist } from "@/lib/services/haccp-routines";
import { completeTask, dayTasks, readTaskPhoto, saveTask } from "@/lib/services/tasks";
import { checklistDuties, myServiceDay } from "@/lib/services/service-day";
import { cancelCashCount, cancelCashWithdrawal, cashDay, previousFloat, readWithdrawalPhoto, recordCashCount, recordCashWithdrawal } from "@/lib/services/cash-counts";
import { listLogbook, markLogbookDone, markLogbookRead, postLogbookEntry } from "@/lib/services/logbook";
import { closeIncident, listIncidents, reportIncident } from "@/lib/services/incidents";
import { closingReport } from "@/lib/services/closing-report";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Image PNG minimale (signature + IHDR) : reconnue comme image par sa signature.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, opener: AccessContext, closer: AccessContext, waiter: AccessContext;
const today = todayParis();
const minus = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

async function staffWithEmployee(team: string, firstName: string, start: string, end: string, role: "staff" | "cuisine" = "staff"): Promise<AccessContext> {
  const userId = await createUser({ email: `${firstName.toLowerCase()}@service.test`, displayName: firstName, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: A.ctx.organizationId, role });
  const emp = await createEmployee(A.ctx, { establishmentId: est, team, firstName, birthName: "Test", contract: { kind: "cdi", startDate: "2026-01-01", position: team, weeklyHours: "35", hourlyRateGross: "13" } });
  await db.update(schema.employees).set({ userId }).where(eq(schema.employees.id, emp.id));
  await createShift(A.ctx, { establishmentId: est, employeeId: emp.id, date: today, startTime: start, endTime: end });
  return { userId, organizationId: A.ctx.organizationId, role, establishmentIds: null };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Service");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Service SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  opener = await staffWithEmployee("Cuisine", "Lea", "07:30", "15:00", "cuisine");
  closer = await staffWithEmployee("Cuisine", "Marc", "16:00", "23:30", "cuisine");
  waiter = await staffWithEmployee("Salle", "Omar", "18:00", "00:30");
});
afterAll(async () => { await pool.end(); });

describe("check-lists attribuées par le planning", () => {
  let openId: string, closeId: string;
  it("ouverture à qui commence le plus tôt, fermeture à qui finit le plus tard", async () => {
    openId = (await saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "Ouverture cuisine", items: ["Frigos relevés", "Plans désinfectés"], moment: "ouverture", team: "Cuisine" })).id;
    closeId = (await saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "Fermeture cuisine", items: ["Gaz coupé", "Chambre froide fermée"], moment: "fermeture", team: "Cuisine", photoItems: [0, 9] })).id;
    expect((await getChecklistTemplate(A.ctx, closeId)).photoItems).toEqual([0]);
    const duties = await checklistDuties(A.ctx, est, today);
    expect(duties.find((d) => d.template.id === openId)!.people.map((p) => p.name)).toEqual(["Lea T."]);
    expect(duties.find((d) => d.template.id === closeId)!.people.map((p) => p.name)).toEqual(["Marc T."]);
    const mine = await myServiceDay(closer, est);
    expect(mine.checklists!.filter((c) => c.mine).map((c) => c.template.name)).toEqual(["Fermeture cuisine"]);
    expect(mine.summary.myChecklistsTodo).toBe(1);
    await expect(saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "X", items: ["a"], moment: "midi" })).rejects.toThrow(/Moment invalide/);
  });
  it("un point « photo » exige une photo de preuve, gardée et relisible", async () => {
    const answers = [{ answer: "oui" as const }, { answer: "oui" as const }];
    await expect(submitChecklist(closer, { templateId: closeId, answers })).rejects.toThrow(/photo de preuve obligatoire/);
    await expect(submitChecklist(closer, { templateId: closeId, answers }, undefined, { 0: new Uint8Array([1, 2, 3]) })).rejects.toThrow(/JPEG, PNG ou WebP/);
    const run = await submitChecklist(closer, { templateId: closeId, answers }, undefined, { 0: PNG, 1: PNG });
    expect([run.photoCount, run.moment]).toEqual([2, "fermeture"]);
    expect((await readChecklistPhoto(A.ctx, run.id, 0)).mime).toBe("image/png");
    await expect(readChecklistPhoto(B.ctx, run.id, 0)).rejects.toThrow();
    await expect(db.execute(sql`delete from checklist_run_photos where run_id = ${run.id}`)).rejects.toThrow();
    const after = await checklistDuties(A.ctx, est, today);
    expect(after.find((d) => d.template.id === closeId)!.run!.by).toBe("Marc");
  });
});

describe("tâches d'équipe et photo de preuve", () => {
  it("une tâche d'équipe revient à qui travaille dans l'équipe à l'heure limite", async () => {
    const t = await saveTask(A.ctx, null, { establishmentId: est, title: "Rentrer la terrasse", frequency: "daily", dueTime: "23:00", team: "Salle", photoRequired: true });
    expect([t.team, t.photoRequired]).toEqual(["Salle", true]);
    const w = await myServiceDay(waiter, est);
    expect(w.tasks.find((x) => x.task.id === t.id)!.mine).toBe(true);
    expect((await myServiceDay(opener, est)).tasks.find((x) => x.task.id === t.id)!.mine).toBe(false);
    await expect(completeTask(waiter, { taskId: t.id })).rejects.toThrow(/photo de preuve obligatoire/);
    const c = await completeTask(waiter, { taskId: t.id, photo: PNG });
    expect((await readTaskPhoto(A.ctx, c.id)).mime).toBe("image/png");
    const d = await dayTasks(A.ctx, est);
    expect(d.tasks.find((x) => x.task.id === t.id)!.completion!.hasPhoto).toBe(true);
  });
  it("une personne désignée prime sur l'équipe", async () => {
    const t = await saveTask(A.ctx, null, { establishmentId: est, title: "Commande boucher", frequency: "daily", assigneeUserId: opener.userId, team: "Salle" });
    expect(t.team).toBeNull();
  });
});

describe("comptage de caisse", () => {
  it("total en décimal, fond de caisse repris du jour précédent, écart avec les espèces des ventes", async () => {
    const yesterday = new Date(Date.now() - 86_400_000);
    await recordCashCount(A.ctx, { establishmentId: est, counts: { "50": 3 }, openingFloat: "100", floatKept: "150,00" }, null, yesterday);
    expect(await previousFloat(waiter, est, today)).toBe("150.00");
    const csv = ["type_ligne;date;heure;reference;ligne;service;canal;serveur;table;categorie;produit;quantite;montant_ttc;taux_tva;montant_ht;remise_ttc;offert_ttc;couverts;mode_paiement",
      `article;${today};12:30;T-1;1;Midi;sur place;Julie;1;Cuisine;Plat;2;44,00;10;40,00;0;0;2;CB`,
      `article;${today};20:00;T-2;1;Soir;sur place;Julie;2;Cuisine;Menu;3;66,00;10;60,00;0;0;3;Espèces`].join("\n");
    expect((await importSalesFile(A.ctx, { establishmentId: est, fileName: "v2.csv", content: csv, today })).ok).toBe(true);
    const r = await recordCashCount(waiter, { establishmentId: est, counts: { "50": 4, "10": 1, "0.50": 3, "0.20": 1 }, floatKept: "150" }, PNG);
    expect(r.countedTotal).toBe("211.70");
    const blind = await cashDay(waiter, est, today);
    expect([blind.finance, blind.expected, blind.gap]).toEqual([false, null, null]);
    const boss = await cashDay(A.ctx, est, today);
    expect(boss.closing!.openingFloat).toBe("150.00");
    expect([boss.cashSales!.toFixed(), boss.expected!.toFixed(), boss.gap!.toFixed()]).toEqual(["66.00", "216.00", "-4.30"]);
    await expect(recordCashCount(waiter, { establishmentId: est, counts: { "3": 1 } })).rejects.toThrow(/inconnue/);
    await expect(recordCashCount(waiter, { establishmentId: est, counts: { "10": 1 }, floatKept: "50" })).rejects.toThrow(/dépasse/);
    await expect(recordCashCount(opener, { establishmentId: est, counts: { "10": 1 } })).rejects.toThrow(PermissionDeniedError);
    await expect(cancelCashCount(waiter, r.id, "Erreur de saisie")).rejects.toThrow(PermissionDeniedError);
    await expect(db.execute(sql`update cash_counts set counted_total = 1 where id = ${r.id}`)).rejects.toThrow();
  });
  it("sorties d'espèces notées par l'équipe et déduites de l'attendu ; annulées par la direction, jamais supprimées", async () => {
    const w = await recordCashWithdrawal(waiter, { establishmentId: est, kind: "fournisseur", amount: "20,00", label: "Pain du boulanger" });
    expect(w.amount).toBe("20.00");
    const typo = await recordCashWithdrawal(waiter, { establishmentId: est, kind: "autre", amount: "5", label: "Erreur" }, PNG);
    expect((await readWithdrawalPhoto(waiter, typo.id)).mime).toBe("image/png");
    await expect(readWithdrawalPhoto(B.ctx, typo.id)).rejects.toThrow();
    await expect(cancelCashWithdrawal(waiter, typo.id, "Erreur de saisie")).rejects.toThrow(PermissionDeniedError);
    await cancelCashWithdrawal(A.ctx, typo.id, "Erreur de saisie");
    await expect(cancelCashWithdrawal(A.ctx, typo.id, "Encore")).rejects.toThrow(/déjà annulée/);
    const boss = await cashDay(A.ctx, est, today);
    expect([boss.withdrawals.total.toFixed(), boss.expected!.toFixed(), boss.gap!.toFixed()]).toEqual(["20.00", "196.00", "15.70"]);
    const blind = await cashDay(waiter, est, today);
    expect([blind.withdrawals.rows.length, blind.expected]).toEqual([2, null]);
    await expect(recordCashWithdrawal(waiter, { establishmentId: est, kind: "banque", amount: "0", label: "Dépôt" })).rejects.toThrow(/supérieur à 0/);
    await expect(recordCashWithdrawal(waiter, { establishmentId: est, kind: "casino" as "autre", amount: "10", label: "X" })).rejects.toThrow(/Type de sortie/);
    await expect(recordCashWithdrawal(opener, { establishmentId: est, kind: "banque", amount: "10", label: "Dépôt" })).rejects.toThrow(PermissionDeniedError);
    await expect(recordCashWithdrawal(B.ctx, { establishmentId: est, kind: "banque", amount: "10", label: "Dépôt" })).rejects.toThrow();
    await expect(db.execute(sql`delete from cash_withdrawals where id = ${w.id}`)).rejects.toThrow();
    await expect(db.execute(sql`update cash_withdrawals set amount = 1 where id = ${w.id}`)).rejects.toThrow();
  });
});

describe("cahier de liaison et incidents", () => {
  it("message, lu par, à traiter puis traité ; jamais supprimé", async () => {
    const e = await postLogbookEntry(opener, { establishmentId: est, body: "Livraison boucher reportée à demain", category: "a_traiter", team: "Cuisine" }, PNG);
    expect(await markLogbookRead(closer, [e.id])).toBe(1);
    const list = await listLogbook(A.ctx, est, { from: today, to: today });
    expect(list[0]!.readBy).toEqual(["Marc"]);
    expect(list[0]!.hasPhoto).toBe(true);
    expect((await myServiceDay(waiter, est)).logbookUnread).toBe(1);
    await expect(markLogbookDone(closer, e.id, "")).rejects.toThrow(/ce qui a été fait/);
    await markLogbookDone(closer, e.id, "Commande passée chez un autre boucher");
    expect((await listLogbook(A.ctx, est, { from: today, to: today, openOnly: true }))).toHaveLength(0);
    await expect(db.execute(sql`delete from logbook_entries where id = ${e.id}`)).rejects.toThrow();
    await expect(listLogbook(B.ctx, est, { from: today, to: today })).rejects.toThrow();
  });
  it("incident signalé par l'équipe, clos par la direction avec la suite donnée", async () => {
    const i = await reportIncident(waiter, { establishmentId: est, kind: "client", severity: "important", title: "Client mécontent de l'attente", actionsTaken: "Dessert offert" });
    await expect(reportIncident(waiter, { establishmentId: est, kind: "autre", severity: "mineur", title: "Futur", occurredTime: "23:59" }, null, new Date(`${today}T05:00:00Z`))).rejects.toThrow(/futur/);
    await expect(closeIncident(waiter, i.id, "Rappelé")).rejects.toThrow(PermissionDeniedError);
    await closeIncident(A.ctx, i.id, "Client rappelé, bon d'achat envoyé");
    const rows = await listIncidents(A.ctx, est, { from: today, to: today });
    expect([rows[0]!.status, rows[0]!.closedBy]).toEqual(["clos", "Service"]);
  });
});

describe("rapport de fermeture", () => {
  it("la section Service reprend check-lists, caisse, incidents, cahier et photos", async () => {
    const r = await closingReport(A.ctx, est, today);
    const sec = r.sections.find((s) => s.code === "service")!;
    const v = (k: string) => sec.lines.find((l) => l.figure.key === k)?.figure;
    expect(v("service.opening_missed")!.value).toBe("1");
    expect(v("service.closing_missed")!.value).toBe("0");
    expect(v("service.incidents")!.value).toBe("1");
    expect(v("service.logbook")!.value).toBe("1");
    expect(v("service.photos")!.value).toBe("5"); // 2 check-list + 1 tâche + 1 message + 1 ticket de caisse
    expect([v("service.cash_counted")!.value, v("service.cash_gap")!.value, v("service.cash_gap")!.status]).toEqual(["211.70", "15.70", "estimated"]);
    expect(v("service.cash_withdrawals")!.value).toBe("20.00");
    expect(sec.tables.map((t) => t.title)).toEqual(["Ouverture et fermeture", "Incidents", "Cahier de liaison"]);
    const j1 = sec.lines.find((l) => l.figure.key === "service.cash_counted")!;
    expect(j1.j1!.value).toBe("150.00");
    const staff = await closingReport({ ...A.ctx, role: "chef" }, est, minus(today, 1));
    expect(staff.sections.find((s) => s.code === "service")!.lines.some((l) => l.figure.key === "service.cash_counted")).toBe(false);
  });
});

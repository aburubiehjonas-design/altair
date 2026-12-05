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
import { myServiceDay } from "@/lib/services/service-day";
import { cancelCashCount, cancelCashWithdrawal, cashDay, readWithdrawalPhoto, recordCashCount, recordCashWithdrawal } from "@/lib/services/cash-counts";
import { cancelWaiterClosing, recordWaiterClosing, waiterClosingDay } from "@/lib/services/waiter-closings";
import { listLogbook, markLogbookDone, markLogbookRead, postLogbookEntry } from "@/lib/services/logbook";
import { closeIncident, listIncidents, reportIncident } from "@/lib/services/incidents";
import { closingReport } from "@/lib/services/closing-report";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { listAlerts } from "@/lib/services/alerts";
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

describe("photo de preuve sur une liste de contrôle HACCP", () => {
  it("un point « photo » exige une photo de preuve, gardée et relisible", async () => {
    const closeId = (await saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "Contrôles cuisine", items: ["Gaz coupé", "Chambre froide fermée"], photoItems: [0, 9] })).id;
    expect((await getChecklistTemplate(A.ctx, closeId)).photoItems).toEqual([0]);
    const answers = [{ answer: "oui" as const }, { answer: "oui" as const }];
    await expect(submitChecklist(closer, { templateId: closeId, answers })).rejects.toThrow(/photo de preuve obligatoire/);
    await expect(submitChecklist(closer, { templateId: closeId, answers }, undefined, { 0: new Uint8Array([1, 2, 3]) })).rejects.toThrow(/JPEG, PNG ou WebP/);
    const run = await submitChecklist(closer, { templateId: closeId, answers }, undefined, { 0: PNG, 1: PNG });
    expect(run.photoCount).toBe(2);
    expect((await readChecklistPhoto(A.ctx, run.id, 0)).mime).toBe("image/png");
    await expect(readChecklistPhoto(B.ctx, run.id, 0)).rejects.toThrow();
    await expect(db.execute(sql`delete from checklist_run_photos where run_id = ${run.id}`)).rejects.toThrow();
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
  it("total en décimal, sans fond de caisse, écart avec les espèces des ventes du jour", async () => {
    const yesterday = new Date(Date.now() - 86_400_000);
    await recordCashCount(A.ctx, { establishmentId: est, counts: { "50": 3 } }, null, yesterday);
    const csv = ["type_ligne;date;heure;reference;ligne;service;canal;serveur;table;categorie;produit;quantite;montant_ttc;taux_tva;montant_ht;remise_ttc;offert_ttc;couverts;mode_paiement",
      `article;${today};12:30;T-1;1;Midi;sur place;Julie;1;Cuisine;Plat;2;44,00;10;40,00;0;0;2;CB`,
      `article;${today};20:00;T-2;1;Soir;sur place;Julie;2;Cuisine;Menu;3;66,00;10;60,00;0;0;3;Espèces`].join("\n");
    expect((await importSalesFile(A.ctx, { establishmentId: est, fileName: "v2.csv", content: csv, today })).ok).toBe(true);
    const r = await recordCashCount(waiter, { establishmentId: est, counts: { "50": 4, "10": 1, "0.50": 3, "0.20": 1 } }, PNG);
    expect(r.countedTotal).toBe("211.70");
    const blind = await cashDay(waiter, est, today);
    expect([blind.finance, blind.expected, blind.gap]).toEqual([false, null, null]);
    const boss = await cashDay(A.ctx, est, today);
    expect(boss.closing!.countedTotal).toBe("211.70");
    expect([boss.cashSales!.toFixed(), boss.expected!.toFixed(), boss.gap!.toFixed()]).toEqual(["66.00", "66.00", "145.70"]);
    await expect(recordCashCount(waiter, { establishmentId: est, counts: { "3": 1 } })).rejects.toThrow(/inconnue/);
    await expect(recordCashCount(opener, { establishmentId: est, counts: { "10": 1 } })).rejects.toThrow(PermissionDeniedError);
    await expect(cancelCashCount(waiter, r.id, "Erreur de saisie")).rejects.toThrow(PermissionDeniedError);
    await expect(db.execute(sql`update cash_counts set counted_total = 1 where id = ${r.id}`)).rejects.toThrow();
    // MET-013 : l'écart (145,70 €, au-delà de 20 €) remonte en alerte rouge pour qui voit la finance, pas pour la personne qui compte.
    const cash = (await listAlerts(A.ctx, [est], today)).filter((a) => a.kind === "caisse");
    expect(cash).toEqual([expect.objectContaining({ severity: "danger", title: expect.stringMatching(/Le Bistrot : écart de caisse de \+145,70\s€ le /) })]);
    expect((await listAlerts(waiter, [est], today)).some((a) => a.kind === "caisse")).toBe(false);
    // Revue lot 10 : le contrôleur de gestion (finance et ventes, sans la maintenance) voit aussi l'écart.
    expect((await listAlerts({ ...A.ctx, role: "controller" }, [est], today)).some((a) => a.kind === "caisse")).toBe(true);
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
    expect([boss.withdrawals.total.toFixed(), boss.expected!.toFixed(), boss.gap!.toFixed()]).toEqual(["20.00", "46.00", "165.70"]);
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

describe("clôture des caisses serveurs", () => {
  it("caisses par serveur remplies depuis les ventes importées, serveur au planning sans caisse en « Donnée manquante »", async () => {
    const d = await waiterClosingDay(A.ctx, est, today);
    const julie = d.rows.find((r) => r.label === "Julie")!;
    expect([julie.source, julie.amounts!.cb.toFixed(), julie.amounts!.especes.toFixed(), julie.amounts!.groupe.toFixed(), julie.total!.toFixed()]).toEqual(["caisse", "44.00", "66.00", "0.00", "110.00"]);
    const omar = d.rows.find((r) => r.label.startsWith("Omar"))!;
    expect([omar.onDuty, omar.amounts, omar.total]).toEqual([true, null, null]);
    expect([d.recap!.total.toFixed(), d.missing]).toEqual(["110.00", 1]);
  });
  it("saisie de secours par l'équipe : une ressaisie remplace la précédente, le total clôture caisse additionne tout le monde", async () => {
    await recordWaiterClosing(waiter, { establishmentId: est, waiter: "Omar T.", groupe: "30", cb: "20" });
    const r = await recordWaiterClosing(waiter, { establishmentId: est, waiter: "Omar T.", groupe: "30,00", cb: "25,50", especes: "" });
    expect(r.total).toBe("55.50");
    await recordWaiterClosing(A.ctx, { establishmentId: est, waiter: "JULIE", cb: "44", especes: "60" });
    const d = await waiterClosingDay(A.ctx, est, today);
    expect(d.rows.filter((x) => x.label.startsWith("Omar"))).toHaveLength(1);
    const julie = d.rows.find((x) => x.key === "julie")!;
    expect([julie.source, julie.total!.toFixed(), julie.gap!.toFixed()]).toEqual(["saisie", "104.00", "-6.00"]);
    expect([d.recap!.groupe.toFixed(), d.recap!.cb.toFixed(), d.recap!.especes.toFixed(), d.recap!.total.toFixed(), d.missing]).toEqual(["30.00", "69.50", "60.00", "159.50", 0]);
    const blind = await waiterClosingDay(waiter, est, today);
    expect([blind.canSales, blind.rows.every((x) => x.fromSales === null)]).toEqual([false, true]);
    await expect(recordWaiterClosing(waiter, { establishmentId: est, waiter: "Omar T." })).rejects.toThrow(/au moins un montant/);
    await expect(recordWaiterClosing(waiter, { establishmentId: est, waiter: "Omar T.", cb: "12,345" })).rejects.toThrow(/invalide/);
    await expect(recordWaiterClosing(opener, { establishmentId: est, waiter: "Lea", cb: "10" })).rejects.toThrow(PermissionDeniedError);
    await expect(recordWaiterClosing(B.ctx, { establishmentId: est, waiter: "X", cb: "10" })).rejects.toThrow();
    await expect(cancelWaiterClosing(waiter, julie.manual!.id, "Erreur")).rejects.toThrow(PermissionDeniedError);
    await cancelWaiterClosing(A.ctx, julie.manual!.id, "Erreur de saisie");
    expect((await waiterClosingDay(A.ctx, est, today)).rows.find((x) => x.key === "julie")!.source).toBe("caisse");
    await expect(db.execute(sql`delete from waiter_closings where id = ${r.id}`)).rejects.toThrow();
    await expect(db.execute(sql`update waiter_closings set cb = 1 where id = ${r.id}`)).rejects.toThrow();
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
  it("MET-003 : accident signalé, responsables et RH prévenus tout de suite, détail de santé réservé, alerte jusqu'à la clôture", async () => {
    const before = (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, A.ctx.userId))).length;
    const minor = await reportIncident(waiter, { establishmentId: est, kind: "casse", severity: "mineur", title: "Verre cassé" });
    expect(minor.notified).toBe(0);
    const acc = await reportIncident(waiter, { establishmentId: est, kind: "accident", severity: "important", title: "Commis brûlé à la main (friteuse)",
      victim: "Marc Test", witnesses: "Lea Test", injury: "Brûlure main droite", care: "Eau froide 15 min", stoppage: "inconnu" });
    expect(acc.notified).toBeGreaterThan(0);
    const notes = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, A.ctx.userId));
    expect(notes.length).toBe(before + 1);
    expect(notes.find((n) => n.kind === "accident")).toMatchObject({ title: "Le Bistrot : accident signalé", href: `/service/incidents?e=${est}` });
    expect((await db.select().from(schema.notifications).where(eq(schema.notifications.userId, waiter.userId))).some((n) => n.kind === "accident")).toBe(false);
    // Lésion et soins : visibles du responsable, pas de l'équipe ; le journal ne les recopie pas.
    expect((await listIncidents(A.ctx, est, { openOnly: true })).find((i) => i.id === acc.id)!.accident).toMatchObject({ injury: "Brûlure main droite", victim: "Marc Test" });
    const staffView = await listIncidents({ ...waiter, role: "staff" }, est, { openOnly: true }).catch(() => null);
    if (staffView) expect(staffView.find((i) => i.id === acc.id)!.accident).toBeNull();
    // Le comptable a le dossier sensible pour la paie, pas le détail de santé d'un accident (revue lot 10).
    expect((await listIncidents({ ...A.ctx, role: "accountant" }, est, { openOnly: true })).find((i) => i.id === acc.id)!.accident).toBeNull();
    const [audit] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, acc.id));
    expect(JSON.stringify(audit!.after)).not.toContain("Brûlure");
    const alert = () => listAlerts(A.ctx, [est], today).then((a) => a.filter((x) => x.kind === "incident"));
    expect(await alert()).toEqual([expect.objectContaining({ severity: "danger", title: "Le Bistrot : 1 accident(s) ou incident(s) grave(s) ouvert(s)" })]);
    await closeIncident(A.ctx, acc.id, "Déclaration faite avec le cabinet");
    expect(await alert()).toEqual([]);
  });
});

describe("rapport de fermeture", () => {
  it("la section Service reprend caisse, incidents, cahier et photos (sans liste de contrôle d'ouverture ni de fermeture)", async () => {
    const r = await closingReport(A.ctx, est, today);
    const sec = r.sections.find((s) => s.code === "service")!;
    const v = (k: string) => sec.lines.find((l) => l.figure.key === k)?.figure;
    expect(v("service.opening_missed")).toBeUndefined();
    expect(v("service.incidents")!.value).toBe("3");
    expect(v("service.logbook")!.value).toBe("1");
    expect(v("service.photos")!.value).toBe("5"); // 2 liste de contrôle + 1 tâche + 1 message + 1 ticket de caisse
    expect([v("service.cash_counted")!.value, v("service.cash_gap")!.value, v("service.cash_gap")!.status]).toEqual(["211.70", "165.70", "estimated"]);
    expect(v("service.cash_withdrawals")!.value).toBe("20.00");
    expect(v("service.till_total")!.value).toBe("165.50"); // Julie 110 (caisse) + Omar 55,50 (saisi)
    expect(sec.tables.map((t) => t.title)).toEqual(["Incidents", "Cahier de liaison"]);
    const j1 = sec.lines.find((l) => l.figure.key === "service.cash_counted")!;
    expect(j1.j1!.value).toBe("150.00");
    const staff = await closingReport({ ...A.ctx, role: "chef" }, est, minus(today, 1));
    expect(staff.sections.find((s) => s.code === "service")!.lines.some((l) => l.figure.key === "service.cash_counted")).toBe(false);
  });
});

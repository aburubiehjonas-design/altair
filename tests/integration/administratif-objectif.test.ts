/** v0.805 : objectif et analyses (saisie, TVA, droits, planning, PDF, envois une seule fois par période). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { addDays } from "@/lib/finance";
import { daysBetween, isoWeekday } from "@/lib/administratif/objectives";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  goalToPlanning,
  monthReview,
  monthGoal,
  objectiveMonth,
  saveObjective,
  weekReview,
} from "@/lib/services/administratif/administratif-objectifs";
import {
  mailObjectivePdf,
  objectivePdf,
  objectiveSendingSettings,
  runObjectiveSendings,
  saveObjectiveSendings,
} from "@/lib/services/administratif/administratif-objectifs-envois";
import { saveMailSettings } from "@/lib/services/core/mail";
import { saveBudget } from "@/lib/services/finance/budget";
import { createUser } from "@/lib/services/core/auth";
import { loadAccessContext, loadAccessContexts } from "@/lib/services/core/access";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = "2026-12-22";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, empty: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const sell = async (days: string[], place = est) => {
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: place,
      source: "csv",
      fileName: `${days[0]}.csv`,
      fileSha256: `${place}-${days[0]}`,
      rowCount: days.length,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: days[0]!,
      periodTo: days.at(-1)!,
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    days.map((d) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: place,
      batchId: batch!.id,
      businessDate: d,
      ticketRef: d,
      amountHt: "1000.00",
      vatRate: "0.1000",
      vatAmount: "100.00",
      amountTtc: "1100.00",
      covers: 50,
      rowHash: d,
    })),
  );
};
const mails = () => db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "objectif_analyses"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Objectif");
  B = await makeTenant("ObjectifVoisin");
  const company = (await createCompany(A.ctx, { legalName: "Objectif SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot Objectif" })).id;
  empty = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot sans vente" })).id;
  // Fermé le dimanche ; ventes jusqu'au lundi 21/12.
  await sell(daysBetween("2026-10-01", "2026-12-21").filter((d) => isoWeekday(d) !== 7));
});
afterAll(() => pool.end());

describe("Objectif du mois", () => {
  it("un congé noté dans HACCP ne porte pas d'objectif (C19-134)", async () => {
    const h = schema.haccpDaySettings;
    await db.insert(h).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      closures: [{ from: "2027-02-01", to: "2027-02-06", label: "Travaux" }],
    });
    const o = await objectiveMonth(A.ctx, est, "2027-02", TODAY);
    expect(await monthGoal(A.ctx, est, "2027-02", TODAY)).toEqual(o.goal);
    // Vingt-quatre jours hors dimanche, moins six jours de travaux.
    expect(o.openDays).toBe(18);
    await db.delete(h).where(eq(h.establishmentId, est));
  });
  it("un montant TTC suffit : HT d'après la TVA des ventes, jours, couverts", async () => {
    expect((await objectiveMonth(A.ctx, est, "2026-12", TODAY)).goal).toBeNull();
    expect(await monthGoal(A.ctx, est, "2026-12", TODAY)).toBeNull();
    await saveObjective(A.ctx, est, { month: "2026-12", revenueTtc: "33 000", covers: "" }, TODAY);
    const o = await objectiveMonth(A.ctx, est, "2026-12", TODAY);
    expect(o.goal).toMatchObject({ ttc: "33000.00", source: "tape", covers: 1500 });
    const [row] = await db.select().from(schema.monthlyBudgets).where(eq(schema.monthlyBudgets.establishmentId, est));
    expect(row).toMatchObject({ revenueTtc: "33000.0000", revenueHt: "30000.0000", covers: null });
    expect(o.openDays).toBe(27);
    expect(o.weeks.at(-1)!.cumulated).toBe("33000.00");
    expect(o.done.sales).toBe("19800.00");
    expect(o.rest).toBe("13200.00");
    expect(o.daysLeft).toBe(9);
    expect(o.slots).toBeNull();
  });
  it("mois préparé longtemps à l'avance : les 8 dernières semaines connues servent (C05-027)", async () => {
    await saveObjective(A.ctx, est, { month: "2027-05", revenueTtc: "33 000", covers: "" }, TODAY);
    const o = await objectiveMonth(A.ctx, est, "2027-05", TODAY);
    expect(await monthGoal(A.ctx, est, "2027-05", TODAY)).toEqual(o.goal);
    expect(o).toMatchObject({ profileKnown: true, canConvert: true, recentAverage: "22.00" });
    expect(o.goal).toMatchObject({ ht: "30000.00", covers: 1500 });
    // Fermé le dimanche : cinq dimanches en mai 2027.
    expect(o.openDays).toBe(26);
  });
  it("sans vente importée, le HT est demandé et rien n'est inventé", async () => {
    await expect(
      saveObjective(A.ctx, empty, { month: "2026-12", revenueTtc: "10000", covers: "" }, TODAY),
    ).rejects.toThrow("hors taxes");
    // Un zéro oublié (C05-138) ; un HT arrondi à la main reste accepté.
    const ht = (revenueHt: string) =>
      saveObjective(A.ctx, empty, { month: "2026-12", revenueTtc: "12000", revenueHt, covers: "" }, TODAY);
    await expect(ht("1000")).rejects.toThrow("la TVA ne dépasse pas 20 %");
    await ht("9900");
    await saveObjective(A.ctx, empty, { month: "2026-12", revenueTtc: "11000", revenueHt: "10000", covers: "" }, TODAY);
    const o = await objectiveMonth(A.ctx, empty, "2026-12", TODAY);
    expect(o.goal).toMatchObject({ ttc: "11000.00", covers: null, average: null });
    expect(o).toMatchObject({ profileKnown: false, done: { sales: null } });
    const r = await weekReview(A.ctx, empty, "2026-12-14", TODAY);
    expect(r.totals).toMatchObject({ sales: null, gap: null });
  });
  it("montant TTC inchangé : le hors taxes du budget ne glisse pas (C11-137)", async () => {
    // Seuls les couverts changent : aucune TVA à recalculer, donc rien à redemander non plus.
    await saveObjective(A.ctx, empty, { month: "2026-12", revenueTtc: "11 000,00", covers: "500" }, TODAY);
    expect((await objectiveMonth(A.ctx, empty, "2026-12", TODAY)).goal).toMatchObject({
      ttc: "11000.00",
      ht: "10000.00",
      covers: 500,
    });
    await saveObjective(A.ctx, empty, { month: "2026-12", revenueTtc: "11000", covers: "" }, TODAY);
  });
  it("changer le CA HT dans Finance › Budget remplace l'objectif TTC tapé, la même valeur le garde", async () => {
    const budget = (revenueHt: string) => saveBudget(A.ctx, { establishmentId: est, month: "2026-12", revenueHt });
    await budget("30000");
    expect((await objectiveMonth(A.ctx, est, "2026-12", TODAY)).goal).toMatchObject({ source: "tape" });
    await budget("40000");
    expect((await objectiveMonth(A.ctx, est, "2026-12", TODAY)).goal).toMatchObject({
      ttc: "44000.00",
      source: "budget",
    });
    await saveObjective(A.ctx, est, { month: "2026-12", revenueTtc: "33000", covers: "" }, TODAY);
  });
  it("semaine et bilan : objectif et ventes portent sur les mêmes jours", async () => {
    const w = await weekReview(A.ctx, est, "2026-12-16", TODAY);
    expect(w).toMatchObject({ from: "2026-12-14", to: "2026-12-20", partial: false, restFrom: "2026-12-21" });
    expect(w.totals.sales).toBe("6600.00");
    // Une semaine déjà suivie d'autres ventes se lit au passé, la dernière connue au présent (C05-075).
    expect(w.restPast).toBe(true);
    expect((await weekReview(A.ctx, est, TODAY, TODAY)).restPast).toBe(false);
    const m = await monthReview(A.ctx, est, "2026-12", TODAY);
    expect(m).toMatchObject({ partial: true, until: "2026-12-21" });
    expect(m.totals.sales).toBe("19800.00");
    expect(Number(m.totals.goal)).toBeLessThan(33000);
    expect((await monthReview(A.ctx, est, "2026-11", TODAY)).totals.goal).toBeNull();
  });
  it("semaine à cheval sur deux mois : le mois des ventes connues, chaque jour face à son mois (C05-059)", async () => {
    const company = (await createCompany(A.ctx, { legalName: "Nouvel an SAS" })).id;
    const place = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot Nouvel An" })).id;
    await sell(daysBetween("2026-10-01", "2026-12-30"), place);
    await saveObjective(A.ctx, place, { month: "2026-12", revenueTtc: "31000", covers: "" }, "2026-12-31");
    // 31 décembre : la semaine finit en janvier, mais seul décembre a des ventes.
    const eve = await weekReview(A.ctx, place, "2026-12-31", "2026-12-31");
    expect(eve).toMatchObject({ month: "2026-12", monthGoal: "31000.00", withoutGoal: null, daysLeft: 1 });
    expect(eve.rest).toBe("-2000.00");
    // Semaine finie sans objectif de janvier : c'est bien janvier qui manque.
    await sell(daysBetween("2026-12-31", "2027-01-03"), place);
    const after = (day = "2027-01-04") => weekReview(A.ctx, place, "2026-12-28", day);
    expect(await after()).toMatchObject({ month: "2027-01", withoutGoal: "2027-01", goalCovers: null });
    await saveObjective(A.ctx, place, { month: "2027-01", revenueTtc: "31000", covers: "310" }, "2027-01-04");
    // Décembre vise 22 € par couvert, janvier 100 € : 4 jours à 46 couverts environ, 3 jours à 10.
    const w = await after();
    expect(w.goalCovers).toBe(212);
    expect(w).toMatchObject({ goalAverage: "33.02", withoutGoal: null });
  });
  it("bilan d'un mois en cours : comparé aux mêmes jours de semaine, un an avant (C19-135)", async () => {
    const company = (await createCompany(A.ctx, { legalName: "Un an SAS" })).id;
    const place = (await createEstablishment(A.ctx, { companyId: company, name: "Un an" })).id;
    const open = (from: string, to: string) => daysBetween(from, to).filter((d) => isoWeekday(d) !== 7);
    await sell(open("2025-12-02", "2025-12-31"), place);
    await sell(open("2026-12-01", "2026-12-21"), place);
    const m = await monthReview(A.ctx, place, "2026-12", TODAY);
    // Mardi 1er au lundi 21 face au mardi 2 au lundi 22 : dix-huit jours ouverts des deux côtés.
    expect(m).toMatchObject({ yearBefore: "19800.00", yearGrowth: "0.0" });
  });
  it("bilan : un mois d'avant importé en cours de route n'est pas comparé (C05-042)", async () => {
    // Ventes importées depuis le 1er octobre : novembre se compare à octobre.
    expect(await monthReview(A.ctx, est, "2026-11", TODAY)).toMatchObject({
      previousFrom: null,
      previousGrowth: "-7.4",
    });
    const company = (await createCompany(A.ctx, { legalName: "Import SAS" })).id;
    const late = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot importé en route" })).id;
    await sell(daysBetween("2026-10-20", "2026-11-30"), late);
    const r = await monthReview(A.ctx, late, "2026-11", TODAY);
    expect(r).toMatchObject({ partial: false, previousFrom: "2026-10-20", previousGrowth: null });
    expect(r.history[1]!.sales).toBe("13200.00");
    expect((await objectivePdf(A.ctx, late, "bilan", "2026-11", TODAY)).length).toBeGreaterThan(1000);
  });
  it("droits et cloisonnement", async () => {
    await expect(objectiveMonth(as("rh"), est, "2026-12", TODAY)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      saveObjective(as("manager"), est, { month: "2026-12", revenueTtc: "1", covers: "" }, TODAY),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(objectiveMonth(B.ctx, est, "2026-12", TODAY)).rejects.toThrow();
    await expect(saveObjective(B.ctx, est, { month: "2026-12", revenueTtc: "1", covers: "" }, TODAY)).rejects.toThrow();
    await expect(objectiveMonth(A.ctx, est, "2026-13", TODAY)).rejects.toThrow();
  });
  it("les ventes visées HT arrivent dans le planning de la semaine", async () => {
    await goalToPlanning(A.ctx, est, "2026-12-21", TODAY);
    const rows = await db
      .select()
      .from(schema.planningDayBudgets)
      .where(eq(schema.planningDayBudgets.establishmentId, est));
    expect(rows).toHaveLength(7);
    expect(rows.find((r) => r.date === "2026-12-27")!.salesHt).toBe("0.0000");
    await expect(goalToPlanning(as("viewer"), est, "2026-12-21", TODAY)).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("PDF et envois", () => {
  it("les trois PDF s'ouvrent, avec ou sans chiffres de salaires", async () => {
    for (const [kind, at] of [
      ["semaine", "2026-12-14"],
      ["bilan", "2026-12"],
      ["plan", "2026-12"],
    ] as const)
      for (const team of [false, true]) {
        const pdf = await objectivePdf(A.ctx, est, kind, at, TODAY, team);
        expect(Buffer.from(pdf).subarray(0, 4).toString()).toBe("%PDF");
      }
  });
  it("tout est coupé au départ ; il faut un destinataire de l'organisation et le droit budget", async () => {
    const s = await objectiveSendingSettings(A.ctx, est);
    expect(s).toMatchObject({ week: false, review: false, plan: false, mailReady: false });
    expect(s.people.map((p) => p.id)).toEqual([A.ctx.userId]);
    const on = { week: true, review: false, plan: false };
    await expect(saveObjectiveSendings(A.ctx, est, { ...on, recipients: [B.ctx.userId] }, TODAY)).rejects.toThrow(
      "au moins une personne",
    );
    await expect(
      saveObjectiveSendings(as("viewer"), est, { ...on, recipients: [A.ctx.userId] }, TODAY),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(mailObjectivePdf(A.ctx, est, "semaine", "2026-12-14", TODAY)).rejects.toThrow("Activez d'abord");
  });
  it("les droits de plusieurs comptes lus ensemble sont ceux lus un par un (C10-069)", async () => {
    const org = A.ctx.organizationId;
    const ids = [A.ctx.userId!, B.ctx.userId!];
    for (const [i, role, all] of [
      [1, "manager", false],
      [2, "viewer", true],
      [3, "staff", false],
    ] as const) {
      const u = await createUser({
        email: `droits${i}@exemple.test`,
        displayName: `D${i}`,
        password: "Fictif-Test-2026!",
      });
      const [m] = await db
        .insert(schema.memberships)
        .values({ organizationId: org, userId: u, role, allEstablishments: all })
        .returning();
      if (i === 1)
        await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: empty });
      ids.push(u);
    }
    const together = await loadAccessContexts(ids, org);
    for (const id of ids) expect(together.get(id) ?? null).toEqual(await loadAccessContext(id, org));
    expect(together.has(B.ctx.userId!)).toBe(false);
    expect(together.get(ids[2]!)!.establishmentIds).toEqual([empty]);
    expect(together.get(ids[4]!)!.establishmentIds).toEqual([]);
    expect((await loadAccessContexts([], org)).size).toBe(0);
    // Le responsable limité à un autre restaurant et le compte salarié ne sont pas proposés.
    const names = (await objectiveSendingSettings(A.ctx, est)).people.map((p) => p.name);
    expect(names).not.toContain("D1");
    expect(names).not.toContain("D3");
    await db.delete(schema.memberships).where(inArray(schema.memberships.userId, ids.slice(2)));
  });
  it("le lundi à 9 h, une seule fois, à la personne choisie ; rien en retard à l'activation", async () => {
    await saveMailSettings(
      A.ctx,
      { address: "resto@gmail.com", senderName: "Bistrot", appPassword: "abcdabcdabcdabcd" },
      "https://altair.exemple.test",
    );
    await saveObjectiveSendings(
      A.ctx,
      est,
      { week: true, review: true, plan: true, recipients: [A.ctx.userId] },
      TODAY,
    );
    expect(await runObjectiveSendings(TODAY, "10:00")).toEqual({ sent: 0, skipped: 0 });
    await sell(daysBetween("2026-12-22", "2026-12-27"));
    expect(await runObjectiveSendings("2026-12-28", "08:59")).toEqual({ sent: 0, skipped: 0 });
    // Rattrapage du lendemain : ni la nuit ni le soir (C16-175).
    for (const t of ["00:05", "08:59", "20:00", "23:30"])
      expect(await runObjectiveSendings("2026-12-29", t)).toEqual({ sent: 0, skipped: 0 });
    // Deux passages en même temps : un seul envoi.
    const both = await Promise.all([
      runObjectiveSendings("2026-12-28", "09:00"),
      runObjectiveSendings("2026-12-28", "09:00"),
    ]);
    expect(both.reduce((a, r) => a + r.sent, 0)).toBe(1);
    expect(await runObjectiveSendings("2026-12-28", "09:05")).toEqual({ sent: 0, skipped: 0 });
    const [m] = await mails();
    expect(m).toMatchObject({ subject: "Point de la semaine du 21 au 27 décembre · Bistrot Objectif" });
    expect(m!.attachmentId).not.toBeNull();
  });
  it("le 1er : ventes de la veille absentes, l'envoi attend le lendemain, puis bilan et plan partent", async () => {
    expect(await runObjectiveSendings("2027-01-01", "09:00")).toEqual({ sent: 0, skipped: 0 });
    expect(await runObjectiveSendings("2027-01-02", "09:00")).toEqual({ sent: 2, skipped: 0 });
    expect((await mails()).map((m) => m.subject).sort()).toEqual([
      "Bilan de décembre 2026 · Bistrot Objectif",
      "Objectif de janvier 2027 · Bistrot Objectif",
      "Point de la semaine du 21 au 27 décembre · Bistrot Objectif",
    ]);
  });
  it("un membre parti ne reçoit plus rien", async () => {
    const userId = await createUser({
      email: "parti@test.local",
      displayName: "Parti",
      password: "MotDePasseTest-123",
    });
    const M = schema.memberships;
    await db.insert(M).values({ userId, organizationId: A.ctx.organizationId, role: "viewer" });
    await saveObjectiveSendings(
      A.ctx,
      est,
      { week: true, review: false, plan: false, recipients: [userId] },
      "2027-01-02",
    );
    await db.delete(M).where(and(eq(M.userId, userId), eq(M.organizationId, A.ctx.organizationId)));
    await sell(daysBetween("2026-12-28", "2027-01-03"));
    expect(await runObjectiveSendings(addDays("2027-01-03", 1), "09:00")).toEqual({ sent: 0, skipped: 0 });
    expect((await mails()).filter((m) => m.toEmail === "parti@test.local")).toHaveLength(0);
  });
  it("fermé le dimanche : le point part le lundi, sans attendre une vente qui ne viendra pas (C05-028)", async () => {
    const company = (await createCompany(A.ctx, { legalName: "Fermé dimanche SAS" })).id;
    const shut = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot fermé dimanche" })).id;
    await sell(
      daysBetween("2026-10-26", "2026-12-25").filter((d) => isoWeekday(d) !== 7),
      shut,
    );
    const on = { week: true, review: false, plan: false, recipients: [A.ctx.userId] };
    await saveObjectiveSendings(A.ctx, shut, on, TODAY);
    // Le samedi manque encore : on attend.
    expect(await runObjectiveSendings("2026-12-28", "09:00")).toEqual({ sent: 0, skipped: 0 });
    await sell(["2026-12-26"], shut);
    expect(await runObjectiveSendings("2026-12-28", "09:05")).toEqual({ sent: 1, skipped: 0 });
  });
  it("boîte d'envoi coupée le lundi : l'envoi attend trois jours au lieu d'être perdu (C05-054)", async () => {
    const O = schema.organizations;
    const cut = (suspendedAt: Date | null) => db.update(O).set({ suspendedAt }).where(eq(O.id, A.ctx.organizationId));
    const company = (await createCompany(A.ctx, { legalName: "Boîte coupée SAS" })).id;
    const place = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot boîte coupée" })).id;
    await saveObjectiveSendings(
      A.ctx,
      place,
      { week: true, review: false, plan: false, recipients: [A.ctx.userId] },
      "2027-02-03",
    );
    await sell(daysBetween("2027-02-01", "2027-02-28"), place);
    const mine = async () => (await mails()).filter((m) => m.subject.endsWith("Bistrot boîte coupée")).length;
    await cut(new Date());
    await runObjectiveSendings("2027-02-08", "09:00");
    expect(await mine()).toBe(0);
    await cut(null);
    await runObjectiveSendings("2027-02-09", "09:00");
    expect(await mine()).toBe(1);
    // Coupée plus de trois jours : la période est passée, rien ne part en retard.
    await cut(new Date());
    await runObjectiveSendings("2027-02-15", "09:00");
    await runObjectiveSendings("2027-02-19", "09:00");
    await cut(null);
    await runObjectiveSendings("2027-02-20", "09:00");
    expect(await mine()).toBe(1);
  });
  it("PDF impossible à préparer : la semaine n'est pas perdue, elle part à la passe suivante (C16-221)", async () => {
    const company = (await createCompany(A.ctx, { legalName: "PDF en panne SAS" })).id;
    const place = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot PDF en panne" })).id;
    const on = { week: true, review: false, plan: false, recipients: [A.ctx.userId] };
    await saveObjectiveSendings(A.ctx, place, on, "2027-03-03");
    await sell(daysBetween("2027-03-01", "2027-03-07"), place);
    const mine = async () => (await mails()).filter((m) => m.subject.endsWith("Bistrot PDF en panne")).length;
    await db.execute(sql`alter table email_attachments add constraint panne_test check (size < 0) not valid`);
    try {
      await expect(runObjectiveSendings("2027-03-08", "09:00")).rejects.toThrow(/en échec/);
    } finally {
      await db.execute(sql`alter table email_attachments drop constraint panne_test`);
    }
    expect(await mine()).toBe(0);
    await runObjectiveSendings("2027-03-08", "09:15");
    expect(await mine()).toBe(1);
  });
});

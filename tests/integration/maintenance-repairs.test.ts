import { nightDeferral, pushLevel } from "@/lib/notify/priority";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { cancelIntervention, recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { correctIssue, equipmentForCorrection, reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { readIssuePhoto, listInterventions } from "@/lib/services/compliance/maintenance-lecture";
import { equipmentRegister, equipmentSheet, saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { addQuote, decideQuote, releaseQuote, withdrawQuote } from "@/lib/services/compliance/maintenance-devis";
import { attachInvoice, autoLinkInvoices, detachInvoice } from "@/lib/services/compliance/maintenance-factures";
import {
  equipmentInvoices,
  issueRepairs,
  pendingQuotes,
  readRepairFile,
} from "@/lib/services/compliance/maintenance-repairs";
import { maintenanceCostReport } from "@/lib/services/compliance/maintenance-couts";
import { listAlerts } from "@/lib/services/core/alerts";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, company: string, estB: string, fridge: string, oven: string, cook: AccessContext, chef: AccessContext;
const now = new Date("2026-12-10T10:00:00Z");

async function member(orgId: string, name: string, role: "staff" | "chef"): Promise<AccessContext> {
  const userId = await createUser({ email: `${name}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: orgId, role });
  return { userId, organizationId: orgId, role, establishmentIds: null };
}
async function pdf(lines: string[], facturx?: string) {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  lines.forEach((t, i) => page.drawText(t, { x: 50, y: 780 - i * 18, size: 11, font }));
  if (facturx) await doc.attach(new TextEncoder().encode(facturx), "factur-x.xml", { mimeType: "text/xml" });
  return { bytes: await doc.save(), name: "devis.pdf" };
}
const bell = (userId: string, kind: string) =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, kind)));
let ext = 0;
async function pennylaneInvoice(
  establishmentId: string,
  organizationId: string,
  supplier: string,
  amountTtc: string,
  date: string,
  ht?: string,
) {
  const [r] = await db
    .insert(schema.pennylaneRecords)
    .values({
      organizationId,
      establishmentId,
      kind: "supplier_invoice",
      externalId: `pl-${++ext}`,
      number: `PL-${ext}`,
      label: `Facture ${supplier}`,
      thirdParty: supplier,
      date,
      amount: amountTtc,
      raw: ht ? { currency_amount_before_tax: ht } : {},
    })
    .returning({ id: schema.pennylaneRecords.id });
  return r!.id;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Panne");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Panne SAS" });
  company = co.id;
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Autre" })).id;
  fridge = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Chambre froide",
      kind: "chambre_positive",
      tempMin: "0",
      tempMax: "4",
    })
  ).id;
  oven = (
    await saveEquipment(A.ctx, null, { establishmentId: est, name: "Four mixte", kind: "autre", tempTracked: false })
  ).id;
  cook = await member(A.org.id, "commis", "staff");
  chef = await member(A.org.id, "chef", "chef");
});
afterAll(async () => {
  await pool.end();
});

describe("cycle complet d'une panne", () => {
  let issue: string, quote1: string, quote2: string;
  it("signalement : la direction et le chef sont prévenus, pas le commis qui signale", async () => {
    issue = (await reportIssue(cook, { equipmentId: fridge, title: "Ne refroidit plus", severity: "bloquant" }, null))
      .id;
    expect(await bell(A.userId, "panne_signalee")).toHaveLength(1);
    expect((await bell(A.userId, "panne_signalee"))[0]!.title).toBe("Panne bloquante : Chambre froide");
    expect(await bell(chef.userId, "panne_signalee")).toHaveLength(1);
    expect(await bell(cook.userId, "panne_signalee")).toHaveLength(0);
  });
  it("petite panne : prévenue aussi, sans être une urgence de nuit", async () => {
    await reportIssue(cook, { equipmentId: oven, title: "Voyant grillé", severity: "mineur" }, null);
    expect((await bell(chef.userId, "petite_panne"))[0]!.title).toBe("Petite panne : Four mixte");
    expect(pushLevel("maintenance", "petite_panne")).toBe("normal");
    expect(nightDeferral("petite_panne", new Date("2026-12-23T01:10:00Z"))).not.toBeNull();
  });
  it("devis en PDF lu automatiquement ; droits ; direction prévenue", async () => {
    await expect(addQuote(cook, { issueId: issue, repairer: "X", amountHt: "10" }, null, now)).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(addQuote(chef, { issueId: issue, repairer: "Froid Service 75" }, null, now)).rejects.toThrow(
      /montant du devis/,
    );
    const doc = await pdf([
      "FROID SERVICE 75",
      "Devis N° D-2026-77",
      "Date : 08/12/2026",
      "Remplacement du compresseur",
      "Total HT 450,00 EUR",
      "TVA 20% 90,00",
      "Total TTC 540,00 EUR",
    ]);
    const q = await addQuote(chef, { issueId: issue, repairer: "Froid Service 75" }, doc, now);
    quote1 = q.id;
    expect(q).toMatchObject({ amountHt: "450.00", amountTtc: "540.00" });
    const [row] = await db.select().from(schema.maintenanceQuotes).where(eq(schema.maintenanceQuotes.id, q.id));
    expect(row).toMatchObject({
      quoteRef: "D-2026-77",
      receivedOn: "2026-12-08",
      status: "a_valider",
      documentMime: "application/pdf",
    });
    expect((await readRepairFile(A.ctx, "devis", q.id)).mime).toBe("application/pdf");
    await expect(readRepairFile(B.ctx, "devis", q.id)).rejects.toThrow(/introuvable/);
    expect(await bell(A.userId, "devis_a_valider")).toHaveLength(1);
    // Un second devis, saisi, d'un autre réparateur.
    quote2 = (await addQuote(chef, { issueId: issue, repairer: "Clim Express", amountTtc: "690,00" }, null, now)).id;
    const pq = await pendingQuotes(A.ctx, [est]);
    expect(pq.map((x) => x.repairer).sort()).toEqual(["Clim Express", "Froid Service 75"]);
    const alerts = await listAlerts(A.ctx, [est], "2026-12-10");
    expect(alerts.some((a) => a.title.includes("2 devis de réparation à valider"))).toBe(true);
    expect((await issueRepairs(A.ctx, issue)).stage).toBe("devis");
  });
  it("validation réservée à la direction ; le devis retenu refuse l'autre", async () => {
    await expect(decideQuote(chef, { id: quote1, decision: "valide" }, now)).rejects.toThrow(PermissionDeniedError);
    await expect(decideQuote(A.ctx, { id: quote1, decision: "refuse" }, now)).rejects.toThrow(/pourquoi/);
    await expect(decideQuote(B.ctx, { id: quote1, decision: "valide" }, now)).rejects.toThrow(/introuvable/);
    const unread = async (kind: string) => (await bell(A.userId, kind)).filter((n) => !n.readAt).length;
    expect(await unread("devis_a_valider")).toBeGreaterThan(0);
    await decideQuote(A.ctx, { id: quote1, decision: "valide" }, now);
    expect(await unread("devis_a_valider")).toBe(0);
    const quotes = await db.select().from(schema.maintenanceQuotes).where(eq(schema.maintenanceQuotes.issueId, issue));
    expect(Object.fromEntries(quotes.map((q) => [q.id, q.status]))).toEqual({ [quote1]: "valide", [quote2]: "refuse" });
    await expect(decideQuote(A.ctx, { id: quote2, decision: "valide" }, now)).rejects.toThrow(/déjà été traité/);
    expect(await bell(chef.userId, "devis_decide")).toHaveLength(1);
    const r = await issueRepairs(A.ctx, issue);
    expect(r.stage).toBe("valide");
    expect(r.issue.status).toBe("en_cours");
  });
  it("la facture Pennylane du réparateur se rattache toute seule (une seule qui colle)", async () => {
    await pennylaneInvoice(est, A.org.id, "Boucherie Démo", "540.00", "2026-12-09");
    await pennylaneInvoice(est, A.org.id, "FROID SERVICE 75", "2400.00", "2026-12-09"); // autre intervention, montant éloigné
    const good = await pennylaneInvoice(est, A.org.id, "Froid Service 75", "552.00", "2026-12-12", "460.00");
    await pennylaneInvoice(estB, B.org.id, "Froid Service 75", "552.00", "2026-12-12");
    // C19-114 : la même facture archivée dans Pennylane ne compte pas, elle n'empêche pas non plus la bonne.
    const old = await pennylaneInvoice(est, A.org.id, "Froid Service 75", "552.00", "2026-12-11", "460.00");
    await db
      .update(schema.pennylaneRecords)
      .set({ raw: { currency_amount_before_tax: "460.00", archived_at: "2026-12-12T10:00:00Z" } })
      .where(eq(schema.pennylaneRecords.id, old));
    await expect(attachInvoice(A.ctx, { issueId: issue, pennylaneRecordId: old }, null, now)).rejects.toThrow(
      /introuvable/,
    );
    expect(await autoLinkInvoices(A.org.id, est, now)).toBe(1);
    expect(await autoLinkInvoices(A.org.id, est, now)).toBe(0); // idempotent
    const r = await issueRepairs(A.ctx, issue);
    const inv = r.invoices.find((i) => !i.cancelledAt)!;
    expect(inv).toMatchObject({
      source: "pennylane",
      auto: true,
      amountHt: "460.0000",
      amountTtc: "552.0000",
      repairer: "Froid Service 75",
    });
    expect(inv.matchReason).toMatch(/2,2 % près du devis/);
    expect(await bell(A.userId, "facture_rattachee")).toHaveLength(1);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "maintenance_invoice.auto_link"));
    expect(audit).toBeTruthy();
    expect(good).toBeTruthy();
  });
  it("réparée : panne clôturée, le commis est prévenu", async () => {
    await setIssueStatus(A.ctx, { id: issue, status: "resolu", resolution: "Compresseur remplacé" });
    expect((await bell(chef.userId, "panne_signalee")).map((n) => !!n.readAt)).toEqual([true]);
    const r = await issueRepairs(A.ctx, issue);
    expect(r).toMatchObject({ stage: "cloturee", closed: true, waitingInvoice: false });
    expect(await bell(cook.userId, "panne_reparee")).toHaveLength(1);
  });
  it("une mauvaise facture se détache avec un motif et n'est plus jamais rattachée automatiquement", async () => {
    const r = await issueRepairs(A.ctx, issue);
    const inv = r.invoices.find((i) => !i.cancelledAt)!;
    await expect(detachInvoice(chef, inv.id, "")).rejects.toThrow(/pourquoi/);
    await detachInvoice(chef, inv.id, "Facture d'un autre site");
    expect(await autoLinkInvoices(A.org.id, est, now)).toBe(0);
    const again = await issueRepairs(A.ctx, issue);
    expect(again.stage).toBe("reparee");
    expect(again.waitingInvoice).toBe(true);
  });
  it("facture déposée en PDF (Factur-X) ; une seule facture active par panne", async () => {
    const fx = `<rsm:CrossIndustryInvoice xmlns:rsm="a" xmlns:ram="b" xmlns:udt="c"><rsm:ExchangedDocument><ram:ID>FS-555</ram:ID><ram:IssueDateTime><udt:DateTimeString format="102">20261209</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument><ram:SellerTradeParty><ram:Name>Froid Service 75</ram:Name></ram:SellerTradeParty><ram:TaxBasisTotalAmount>450.00</ram:TaxBasisTotalAmount><ram:TaxTotalAmount>90.00</ram:TaxTotalAmount><ram:GrandTotalAmount>540.00</ram:GrandTotalAmount></rsm:CrossIndustryInvoice>`;
    // Un avoir a la même forme et des montants positifs : ce n'est pas le prix de la réparation (C06-126).
    const avoir = fx.replace("</ram:ID>", "</ram:ID><ram:TypeCode>381</ram:TypeCode>");
    await expect(attachInvoice(chef, { issueId: issue }, await pdf(["Avoir"], avoir), now)).rejects.toThrow(/un avoir/);
    const row = await attachInvoice(chef, { issueId: issue }, await pdf(["Facture"], fx), now);
    expect(row).toMatchObject({ source: "document", amountHt: "450.0000", amountTtc: "540.0000" });
    const [inv] = await db.select().from(schema.maintenanceInvoices).where(eq(schema.maintenanceInvoices.id, row.id));
    expect(inv).toMatchObject({
      invoiceNumber: "FS-555",
      invoiceDate: "2026-12-09",
      repairer: "Froid Service 75",
      quoteId: quote1,
    });
    await expect(attachInvoice(chef, { issueId: issue, amountHt: "10" }, null, now)).rejects.toThrow(/déjà sa facture/);
    await expect(db.execute(sql`delete from maintenance_invoices where id = ${row.id}`)).rejects.toThrow();
    await expect(db.execute(sql`delete from maintenance_quotes where id = ${quote1}`)).rejects.toThrow();
    expect((await issueRepairs(A.ctx, issue)).stage).toBe("cloturee");
  });
});

describe("coûts de maintenance", () => {
  it("par mois, équipement et réparateur ; la facture fait foi sur l'intervention de la même panne", async () => {
    // Intervention chiffrée sur la panne (ignorée : facture rattachée) et entretien sans facture sur le four.
    const issues = await db
      .select({ id: schema.maintenanceIssues.id })
      .from(schema.maintenanceIssues)
      .where(eq(schema.maintenanceIssues.equipmentId, fridge));
    await recordIntervention(
      A.ctx,
      {
        equipmentId: fridge,
        issueId: issues[0]!.id,
        performedOn: "2026-12-09",
        kind: "curative",
        description: "Compresseur",
        costHt: "999",
      },
      now,
    );
    await recordIntervention(
      A.ctx,
      {
        equipmentId: oven,
        performedOn: "2026-03-15",
        kind: "preventive",
        provider: "Four Pro",
        description: "Détartrage",
        costHt: "120,10",
      },
      now,
    );
    await attachInvoice(
      A.ctx,
      { equipmentId: oven, kind: "controle", repairer: "Bureau Veritas", invoiceDate: "2025-06-01", amountHt: "200" },
      null,
      now,
    );
    const r = await maintenanceCostReport(A.ctx, est, 2026, now);
    expect(r.report.total).toMatchObject({ totalHt: "570.10", count: 2 });
    expect(r.report.months[11]!.totalHt).toBe("450.00");
    expect(r.report.months[2]!.totalHt).toBe("120.10");
    expect(r.report.byEquipment.map((e) => [e.name, e.bucket.totalHt])).toEqual([
      ["Chambre froide", "450.00"],
      ["Four mixte", "120.10"],
    ]);
    expect(r.report.byRepairer.map((x) => x.name)).toEqual(["Froid Service 75", "Four Pro"]);
    expect(r.totalFigure.value).toBe("570.10");
    expect(r.prevFull.total.totalHt).toBe("200.00");
    expect(r.prevFigure.value).toBe("200.00");
    expect(r.committed).toHaveLength(0);
    // Sans chiffre d'affaires importé : part du CA manquante, jamais 0.
    expect(r.finance?.sharePct).toBeNull();
    expect(r.finance?.gapHt).toBe("570.10");
    const reg = await equipmentRegister(A.ctx, est, now);
    expect(reg.find((x) => x.equipment.id === fridge)!.cost12Ht).toBe("450.0000");
    expect((await equipmentInvoices(A.ctx, oven)).map((i) => i.kind)).toEqual(["controle"]);
  });
  it("droits et isolation", async () => {
    await expect(maintenanceCostReport(B.ctx, est, 2026, now)).rejects.toThrow();
    // L'équipe ne voit aucun montant ; le chef les voit, sans le chiffre d'affaires.
    await expect(maintenanceCostReport(cook, est, 2026, now)).rejects.toThrow(PermissionDeniedError);
    const r = await maintenanceCostReport(chef, est, 2026, now);
    expect(r.finance).toBeNull();
    expect(r.shareFigure).toBeNull();
    // Audit 360° (chantier 06) : l'équipe suit la panne et son étape, sans les devis, factures ni montants.
    const [q] = await db.select().from(schema.maintenanceQuotes).limit(1);
    const seen = await issueRepairs(cook, q!.issueId);
    expect(seen).toMatchObject({ costs: false, quotes: [], invoices: [], validated: null, suggestions: [] });
    expect(seen.stage).toBe((await issueRepairs(A.ctx, q!.issueId)).stage);
    await expect(readRepairFile(cook, "devis", q!.id)).rejects.toThrow(PermissionDeniedError);
    await expect(attachInvoice(cook, { equipmentId: oven, amountHt: "1" }, null, now)).rejects.toThrow(
      PermissionDeniedError,
    );
  });
  it("déconnexion de Pennylane : les factures rattachées depuis Pennylane disparaissent avec les pièces", async () => {
    const before = await db
      .select()
      .from(schema.maintenanceInvoices)
      .where(eq(schema.maintenanceInvoices.source, "pennylane"));
    expect(before).toHaveLength(1);
    await db.delete(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.establishmentId, est));
    expect(
      await db.select().from(schema.maintenanceInvoices).where(eq(schema.maintenanceInvoices.source, "pennylane")),
    ).toHaveLength(0);
    expect(
      (await db.select().from(schema.maintenanceInvoices).where(eq(schema.maintenanceInvoices.source, "document")))
        .length,
    ).toBeGreaterThan(0);
  });
  it("photo de facture : pas lue, montant demandé ; fichier non accepté refusé", async () => {
    const jpeg = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), name: "f.jpg" };
    await expect(attachInvoice(chef, { equipmentId: oven }, jpeg, now)).rejects.toThrow(/photo n'est pas lue/);
    await expect(
      attachInvoice(chef, { equipmentId: oven }, { bytes: new TextEncoder().encode("hello"), name: "x.txt" }, now),
    ).rejects.toThrow(/PDF ou une photo/);
    const ok = await attachInvoice(chef, { equipmentId: oven, amountTtc: "36" }, jpeg, now);
    expect(ok.source).toBe("document");
  });
});

describe("audit 360°, chantier 06, tour 3", () => {
  let hood: string;
  const visit = (over: Partial<Parameters<typeof recordIntervention>[1]>) =>
    recordIntervention(
      chef,
      { equipmentId: hood, performedOn: "2026-12-01", kind: "preventive", description: "Dégraissage", ...over },
      now,
    );
  const due = async () => (await equipmentRegister(chef, est, now)).find((r) => r.equipment.id === hood)!;
  beforeAll(async () => {
    hood = (
      await saveEquipment(A.ctx, null, { establishmentId: est, name: "Hotte", kind: "hotte", tempTracked: false })
    ).id;
  });

  it("panne réparée : son devis en attente n'est plus à valider ; rouverte, il le redevient", async () => {
    const issue = (await reportIssue(cook, { equipmentId: hood, title: "Bruit anormal", severity: "genant" }, null)).id;
    await addQuote(chef, { issueId: issue, repairer: "Air Pro", amountHt: "120" }, null, now);
    const waiting = async () => (await pendingQuotes(A.ctx, [est])).filter((q) => q.issueId === issue).length;
    expect(await waiting()).toBe(1);
    await setIssueStatus(chef, { id: issue, status: "resolu", resolution: "Vis resserrée" });
    expect(await waiting()).toBe(0);
    await setIssueStatus(chef, { id: issue, status: "ouvert" });
    expect(await waiting()).toBe(1);
  });

  it("réparée par une intervention : la personne qui a signalé est prévenue une fois, la première réparation reste", async () => {
    const issue = (await reportIssue(cook, { equipmentId: hood, title: "Lampe grillée", severity: "mineur" }, null)).id;
    const before = (await bell(cook.userId, "panne_reparee")).length;
    await visit({ issueId: issue, kind: "curative", description: "Lampe changée", resolveIssue: true });
    await setIssueStatus(A.ctx, { id: issue, status: "resolu", resolution: "Autre texte" });
    const got = await bell(cook.userId, "panne_reparee");
    expect(got).toHaveLength(before + 1);
    expect(got.some((n) => n.body === "Lampe changée")).toBe(true);
    const [row] = await db.select().from(schema.maintenanceIssues).where(eq(schema.maintenanceIssues.id, issue));
    expect(row).toMatchObject({ status: "resolu", resolution: "Lampe changée", resolvedBy: chef.userId });
  });

  it("réparation annulée : la panne est rouverte et signalée, sauf si une autre intervention compte encore", async () => {
    const report = async (title: string) =>
      (await reportIssue(cook, { equipmentId: hood, title, severity: "bloquant" }, null)).id;
    const status = async (id: string) =>
      (await db.select().from(schema.maintenanceIssues).where(eq(schema.maintenanceIssues.id, id)))[0]!;
    const fix = (issueId: string, over = {}) =>
      visit({ issueId, kind: "curative", description: "Moteur changé", resolveIssue: true, ...over });
    const base = (await bell(cook.userId, "panne_rouverte")).length;
    const issue = await report("Moteur arrêté");
    const wrong = await fix(issue);
    expect((await status(issue)).status).toBe("resolu");
    expect(await cancelIntervention(chef, wrong.id, "mauvaise panne")).toEqual({ reopened: true });
    expect(await status(issue)).toMatchObject({ status: "ouvert", resolution: null, resolvedAt: null });
    const told = await bell(cook.userId, "panne_rouverte");
    expect(told).toHaveLength(base + 1);
    expect(told.some((n) => n.body?.includes("mauvaise panne"))).toBe(true);
    // C16-110 : « Panne réparée », devenue fausse, s'éteint ; réparée de nouveau, c'est « Panne rouverte » qui s'éteint.
    const lit = async (kind: string) =>
      (await bell(cook.userId, kind)).filter((n) => n.href?.endsWith(issue) && !n.readAt).length;
    expect([await lit("panne_reparee"), await lit("panne_rouverte")]).toEqual([0, 1]);
    await setIssueStatus(chef, { id: issue, status: "resolu", resolution: "Moteur changé" });
    expect([await lit("panne_reparee"), await lit("panne_rouverte")]).toEqual([1, 0]);
    await setIssueStatus(chef, { id: issue, status: "ouvert" });
    // Doublon : l'autre intervention sur la même panne compte toujours.
    const twice = await report("Moteur bruyant");
    const first = await fix(twice);
    await fix(twice, { costHt: "80" });
    expect(await cancelIntervention(chef, first.id, "doublon")).toEqual({ reopened: false });
    expect((await status(twice)).status).toBe("resolu");
    // Première visite sans réparer, puis réparation annulée : la première ne garde pas la panne close (C06-088).
    const late = await report("Moteur qui siffle");
    const look = await fix(late, { resolveIssue: false, description: "Diagnostic, pièce commandée" });
    expect(await status(late)).toMatchObject({ status: "en_cours", resolvedAt: null });
    const done = await fix(late);
    expect(done.id).not.toBe(look.id);
    expect(await cancelIntervention(chef, done.id, "pièce pas encore reçue")).toEqual({ reopened: true });
    expect(await status(late)).toMatchObject({ status: "en_cours", resolution: null });
    // Réparée depuis le suivi, pas par l'intervention : elle reste réparée.
    const manual = await report("Filtre bouché");
    const seen = await fix(manual, { resolveIssue: false });
    await setIssueStatus(chef, { id: manual, status: "resolu", resolution: "Filtre lavé" });
    expect(await cancelIntervention(chef, seen.id, "erreur")).toEqual({ reopened: false });
    expect((await status(manual)).status).toBe("resolu");
    await setIssueStatus(chef, { id: manual, status: "ouvert" });
    expect(await bell(cook.userId, "panne_rouverte")).toHaveLength(base + 4);
    // Les autres responsables sont prévenus aussi, pas la personne qui vient de rouvrir (C06-090).
    const again = (u: string) =>
      bell(u, "panne_signalee").then((l) => l.filter((n) => n.body?.startsWith("Filtre bouché · rouverte")));
    expect((await again(A.ctx.userId)).map((n) => n.title)).toEqual(["Panne bloquante : Hotte"]);
    expect(await again(chef.userId)).toEqual([]);
  });

  it("panne réparée : la date de la visite, jamais avant le signalement ; le premier texte est gardé et dit", async () => {
    const mixer = { establishmentId: est, name: "Pétrin", kind: "autre" as const, tempTracked: false };
    const { id: dough } = await saveEquipment(A.ctx, null, mixer);
    const report = async (title: string) =>
      (await reportIssue(cook, { equipmentId: dough, title, severity: "genant" }, null)).id;
    const row = async (id: string) =>
      (await db.select().from(schema.maintenanceIssues).where(eq(schema.maintenanceIssues.id, id)))[0]!;
    const fix = (issueId: string, daysAgo: number) =>
      recordIntervention(chef, {
        equipmentId: dough,
        issueId,
        kind: "curative",
        performedOn: new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10),
        description: `Courroie changée il y a ${daysAgo} jours`,
        resolveIssue: true,
      });
    const old = await report("Courroie usée");
    const reportedAt = new Date(Date.now() - 20 * 86_400_000);
    await db.update(schema.maintenanceIssues).set({ reportedAt }).where(eq(schema.maintenanceIssues.id, old));
    const seen = await fix(old, 10);
    expect((await row(old)).resolvedAt!.toISOString()).toBe(`${seen.performedOn}T12:00:00.000Z`);
    const after = await report("Courroie détendue");
    await fix(after, 10);
    expect((await row(after)).resolvedAt).toEqual((await row(after)).reportedAt);
    const twice = await report("Courroie cassée");
    const say = (ctx: typeof chef, resolution: string) =>
      setIssueStatus(ctx, { id: twice, status: "resolu", resolution });
    expect(await say(chef, "Remplacée")).not.toHaveProperty("kept");
    expect(await say(chef, "Remplacée")).not.toHaveProperty("kept");
    expect(await say(A.ctx, "Resserrée")).toMatchObject({ kept: "Remplacée" });
    expect((await row(twice)).resolution).toBe("Remplacée");
  });

  it("prochain entretien : le plus proche, honoré une fois fait ; une intervention annulée ne compte plus", async () => {
    expect((await due()).nextDue).toBeNull();
    await visit({ performedOn: "2026-06-01", nextDueOn: "2026-12-05", costHt: "1800" });
    await visit({ performedOn: "2026-07-01", kind: "reglementaire", description: "Contrôle", nextDueOn: "2027-07-01" });
    expect(await due()).toMatchObject({ nextDue: "2026-12-05", due: "overdue" });
    const wrong = await visit({ performedOn: "2026-12-06" });
    expect((await due()).nextDue).toBe("2027-07-01");
    await expect(cancelIntervention(cook, wrong.id, "erreur")).rejects.toThrow(PermissionDeniedError);
    await expect(cancelIntervention(B.ctx, wrong.id, "erreur")).rejects.toThrow(/introuvable/);
    await expect(cancelIntervention(chef, wrong.id, " ")).rejects.toThrow(/pourquoi/);
    await cancelIntervention(chef, wrong.id, "mauvais équipement");
    await expect(cancelIntervention(chef, wrong.id, "encore")).rejects.toThrow(/déjà annulée/);
    expect(await due()).toMatchObject({ nextDue: "2026-12-05", lastServiceOn: "2026-12-01" });
    const list = await listInterventions(chef, est, { equipmentId: hood });
    expect(list.find((x) => x.i.id === wrong.id)!.i.cancelReason).toBe("mauvais équipement");
    // La même saisie, refaite juste après l'annulation, est bien enregistrée.
    const again = await visit({ performedOn: "2026-12-06" });
    expect(again.id).not.toBe(wrong.id);
  });

  it("fiche d'un équipement : périodicité appliquée au passage suivant, droits et isolation", async () => {
    await saveEquipmentDetails(chef, hood, { serviceEveryMonths: "6", servicePartner: "Air Pro", servicePhone: "01" });
    const r = await visit({ performedOn: "2026-12-07" });
    expect(r.nextDueOn).toBe("2027-06-07");
    const sheet = await equipmentSheet(cook, hood, now);
    expect(sheet).toMatchObject({ nextDue: "2027-06-07", lastServiceOn: "2026-12-07" });
    expect(sheet.interventions.length).toBeGreaterThan(3);
    await expect(equipmentSheet(B.ctx, hood, now)).rejects.toThrow(/introuvable/);
    await expect(saveEquipmentDetails(cook, hood, {})).rejects.toThrow(PermissionDeniedError);
  });

  it("deux gestes à la fois : une seule facture par panne, un seul devis validé", async () => {
    const issue = (await reportIssue(cook, { equipmentId: hood, title: "Moteur arrêté", severity: "bloquant" }, null))
      .id;
    const one = (await addQuote(chef, { issueId: issue, repairer: "Air Pro", amountHt: "300" }, null, now)).id;
    const two = (await addQuote(chef, { issueId: issue, repairer: "Vent Sud", amountHt: "280" }, null, now)).id;
    const choice = await Promise.allSettled(
      [one, two].map((id) => decideQuote(A.ctx, { id, decision: "valide" }, now)),
    );
    expect(choice.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(choice.flatMap((x) => (x.status === "rejected" ? [String(x.reason.message)] : []))[0]).toMatch(/déjà/);
    const bill = { issueId: issue, repairer: "Air Pro", amountHt: "300" };
    const [a, b] = await Promise.all([attachInvoice(chef, bill, null, now), attachInvoice(chef, bill, null, now)]);
    expect(a.id).toBe(b.id);
    await expect(attachInvoice(chef, { ...bill, amountHt: "310" }, null, now)).rejects.toThrow(/déjà sa facture/);
    await detachInvoice(chef, a.id, "à refaire");
    const other = await Promise.allSettled(
      ["301", "302"].map((amountHt) => attachInvoice(chef, { ...bill, amountHt }, null, now)),
    );
    expect(other.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("un devis validé qui ne tient plus s'abandonne avec un motif ; les autres redeviennent à valider", async () => {
    const issue = (await reportIssue(cook, { equipmentId: hood, title: "Filtre cassé", severity: "genant" }, null)).id;
    const gerant = await member(A.org.id, "second-chef", "chef");
    const one = (await addQuote(chef, { issueId: issue, repairer: "Air Pro", amountHt: "300" }, null, now)).id;
    const two = (await addQuote(gerant, { issueId: issue, repairer: "Vent Sud", amountHt: "280" }, null, now)).id;
    const three = (await addQuote(chef, { issueId: issue, repairer: "Trop Cher", amountHt: "900" }, null, now)).id;
    const status = async () =>
      Object.fromEntries(
        (await db.select().from(schema.maintenanceQuotes).where(eq(schema.maintenanceQuotes.issueId, issue))).map(
          (q) => [q.id, q.status],
        ),
      );
    const journal = async (entityId: string) =>
      (
        await db
          .select({ action: schema.auditLog.action })
          .from(schema.auditLog)
          .where(eq(schema.auditLog.entityId, entityId))
          .orderBy(schema.auditLog.createdAt)
      ).map((r) => r.action);
    // La prise en charge par un devis est au journal, une seule fois.
    expect((await journal(issue)).filter((a) => a === "maintenance_issue.status")).toHaveLength(1);

    await decideQuote(A.ctx, { id: three, decision: "refuse", note: "trop cher" }, now);
    await expect(releaseQuote(A.ctx, { id: one, reason: "erreur" }, now)).rejects.toThrow(/plus validé/);
    await decideQuote(A.ctx, { id: one, decision: "valide" }, now);
    // L'auteur du devis écarté est prévenu, et le journal garde ce refus.
    const [told] = await bell(gerant.userId, "devis_decide");
    expect([told!.title, told!.body]).toEqual(["Devis refusé : Hotte", "Vent Sud · Autre devis retenu"]);
    expect(await journal(two)).toEqual(["maintenance_quote.create", "maintenance_quote.reject"]);
    // Une page restée ouverte n'ajoute pas un devis que personne ne pourrait plus valider.
    await expect(addQuote(chef, { issueId: issue, repairer: "Tard Venu", amountHt: "200" }, null, now)).rejects.toThrow(
      /déjà validé/,
    );

    await expect(releaseQuote(chef, { id: one, reason: "ne vient plus" }, now)).rejects.toThrow(PermissionDeniedError);
    await expect(releaseQuote(B.ctx, { id: one, reason: "ne vient plus" }, now)).rejects.toThrow(/introuvable/);
    await expect(releaseQuote(A.ctx, { id: one, reason: " " }, now)).rejects.toThrow(/pourquoi/);
    expect(await releaseQuote(A.ctx, { id: one, reason: "Le réparateur ne vient plus" }, now)).toEqual({ reopened: 1 });
    // Le devis refusé pour son prix reste refusé.
    expect(await status()).toEqual({ [one]: "refuse", [two]: "a_valider", [three]: "refuse" });
    expect((await bell(chef.userId, "devis_decide")).some((n) => n.title === "Devis abandonné : Hotte")).toBe(true);
    // C16-205 : l'auteur du devis écarté apprend qu'il compte de nouveau.
    expect((await bell(gerant.userId, "devis_decide")).map((n) => [n.title, n.body])).toContainEqual([
      "Devis de nouveau à l'étude : Hotte",
      "Vent Sud · Le devis retenu est abandonné",
    ]);
    await decideQuote(A.ctx, { id: two, decision: "valide" }, now);
    expect((await issueRepairs(A.ctx, issue)).validated!.repairer).toBe("Vent Sud");

    // Facture rattachée : c'est elle qu'il faut détacher d'abord.
    const bill = await attachInvoice(chef, { issueId: issue, amountHt: "280" }, null, now);
    await expect(releaseQuote(A.ctx, { id: two, reason: "erreur" }, now)).rejects.toThrow(/détachez-la/);
    await detachInvoice(chef, bill.id, "mauvaise pièce");
    // Réparée sans facture à attendre : la panne se clôture, aucun ancien devis ne revient.
    await setIssueStatus(A.ctx, { id: issue, status: "resolu", resolution: "Sous garantie" });
    expect((await issueRepairs(A.ctx, issue)).waitingInvoice).toBe(true);
    expect(await releaseQuote(A.ctx, { id: two, reason: "Pris sous garantie" }, now)).toEqual({ reopened: 0 });
    expect(await issueRepairs(A.ctx, issue)).toMatchObject({ closed: true, waitingInvoice: false });
  });

  it("signalement corrigé : équipement, gravité et texte, sans marquer la panne « réparée »", async () => {
    const id = (await reportIssue(cook, { equipmentId: hood, title: "Fait du bruit", severity: "mineur" }, null)).id;
    const href = `/maintenance/pannes/${id}`;
    const mine = async (userId: string) =>
      (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, userId))).filter(
        (n) => n.href === href,
      );
    const fixed = { equipmentId: hood, title: "Fait beaucoup de bruit", severity: "mineur" as const };
    await expect(correctIssue(B.ctx, id, fixed)).rejects.toThrow(/introuvable/);
    // Un détail corrigé ne dérange personne une deuxième fois.
    await correctIssue(cook, id, fixed);
    expect(await mine(chef.userId)).toHaveLength(1);
    // Mauvais équipement et panne plus grave : l'ancienne alerte s'éteint, la direction reçoit la bonne.
    expect((await equipmentForCorrection(cook, id)).map((e) => e.id)).toContain(oven);
    await correctIssue(cook, id, { equipmentId: oven, title: "Ne chauffe plus", severity: "bloquant" });
    const list = await mine(chef.userId);
    expect(list.filter((n) => !n.readAt).map((n) => [n.kind, n.title])).toEqual([
      ["panne_signalee", "Panne bloquante : Four mixte"],
    ]);
    expect(list).toHaveLength(2);
    expect((await issueRepairs(A.ctx, id)).issue).toMatchObject({ equipmentName: "Four mixte", status: "ouvert" });
    // Prise en charge : seule la gestion corrige encore ; avec un devis, l'équipement ne change plus.
    await addQuote(chef, { issueId: id, repairer: "Four Pro", amountHt: "90" }, null, now);
    await expect(correctIssue(cook, id, fixed)).rejects.toThrow(/déjà prise en charge/);
    await expect(correctIssue(chef, id, fixed)).rejects.toThrow(/reste sur son équipement/);
    expect(await equipmentForCorrection(chef, id)).toEqual([]);
    await correctIssue(chef, id, { equipmentId: oven, title: "Ne chauffe plus", severity: "genant" });
    await setIssueStatus(chef, { id, status: "resolu", resolution: "Résistance changée" });
    await expect(correctIssue(chef, id, { ...fixed, equipmentId: oven })).rejects.toThrow(/rouvrez-la/);
  });

  it("C06-167 : la photo d'une panne s'ajoute, se remplace et se retire pour de bon", async () => {
    const png = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n, 0, 0, 0]);
    const line = { equipmentId: hood, title: "Vitre fendue", severity: "mineur" as const };
    const id = (await reportIssue(cook, line, png(1))).id;
    // Texte corrigé seul : la photo reste.
    await correctIssue(cook, id, { ...line, title: "Vitre cassée" });
    expect([...(await readIssuePhoto(chef, id)).data]).toContain(1);
    await correctIssue(cook, id, line, undefined, png(2));
    expect((await readIssuePhoto(chef, id)).data[8]).toBe(2);
    await expect(correctIssue(cook, id, line, undefined, new Uint8Array([1, 2, 3]))).rejects.toThrow(/JPEG/);
    await correctIssue(cook, id, line, undefined, null);
    await expect(readIssuePhoto(chef, id)).rejects.toThrow(/introuvable/);
    const [row] = await db.select().from(schema.maintenanceIssues).where(eq(schema.maintenanceIssues.id, id));
    expect([row!.photo, row!.photoMime]).toEqual([null, null]);
    await correctIssue(cook, id, line, undefined, png(3));
    expect((await readIssuePhoto(chef, id)).data[8]).toBe(3);
  });

  it("page restée ouverte : « Prendre en charge » ne rouvre pas une panne réparée entre-temps", async () => {
    const id = (await reportIssue(cook, { equipmentId: hood, title: "Courroie usée", severity: "genant" }, null)).id;
    await setIssueStatus(chef, { id, status: "en_cours" });
    await setIssueStatus(A.ctx, { id, status: "en_cours" });
    // « Rouvrir » depuis une vieille page n'annule pas la prise en charge.
    expect(await setIssueStatus(chef, { id, status: "ouvert" })).toEqual({ id, status: "en_cours" });
    const lines = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, id), eq(schema.auditLog.action, "maintenance_issue.status")));
    expect(lines).toHaveLength(1);
    await setIssueStatus(chef, { id, status: "resolu", resolution: "Courroie changée" });
    const told = (await bell(cook.userId, "panne_rouverte")).length;
    await expect(setIssueStatus(A.ctx, { id, status: "en_cours" })).rejects.toThrow(/marquée réparée/);
    expect((await issueRepairs(A.ctx, id)).issue).toMatchObject({ status: "resolu", resolution: "Courroie changée" });
    expect(await bell(cook.userId, "panne_rouverte")).toHaveLength(told);
    await setIssueStatus(chef, { id, status: "ouvert" });
    expect(await bell(cook.userId, "panne_rouverte")).toHaveLength(told + 1);
  });
});

describe("audit 360°, chantier 06, tour 15", () => {
  const quoted = async (equipmentId: string, title: string, amountHt: string) => {
    const i = await reportIssue(A.ctx, { equipmentId, title, severity: "genant" }, null);
    const q = await addQuote(A.ctx, { issueId: i.id, repairer: "Gaz Express", amountHt }, null, now);
    await decideQuote(A.ctx, { id: q.id, decision: "valide" }, now);
    return i.id;
  };
  it("un avoir Pennylane n'est ni rattaché, ni proposé, ni accepté comme facture (C06-081)", async () => {
    const issue = await quoted(oven, "Brûleur éteint", "300");
    const credit = await pennylaneInvoice(est, A.org.id, "Gaz Express", "-360", "2026-12-10", "-300");
    expect(await autoLinkInvoices(A.org.id, est, now)).toBe(0);
    expect((await issueRepairs(A.ctx, issue)).suggestions).toEqual([]);
    await expect(attachInvoice(A.ctx, { issueId: issue, pennylaneRecordId: credit }, null, now)).rejects.toThrow(
      /avoir/,
    );
    await pennylaneInvoice(est, A.org.id, "Gaz Express", "360", "2026-12-10", "300");
    expect(await autoLinkInvoices(A.org.id, est, now)).toBe(1);
  });
  it("une facture qui va à deux pannes n'est rattachée à aucune, puis se choisit (C06-082)", async () => {
    const one = await quoted(oven, "Thermostat du four", "700");
    const two = await quoted(oven, "Joint du four", "710");
    const bill = await pennylaneInvoice(est, A.org.id, "Gaz Express", "840", "2026-12-10", "700");
    expect(await autoLinkInvoices(A.org.id, est, now)).toBe(0);
    for (const id of [one, two]) expect((await issueRepairs(A.ctx, id)).suggestions.map((x) => x.id)).toContain(bill);
    await attachInvoice(A.ctx, { issueId: two, pennylaneRecordId: bill }, null, now);
    expect((await issueRepairs(A.ctx, two)).invoices).toHaveLength(1);
  });
  it("un HT plus grand que le TTC est refusé sur un devis et une facture (C06-083)", async () => {
    const i = await reportIssue(A.ctx, { equipmentId: oven, title: "Porte du four", severity: "genant" }, null);
    await expect(
      addQuote(A.ctx, { issueId: i.id, repairer: "Gaz Express", amountHt: "120", amountTtc: "100" }, null, now),
    ).rejects.toThrow(/dépasse/);
    await expect(attachInvoice(A.ctx, { issueId: i.id, amountHt: "120", amountTtc: "100" }, null, now)).rejects.toThrow(
      /dépasse/,
    );
    // Réparateur sans TVA : les deux montants sont égaux.
    await addQuote(A.ctx, { issueId: i.id, repairer: "Gaz Express", amountHt: "100", amountTtc: "100" }, null, now);
  });
  it("une dépense connue en TTC seulement ne s'affiche jamais 0,00 € HT (C06-084)", async () => {
    const other = await createEstablishment(A.ctx, { companyId: company, name: "Annexe" });
    const { id: hood } = await saveEquipment(A.ctx, null, {
      establishmentId: other.id,
      name: "Hotte",
      kind: "autre",
      tempTracked: false,
    });
    await attachInvoice(A.ctx, { equipmentId: hood, amountTtc: "240", invoiceDate: "2026-12-01" }, null, now);
    const r = await maintenanceCostReport(A.ctx, other.id, 2026, now);
    expect(r.totalFigure).toMatchObject({ value: null, status: "missing" });
    expect(r.totalFigure.warnings[0]).toMatch(/240,00\s€ TTC/);
    // Aucun devis en attente : zéro engagé, c'est une vraie valeur ; un devis en TTC seul n'est pas additionné au HT.
    expect(r.committedFigure.value).toBe("0.00");
    const i = await reportIssue(A.ctx, { equipmentId: hood, title: "Moteur", severity: "bloquant" }, null);
    const q = await addQuote(A.ctx, { issueId: i.id, repairer: "Air Pur", amountTtc: "600" }, null, now);
    await decideQuote(A.ctx, { id: q.id, decision: "valide" }, now);
    const after = await maintenanceCostReport(A.ctx, other.id, 2026, now);
    expect(after.committedFigure.value).toBeNull();
    expect(after.committedFigure.warnings[0]).toContain("sans montant HT");
  });
  it("entretien noté puis facturé : compté une fois ; deux passages au même prix restent deux (C06-095)", async () => {
    const other = await createEstablishment(A.ctx, { companyId: company, name: "Terrasse" });
    const { id: ice } = await saveEquipment(A.ctx, null, {
      establishmentId: other.id,
      name: "Machine à glaçons",
      kind: "autre",
      tempTracked: false,
    });
    const visit = (performedOn: string, over = {}) =>
      recordIntervention(
        A.ctx,
        { equipmentId: ice, performedOn, kind: "preventive", description: `Détartrage ${performedOn}`, ...over },
        now,
      );
    const totals = async () => [
      (await maintenanceCostReport(A.ctx, other.id, 2026, now)).totalFigure.value,
      Number((await equipmentRegister(A.ctx, other.id, now))[0]!.cost12Ht).toFixed(2),
    ];
    await visit("2026-10-05", { costHt: "80" });
    await visit("2026-11-05", { costHt: "80" });
    expect(await totals()).toEqual(["160.00", "160.00"]);
    const bill = { equipmentId: ice, amountHt: "80", invoiceDate: "2026-11-10" };
    const { id } = await attachInvoice(A.ctx, bill, null, now);
    expect(await totals()).toEqual(["160.00", "160.00"]);
    await detachInvoice(A.ctx, id, "essai");
    expect(await totals()).toEqual(["160.00", "160.00"]);
    // Montant final différent : le numéro de facture suffit. Une facture sans rapport s'ajoute.
    await visit("2026-12-01", { costHt: "200", invoiceRef: "fa-77 " });
    await attachInvoice(
      A.ctx,
      { ...bill, amountHt: "215", invoiceNumber: "FA-77", invoiceDate: "2026-12-08" },
      null,
      now,
    );
    expect(await totals()).toEqual(["375.00", "375.00"]);
    await attachInvoice(A.ctx, { ...bill, amountHt: "50", invoiceDate: "2026-12-09" }, null, now);
    expect(await totals()).toEqual(["425.00", "425.00"]);
  });
  it("facture Pennylane complétée puis archivée : le coût suit, puis la panne attend de nouveau sa facture (C06-096)", async () => {
    const issue = await quoted(oven, "Ventilateur du four", "910");
    const rec = await pennylaneInvoice(est, A.org.id, "Gaz Express", "1092", "2026-12-10");
    expect(await autoLinkInvoices(A.org.id, est, now)).toBe(1);
    const active = async () => (await issueRepairs(A.ctx, issue)).invoices.find((i) => !i.cancelledAt);
    expect(await active()).toMatchObject({ amountHt: null, amountTtc: "1092.0000" });
    const raw = (r: Record<string, string>) =>
      db.update(schema.pennylaneRecords).set({ raw: r }).where(eq(schema.pennylaneRecords.id, rec));
    await raw({ currency_amount_before_tax: "910.00" });
    await autoLinkInvoices(A.org.id, est, now);
    expect(await active()).toMatchObject({ amountHt: "910.0000", amountTtc: "1092.0000" });
    await raw({ currency_amount_before_tax: "910.00", archived_at: "2026-12-12T10:00:00Z" });
    const better = await pennylaneInvoice(est, A.org.id, "Gaz Express", "1080", "2026-12-11", "900");
    expect(await autoLinkInvoices(A.org.id, est, now)).toBe(1);
    expect(better).toBeTruthy();
    const { invoices } = await issueRepairs(A.ctx, issue);
    expect(invoices.map((i) => [i.amountHt, i.cancelReason]).sort()).toEqual([
      ["900.0000", null],
      ["910.0000", "Facture archivée ou supprimée dans Pennylane"],
    ]);
  });
  it("devis mal saisi : retiré avant la décision par qui suit la panne, l'alerte s'éteint (C06-097)", async () => {
    const i = await reportIssue(A.ctx, { equipmentId: oven, title: "Minuteur du four", severity: "genant" }, null);
    const q = await addQuote(chef, { issueId: i.id, repairer: "Gaz Express", amountHt: "1500" }, null, now);
    const mine = async () =>
      (await bell(A.userId, "devis_a_valider")).filter((n) => n.href?.includes(i.id)).map((n) => !!n.readAt);
    expect(await mine()).toEqual([false]);
    await expect(withdrawQuote(cook, { id: q.id, reason: "faute" })).rejects.toThrow(PermissionDeniedError);
    await expect(withdrawQuote(B.ctx, { id: q.id, reason: "faute" })).rejects.toThrow(/introuvable/);
    await expect(withdrawQuote(chef, { id: q.id, reason: " " })).rejects.toThrow(/pourquoi/);
    await withdrawQuote(chef, { id: q.id, reason: "un zéro de trop" }, now);
    expect(await mine()).toEqual([true]);
    expect((await issueRepairs(chef, i.id)).quotes[0]).toMatchObject({
      status: "refuse",
      decisionNote: "Retiré : un zéro de trop",
    });
    await expect(withdrawQuote(chef, { id: q.id, reason: "encore" })).rejects.toThrow(/déjà été traité/);
    // C16-264 : retiré par un collègue, son auteur l'apprend ; retiré par lui-même, rien.
    const told = async () =>
      (await bell(chef.userId, "devis_decide")).filter((n) => n.href?.includes(i.id)).map((n) => [n.title, n.body]);
    expect(await told()).toEqual([]);
    const other = await addQuote(chef, { issueId: i.id, repairer: "Froid Express", amountHt: "90" }, null, now);
    await withdrawQuote(A.ctx, { id: other.id, reason: "mauvais appareil" }, now);
    expect(await told()).toEqual([
      [expect.stringMatching(/^Devis retiré : /), expect.stringMatching(/Froid Express · mauvais appareil$/)],
    ]);
    const ok = await addQuote(chef, { issueId: i.id, repairer: "Gaz Express", amountHt: "150" }, null, now);
    await decideQuote(A.ctx, { id: ok.id, decision: "valide" }, now);
    await expect(withdrawQuote(chef, { id: ok.id, reason: "trop tard" })).rejects.toThrow(/déjà été traité/);
  });
  it("une facture tardive va à la nouvelle panne, pas à l'ancienne ; détachée, son alerte s'éteint (C06-116, C06-117)", async () => {
    const old = await quoted(oven, "Vieille panne jamais facturée", "5000");
    await setIssueStatus(A.ctx, { id: old, status: "resolu", resolution: "Réparée" });
    const repaired = (iso: string) =>
      db
        .update(schema.maintenanceIssues)
        .set({ resolvedAt: new Date(iso) })
        .where(eq(schema.maintenanceIssues.id, old));
    await repaired("2026-03-01T10:00:00Z");
    await db
      .update(schema.maintenanceQuotes)
      .set({ receivedOn: "2026-02-20" })
      .where(eq(schema.maintenanceQuotes.issueId, old));
    const bill = await pennylaneInvoice(est, A.org.id, "Gaz Express", "6000", "2026-12-10", "5000");
    expect(await autoLinkInvoices(A.org.id, est, now)).toBe(0);
    expect((await issueRepairs(A.ctx, old)).suggestions.map((x) => x.id)).toContain(bill);
    const fresh = await quoted(oven, "Nouvelle panne", "5000");
    const [link] = (await issueRepairs(A.ctx, fresh)).invoices;
    expect(link).toMatchObject({ auto: true, amountHt: "5000.0000" });

    const alert = async () =>
      (await bell(A.userId, "facture_rattachee")).filter((n) => n.href?.includes(fresh)).map((n) => !!n.readAt);
    expect(await alert()).toEqual([false]);
    await detachInvoice(A.ctx, link!.id, "Mauvaise pièce");
    expect(await alert()).toEqual([true]);

    // Réparée depuis moins de six mois : la facture arrivée après coup se rattache toujours seule.
    await repaired("2026-08-01T10:00:00Z");
    await pennylaneInvoice(est, A.org.id, "Gaz Express", "6060", "2026-12-09", "5050");
    await releaseQuote(A.ctx, { id: (await issueRepairs(A.ctx, fresh)).validated!.id, reason: "Payée autrement" }, now);
    expect(await autoLinkInvoices(A.org.id, est, now)).toBe(1);
    expect((await issueRepairs(A.ctx, old)).invoices).toHaveLength(1);
  });
  it("visite notée après la réparation : reliée à la panne, comptée une seule fois avec la facture (C06-118)", async () => {
    const e = (
      await saveEquipment(A.ctx, null, { establishmentId: est, name: "Plonge", kind: "autre", tempTracked: false })
    ).id;
    const { id } = await reportIssue(A.ctx, { equipmentId: e, title: "Fuite", severity: "genant" }, null);
    await setIssueStatus(A.ctx, { id, status: "resolu", resolution: "Joint changé" });
    await recordIntervention(
      A.ctx,
      { equipmentId: e, issueId: id, performedOn: "2026-12-09", kind: "curative", description: "Joint", costHt: "120" },
      now,
    );
    await attachInvoice(A.ctx, { issueId: id, repairer: "Plombier", amountHt: "120" }, null, now);
    const { issue } = await issueRepairs(A.ctx, id);
    expect(issue).toMatchObject({ status: "resolu", resolution: "Joint changé" });
    expect(await listInterventions(A.ctx, est, { issueId: id })).toHaveLength(1);
    expect((await equipmentSheet(A.ctx, e, now)).cost12Ht).toMatch(/^120(\.0+)?$/);
  });
  it("sans devis, la facture de la société passée sur cette panne est proposée (C06-132)", async () => {
    const e = (
      await saveEquipment(A.ctx, null, { establishmentId: est, name: "Tireuse", kind: "autre", tempTracked: false })
    ).id;
    const { id } = await reportIssue(A.ctx, { equipmentId: e, title: "Ne tire plus", severity: "genant" }, null);
    const bill = await pennylaneInvoice(est, A.org.id, "Tirage Fictif", "96", todayParis(), "80");
    expect((await issueRepairs(A.ctx, id)).suggestions).toEqual([]);
    await recordIntervention(
      A.ctx,
      {
        equipmentId: e,
        issueId: id,
        performedOn: "2026-12-09",
        kind: "curative",
        provider: "Tirage Fictif",
        description: "Joint",
      },
      now,
    );
    expect((await issueRepairs(A.ctx, id)).suggestions.map((x) => x.id)).toEqual([bill]);
  });
});

it("C06-123 : une facture déjà réglée se dépose en PDF à son vrai montant, pas à 0 €", async () => {
  const lines = ["Facture n° FS-900", "Total HT 100,00", "TVA 20 % 20,00", "Total TTC 120,00", "Net à payer 0,00"];
  const row = await attachInvoice(chef, { equipmentId: oven, kind: "entretien" }, await pdf(lines), now);
  expect(row).toMatchObject({ amountHt: "100.0000", amountTtc: "120.0000" });
  await detachInvoice(chef, row.id, "Essai terminé");
});

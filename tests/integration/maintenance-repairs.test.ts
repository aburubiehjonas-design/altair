import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp";
import {
  equipmentRegister,
  recordIntervention,
  reportIssue,
  setIssueStatus,
} from "@/lib/services/compliance/maintenance";
import {
  addQuote,
  attachInvoice,
  autoLinkInvoices,
  decideQuote,
  detachInvoice,
  equipmentInvoices,
  issueRepairs,
  maintenanceCostReport,
  pendingQuotes,
  readRepairFile,
} from "@/lib/services/compliance/maintenance-repairs";
import { listAlerts } from "@/lib/services/core/alerts";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string, fridge: string, oven: string, cook: AccessContext, chef: AccessContext;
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
    await decideQuote(A.ctx, { id: quote1, decision: "valide" }, now);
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
    expect(inv.matchReason).toMatch(/2,2 % du devis/);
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
    const r = await maintenanceCostReport(cook, est, 2026, now);
    expect(r.finance).toBeNull(); // le commis ne voit pas le chiffre d'affaires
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

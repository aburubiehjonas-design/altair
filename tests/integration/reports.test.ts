import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { importSalesFile } from "@/lib/services/sales";
import { createQuote, sendQuote } from "@/lib/services/quotes";
import { addDocument } from "@/lib/services/business-docs";
import { addSchedule, exportCsv, exportXlsx, listSchedules, managementReport, removeSchedule, reportPdf, runDueSchedules } from "@/lib/services/reports";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createUser } from "@/lib/services/auth";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-12-01";
const NOV = { from: "2026-11-01", to: "2026-11-30" };


beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rapports");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const r = await importSalesFile(A.ctx, { establishmentId: est, fileName: "ventes.csv", content: ["date;reference;categorie;montant_ttc;taux_tva;couverts", "2026-11-02;T1;Cuisine;110,00;10;2", "2026-11-03;T2;Boissons;24,00;20;", "2026-10-05;T0;Cuisine;55,00;10;1", "2025-11-14;T9;Cuisine;88,00;10;2"].join("\n"), today: "2026-11-30" });
  expect(r.ok).toBe(true);
  const q = await createQuote(A.ctx, { establishmentId: est, title: "Anniversaire", eventKind: "groupe", clientName: "Client Test", validUntil: "2026-12-31", lines: [{ label: "Menu", quantity: "10", unitPriceTtc: "40", vatRate: "10" }] }, "2026-11-20");
  await sendQuote(A.ctx, q.id, "http://localhost:3000", { email: false });
  await db.update(schema.quotes).set({ sentAt: new Date("2026-11-21T10:00:00Z") }).where(eq(schema.quotes.id, q.id));
  await addDocument(A.ctx, { establishmentId: est, category: "assurance", title: "Assurance multirisque", expiresOn: "2026-12-10" }, null);
});
afterAll(async () => { await pool.end(); });

describe("rapport de gestion", () => {
  it("sections selon les droits, comparaison à la période précédente, PDF", async () => {
    const r = await managementReport(A.ctx, est, NOV, TODAY);
    expect(r.label).toBe("novembre 2026");
    expect(r.previous).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    const ventes = r.sections.find((s) => s.title.startsWith("Ventes"))!;
    const ttc = ventes.lines.find((l) => /TTC/.test(l.label) && !/moyen/i.test(l.label))!;
    expect(ttc.value).toMatch(/134,00/);
    expect(ttc.previous).toMatch(/55,00/);
    expect(r.lastYear).toEqual({ from: "2025-11-01", to: "2025-11-30" });
    expect(ttc.lastYear).toMatch(/88,00/);
    expect(r.sections.map((s) => s.title).join("|")).toMatch(/Devis/);
    expect(r.sections.map((s) => s.title).join("|")).toMatch(/[ÉE]ch[ée]ances/);
    const pdf = await reportPdf(r, "Rapports");
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
    await expect(managementReport({ ...A.ctx, role: "chef" }, est, NOV, TODAY)).rejects.toThrow(/aucune donnée/);
    await expect(managementReport(B.ctx, est, NOV, TODAY)).rejects.toThrow();
  });

  it("exports CSV : contenu, droits, journal d'audit", async () => {
    const v = await exportCsv(A.ctx, "ventes", est, NOV);
    expect(v.fileName).toBe("altair-ventes-2026-11-01-2026-11-30.csv");
    expect(v.body.startsWith("﻿Date;")).toBe(true);
    expect(v.body).toContain("02/11/2026;Le Bistrot;T1;Cuisine;100,00");
    expect(v.body).not.toContain("T0");
    expect((await exportCsv(A.ctx, "devis", est, NOV)).body).toContain("DEV-2026-0001");
    await expect(exportCsv({ ...A.ctx, role: "chef" }, "banque", est, NOV)).rejects.toThrow(PermissionDeniedError);
    await expect(exportCsv(A.ctx, "inconnu", est, NOV)).rejects.toThrow(/inconnu/);
    await expect(exportCsv(B.ctx, "ventes", est, NOV)).rejects.toThrow(PermissionDeniedError);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "report.export"));
    expect(audit.length).toBe(2);
    const x = await exportXlsx(A.ctx, "ventes", est, NOV);
    expect(x.fileName).toBe("altair-ventes-2026-11-01-2026-11-30.xlsx");
    const sheet = strFromU8(unzipSync(x.body)["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain("<v>100.00</v>");
    expect(sheet).toContain("Le Bistrot");
    await expect(exportXlsx({ ...A.ctx, role: "chef" }, "banque", est, NOV)).rejects.toThrow(PermissionDeniedError);
    await expect(exportXlsx(B.ctx, "ventes", est, NOV)).rejects.toThrow(PermissionDeniedError);
  });
});

describe("envoi automatique", () => {
  it("programmation : validation, droits, suppression", async () => {
    await expect(addSchedule(A.ctx, { frequency: "monthly", recipients: "pas-une-adresse" })).rejects.toThrow(/invalide/);
    await expect(addSchedule({ ...A.ctx, role: "manager" }, { frequency: "monthly", recipients: "a@example.com" })).rejects.toThrow(PermissionDeniedError);
    await expect(addSchedule(A.ctx, { establishmentId: est, frequency: "monthly", recipients: "x@example.com" }).then(() => addSchedule(B.ctx, { establishmentId: est, frequency: "monthly", recipients: "x@example.com" }))).rejects.toThrow(PermissionDeniedError);
    const rows = await listSchedules(A.ctx);
    expect(rows).toHaveLength(1);
    await expect(removeSchedule(B.ctx, rows[0]!.s.id)).rejects.toThrow(/introuvable/);
    await removeSchedule(A.ctx, rows[0]!.s.id);
    expect(await listSchedules(A.ctx)).toHaveLength(0);
  });

  it("envoie une seule fois par période, rien sans boîte d'envoi", async () => {
    await addSchedule(A.ctx, { establishmentId: est, frequency: "monthly", recipients: "Direction@Example.com, comptable@example.com; direction@example.com" });
    expect((await runDueSchedules(TODAY, null)).skipped).toBe(1);
    await db.insert(schema.integrationConnections).values({ organizationId: A.ctx.organizationId, provider: "gmail", status: "connected", secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "http://localhost:3000" } });
    expect(await runDueSchedules(TODAY, null)).toEqual({ sent: 1, skipped: 0 });
    expect(await runDueSchedules(TODAY, null)).toEqual({ sent: 0, skipped: 0 });
    const mails = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "rapport"));
    expect(mails.map((m) => m.toEmail).sort()).toEqual(["comptable@example.com", "direction@example.com"]);
    expect(mails[0]!.subject).toBe("Rapport de gestion : novembre 2026");
    expect(mails[0]!.text).toContain("http://localhost:3000/rapports?");
    expect((await runDueSchedules("2027-01-01", null)).sent).toBe(1);
  });
});

describe("envoi automatique : droits réels de la personne qui programme", () => {
  it("restriction d'établissements respectée, personne désactivée : rien n'est envoyé", async () => {
    const co = await createCompany(A.ctx, { legalName: "Café SARL" });
    const est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Café" })).id;
    const restricted = await createUser({ email: "restreint@test.local", displayName: "Directrice Café", password: "MotDePasseTest-123" });
    const [m] = await db.insert(schema.memberships).values({ userId: restricted, organizationId: A.org.id, role: "director", allEstablishments: false }).returning();
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: est2 });
    await addSchedule({ userId: restricted, organizationId: A.org.id, role: "director", establishmentIds: [est2] }, { frequency: "monthly", recipients: "restreint@example.com" });
    const disabled = await createUser({ email: "desactive@test.local", displayName: "Ancien directeur", password: "MotDePasseTest-123" });
    await db.insert(schema.memberships).values({ userId: disabled, organizationId: A.org.id, role: "director" });
    await addSchedule({ userId: disabled, organizationId: A.org.id, role: "director", establishmentIds: null }, { frequency: "monthly", recipients: "desactive@example.com" });
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, disabled));

    const res = await runDueSchedules("2027-02-01", null);
    expect(res.skipped).toBe(1);
    const mails = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "rapport"));
    const mine = mails.filter((x) => x.toEmail === "restreint@example.com");
    expect(mine).toHaveLength(1);
    expect(mine[0]!.text).toContain("(Le Café)");
    expect(mine[0]!.text).not.toMatch(/\(Le Bistrot/);
    expect(mails.some((x) => x.toEmail === "desactive@example.com")).toBe(false);
  });
});

describe("devis : dates de Paris", () => {
  it("un devis envoyé le 1er novembre à 00 h 30 (Paris) compte en novembre, pas en octobre", async () => {
    const q = await createQuote(A.ctx, { establishmentId: est, title: "Séminaire", eventKind: "groupe", clientName: "Client Minuit", validUntil: "2026-12-31", lines: [{ label: "Menu", quantity: "5", unitPriceTtc: "20", vatRate: "10" }] }, "2026-10-30");
    await sendQuote(A.ctx, q.id, "http://localhost:3000", { email: false });
    await db.update(schema.quotes).set({ sentAt: new Date("2026-10-31T23:30:00Z") }).where(eq(schema.quotes.id, q.id));
    const nov = await managementReport(A.ctx, est, NOV, TODAY);
    expect(nov.sections.find((s) => s.title === "Devis")!.lines[0]!.value).toMatch(/^2 · /);
    const oct = await managementReport(A.ctx, est, { from: "2026-10-01", to: "2026-10-31" }, TODAY);
    expect(oct.sections.find((s) => s.title === "Devis")).toBeUndefined();
  });
});

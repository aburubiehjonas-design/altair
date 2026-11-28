import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { answerQuote, createQuote, duplicateQuote, getQuote, listQuotes, publicQuotePdf, publicQuoteView, quotePdf, sendQuote, setDepositReceived, setQuoteStatus, updateQuote, type QuoteInput } from "@/lib/services/quotes";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-28";
const meta = { ip: "203.0.113.5", userAgent: "test" };
const base = (): QuoteInput => ({
  establishmentId: est, title: "Dîner d'entreprise", eventKind: "seminaire", eventDate: "2026-12-12", eventTime: "20:00", guests: 25,
  clientName: "Jeanne Test", clientCompany: "Test SARL", clientEmail: "jeanne.test@example.com", validUntil: "2026-12-20", depositPercent: "30",
  lines: [{ label: "Menu", quantity: "25", unitPriceTtc: "45", vatRate: "10" }, { label: "Vins", quantity: "10", unitPriceTtc: "32,50", vatRate: "20" }],
});
const tokenOf = (link: string) => decodeURIComponent(link.split("#jeton=")[1]!);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Devis");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  await db.insert(schema.integrationConnections).values({ organizationId: A.ctx.organizationId, provider: "gmail", status: "connected", secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "http://localhost:3000" } });
});
afterAll(async () => { await pool.end(); });

describe("devis", () => {
  it("création : numéro, totaux par taux, acompte ; droits et isolation", async () => {
    const q = await createQuote(A.ctx, base(), TODAY);
    expect(q).toMatchObject({ number: "DEV-2026-0001", status: "brouillon", totalTtc: "1450.0000", depositAmount: "435.0000" });
    const q2 = await createQuote(A.ctx, base(), TODAY);
    expect(q2.number).toBe("DEV-2026-0002");
    await expect(createQuote({ ...A.ctx, role: "chef" }, base(), TODAY)).rejects.toThrow(PermissionDeniedError);
    await expect(createQuote(B.ctx, base(), TODAY)).rejects.toThrow(PermissionDeniedError);
    await expect(getQuote(B.ctx, q.id, TODAY)).rejects.toThrow(/introuvable/);
    await expect(createQuote(A.ctx, { ...base(), lines: [{ label: "Remise", quantity: "1", unitPriceTtc: "-10", vatRate: "10" }] }, TODAY)).rejects.toThrow(/positif/);
    await expect(createQuote(A.ctx, { ...base(), validUntil: "2026-11-01" }, TODAY)).rejects.toThrow(/passée/);
  });

  it("envoi par e-mail avec lien personnel, lecture et PDF côté client, accord en ligne horodaté", async () => {
    const q = await createQuote(A.ctx, { ...base(), title: "Anniversaire" }, TODAY);
    await updateQuote(A.ctx, q.id, { ...base(), title: "Anniversaire 40 ans", guests: 30 });
    const pdf = await quotePdf(A.ctx, q.id);
    expect(Buffer.from(pdf.bytes).subarray(0, 4).toString()).toBe("%PDF");
    const sent = await sendQuote(A.ctx, q.id, "http://localhost:3000", { email: true });
    expect(sent.emailed).toBe(true);
    expect(sent.link).toMatch(/^http:\/\/localhost:3000\/devis-client#jeton=/);
    const [mail] = await db.select().from(schema.emailOutbox).where(and(eq(schema.emailOutbox.organizationId, A.ctx.organizationId), eq(schema.emailOutbox.kind, "devis")));
    expect(mail).toMatchObject({ toEmail: "jeanne.test@example.com" });
    expect(mail!.text).toContain(sent.link);
    await expect(updateQuote(A.ctx, q.id, base())).rejects.toThrow(/brouillon/);
    const token = tokenOf(sent.link);
    const view = await publicQuoteView(token, TODAY);
    expect(view).toMatchObject({ restaurant: "Le Bistrot", title: "Anniversaire 40 ans", status: "envoye", totalTtc: "1450.00" });
    expect(Buffer.from((await publicQuotePdf(token)).bytes).subarray(0, 4).toString()).toBe("%PDF");
    await expect(answerQuote(token, { accept: true, name: "Jeanne Test", consent: false }, meta, TODAY, "http://x")).rejects.toThrow(/Bon pour accord/);
    await expect(answerQuote(token, { accept: true, name: "Jeanne Test", consent: true }, meta, "2026-12-21", "http://x")).rejects.toThrow(/expiré/);
    await answerQuote(token, { accept: true, name: "Jeanne Test", consent: true }, meta, TODAY, "http://x");
    const g = await getQuote(A.ctx, q.id, TODAY);
    expect(g).toMatchObject({ status: "accepte", acceptedName: "Jeanne Test", acceptedVia: "lien", acceptedMeta: { ip: "203.0.113.5" } });
    expect(g.viewedAt).not.toBeNull();
    await expect(answerQuote(token, { accept: false }, meta, TODAY, "http://x")).rejects.toThrow(/déjà accepté/);
    const notified = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "devis_accepte"));
    expect(notified[0]!.toEmail).toBe("resto.test@example.com");
    await setDepositReceived(A.ctx, q.id, "2026-11-29");
    expect((await getQuote(A.ctx, q.id, TODAY)).depositReceivedOn).toBe("2026-11-29");
  });

  it("refus en ligne, renvoi (l'ancien lien ne marche plus), statuts à la main, duplication, liste", async () => {
    const q = await createQuote(A.ctx, base(), TODAY);
    const first = await sendQuote(A.ctx, q.id, "http://h", { email: false });
    expect(first.emailed).toBe(false);
    const second = await sendQuote(A.ctx, q.id, "http://h", { email: false });
    await expect(publicQuoteView(tokenOf(first.link), TODAY)).rejects.toThrow(/plus valable/);
    await answerQuote(tokenOf(second.link), { accept: false, note: "Budget" }, meta, TODAY, "http://x");
    expect(await getQuote(A.ctx, q.id, TODAY)).toMatchObject({ status: "refuse", refusedReason: "Budget", tokenHash: null });
    await setQuoteStatus(A.ctx, q.id, "brouillon");
    await expect(setQuoteStatus(A.ctx, q.id, "accepte", { name: "X" })).rejects.toThrow(/impossible/);
    await sendQuote(A.ctx, q.id, "http://h", { email: false });
    await expect(setQuoteStatus(A.ctx, q.id, "accepte", {})).rejects.toThrow(/qui/);
    await setQuoteStatus(A.ctx, q.id, "accepte", { name: "Accord téléphonique" });
    expect((await getQuote(A.ctx, q.id, TODAY)).acceptedVia).toBe("manuel");
    const copy = await duplicateQuote(A.ctx, q.id, TODAY);
    expect(copy).toMatchObject({ status: "brouillon", eventDate: null, totalTtc: "1450.0000" });
    const list = await listQuotes(A.ctx, { selection: est, filter: "tous" }, TODAY);
    expect(list.rows.length).toBe(5);
    expect(list.stats).toMatchObject({ acceptedCount: 2, depositsDue: 1 });
    const viewer = await listQuotes({ ...A.ctx, role: "viewer" }, { selection: est, filter: "accepte" }, TODAY);
    expect(viewer.rows.length).toBe(2);
    await expect(sendQuote({ ...A.ctx, role: "viewer" }, q.id, "http://h", { email: false })).rejects.toThrow(PermissionDeniedError);
  });
});

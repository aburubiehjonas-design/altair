import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  answerQuote,
  createQuote,
  duplicateQuote,
  getQuote,
  listQuotes,
  publicQuotePdf,
  publicQuoteView,
  quotePdf,
  sendQuote,
  setDepositReceived,
  setQuoteStatus,
  updateQuote,
  type QuoteInput,
} from "@/lib/services/finance/quotes";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-28";
const meta = { ip: "203.0.113.5", userAgent: "test" };
const base = (): QuoteInput => ({
  establishmentId: est,
  title: "Dîner d'entreprise",
  eventKind: "seminaire",
  eventDate: "2026-12-12",
  eventTime: "20:00",
  guests: 25,
  clientName: "Jeanne Test",
  clientCompany: "Test SARL",
  clientEmail: "jeanne.test@example.com",
  validUntil: "2026-12-20",
  depositPercent: "30",
  lines: [
    { label: "Menu", quantity: "25", unitPriceTtc: "45", vatRate: "10" },
    { label: "Vins", quantity: "10", unitPriceTtc: "32,50", vatRate: "20" },
  ],
});
const tokenOf = (link: string) => decodeURIComponent(link.split("#jeton=")[1]!);

beforeAll(async () => {
  // Horloge fixée au jour du test : les dates d'acceptation (new Date()) tombent dans le mois de TODAY,
  // quel que soit le jour où la suite tourne (le 1er décembre, elle échouait).
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(`${TODAY}T11:00:00Z`));
  await resetTestDatabase();
  A = await makeTenant("Devis");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "http://localhost:3000" },
  });
});
afterAll(async () => {
  vi.useRealTimers();
  await pool.end();
});

/** Attend que `n` requêtes de la base de test soient bloquées sur un verrou (ordonnancement déterministe des courses). */
async function waitForLockWaiters(n: number) {
  for (let i = 0; i < 200; i++) {
    const r = await pool.query<{ n: number }>(
      "select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
    );
    if (r.rows[0]!.n >= n) return;
    await new Promise((ok) => setTimeout(ok, 25));
  }
  throw new Error("Aucune requête en attente de verrou.");
}

describe("devis", () => {
  it("création : numéro, totaux par taux, acompte ; droits et isolation", async () => {
    const q = await createQuote(A.ctx, base(), TODAY);
    expect(q).toMatchObject({
      number: "DEV-2026-0001",
      status: "brouillon",
      totalTtc: "1450.0000",
      depositAmount: "435.0000",
    });
    const q2 = await createQuote(A.ctx, base(), TODAY);
    expect(q2.number).toBe("DEV-2026-0002");
    await expect(createQuote({ ...A.ctx, role: "chef" }, base(), TODAY)).rejects.toThrow(PermissionDeniedError);
    await expect(createQuote(B.ctx, base(), TODAY)).rejects.toThrow(PermissionDeniedError);
    await expect(getQuote(B.ctx, q.id, TODAY)).rejects.toThrow(/introuvable/);
    await expect(
      createQuote(
        A.ctx,
        { ...base(), lines: [{ label: "Remise", quantity: "1", unitPriceTtc: "-10", vatRate: "10" }] },
        TODAY,
      ),
    ).rejects.toThrow(/positif/);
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
    const [mail] = await db
      .select()
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.organizationId, A.ctx.organizationId), eq(schema.emailOutbox.kind, "devis")));
    expect(mail).toMatchObject({ toEmail: "jeanne.test@example.com" });
    expect(mail!.text).toContain(sent.link);
    await expect(updateQuote(A.ctx, q.id, base())).rejects.toThrow(/brouillon/);
    const token = tokenOf(sent.link);
    const view = await publicQuoteView(token, TODAY);
    expect(view).toMatchObject({
      restaurant: "Le Bistrot",
      title: "Anniversaire 40 ans",
      status: "envoye",
      totalTtc: "1450.00",
    });
    expect(
      Buffer.from((await publicQuotePdf(token)).bytes)
        .subarray(0, 4)
        .toString(),
    ).toBe("%PDF");
    await expect(
      answerQuote(token, { accept: true, name: "Jeanne Test", consent: false }, meta, TODAY),
    ).rejects.toThrow(/Bon pour accord/);
    await expect(
      answerQuote(token, { accept: true, name: "Jeanne Test", consent: true }, meta, "2026-12-21"),
    ).rejects.toThrow(/expiré/);
    await answerQuote(token, { accept: true, name: "Jeanne Test", consent: true }, meta, TODAY);
    const g = await getQuote(A.ctx, q.id, TODAY);
    expect(g).toMatchObject({
      status: "accepte",
      acceptedName: "Jeanne Test",
      acceptedVia: "lien",
      acceptedMeta: { ip: "203.0.113.5" },
    });
    expect(g.viewedAt).not.toBeNull();
    await expect(answerQuote(token, { accept: false }, meta, TODAY)).rejects.toThrow(/déjà accepté/);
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
    await answerQuote(tokenOf(second.link), { accept: false, note: "Budget" }, meta, TODAY);
    expect(await getQuote(A.ctx, q.id, TODAY)).toMatchObject({
      status: "refuse",
      refusedReason: "Budget",
      tokenHash: null,
    });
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
    await expect(sendQuote({ ...A.ctx, role: "viewer" }, q.id, "http://h", { email: false })).rejects.toThrow(
      PermissionDeniedError,
    );
  });

  it("réponse en ligne : une seule passe (double clic, deux onglets), lien de l'e-mail pris dans la configuration", async () => {
    const q = await createQuote(A.ctx, { ...base(), title: "Double réponse" }, TODAY);
    const token = tokenOf((await sendQuote(A.ctx, q.id, "http://localhost:3000", { email: false })).link);
    const other = await pool.connect();
    try {
      // Un premier onglet accepte ; sa transaction n'est pas encore validée quand le second refuse.
      await other.query("begin");
      await other.query(
        "update quotes set status = 'accepte', accepted_at = $2, accepted_name = 'Jeanne Test', accepted_via = 'lien' where id = $1",
        [q.id, new Date()],
      );
      await other.query(
        "insert into audit_log (organization_id, action, entity_type, entity_id) values ($1, 'quote.accept_online', 'quote', $2)",
        [A.ctx.organizationId, q.id],
      );
      const refuse = answerQuote(token, { accept: false, note: "Finalement non" }, meta, TODAY);
      refuse.catch(() => {});
      await waitForLockWaiters(1);
      await other.query("commit");
      await expect(refuse).rejects.toThrow(/n'attend plus/);
    } finally {
      other.release();
    }
    expect(await getQuote(A.ctx, q.id, TODAY)).toMatchObject({ status: "accepte", refusedReason: null });
    const q2 = await createQuote(A.ctx, { ...base(), title: "Double clic" }, TODAY);
    const token2 = tokenOf((await sendQuote(A.ctx, q2.id, "http://localhost:3000", { email: false })).link);
    await answerQuote(token2, { accept: true, name: "Jeanne Test", consent: true }, meta, TODAY);
    await expect(
      answerQuote(token2, { accept: true, name: "Jeanne Test", consent: true }, meta, TODAY),
    ).rejects.toThrow(/déjà accepté/);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, q.id)));
    expect(audit.filter((a) => a.action === "quote.refuse_online")).toHaveLength(0);
    const mails = (
      await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, A.ctx.organizationId))
    ).filter(
      (m) => m.kind.startsWith("devis_") && (m.text.includes(`/devis/${q.id}`) || m.text.includes(`/devis/${q2.id}`)),
    );
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain(`http://localhost:3000/devis/${q2.id}`);
  });

  it("statut à la main : deux changements simultanés, un seul passe", async () => {
    const q = await createQuote(A.ctx, { ...base(), title: "Deux clics" }, TODAY);
    await sendQuote(A.ctx, q.id, "http://h", { email: false });
    const other = await pool.connect();
    try {
      await other.query("begin");
      await other.query("update quotes set status = 'annule', token_hash = null where id = $1", [q.id]);
      const accept = setQuoteStatus(A.ctx, q.id, "accepte", { name: "Accord oral" });
      accept.catch(() => {});
      await waitForLockWaiters(1);
      await other.query("commit");
      await expect(accept).rejects.toThrow(/vient de changer/);
    } finally {
      other.release();
    }
    expect((await getQuote(A.ctx, q.id, TODAY)).status).toBe("annule");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, q.id), eq(schema.auditLog.action, "quote.status")));
    expect(audit).toHaveLength(0);
  });

  it("renvoi : deux « Renvoyer » simultanés, un seul passe et le premier lien reste valable", async () => {
    const q = await createQuote(A.ctx, { ...base(), title: "Double renvoi" }, TODAY);
    const first = await sendQuote(A.ctx, q.id, "http://localhost:3000", { email: true });
    const [prev] = await db
      .select({ tokenHash: schema.quotes.tokenHash })
      .from(schema.quotes)
      .where(eq(schema.quotes.id, q.id));
    expect(prev!.tokenHash).not.toBeNull();
    const other = await pool.connect();
    try {
      // Un premier renvoi pose un nouveau jeton ; sa transaction n'est pas encore validée quand le second arrive.
      await other.query("begin");
      await other.query(
        "update quotes set token_hash = 'renvoi-concurrent', sent_at = now(), updated_at = now() where id = $1",
        [q.id],
      );
      const resend = sendQuote(A.ctx, q.id, "http://localhost:3000", { email: true });
      resend.catch(() => {});
      await waitForLockWaiters(1);
      await other.query("commit");
      await expect(resend).rejects.toThrow(/vient de changer/);
    } finally {
      other.release();
    }
    const [row] = await db
      .select({ tokenHash: schema.quotes.tokenHash, status: schema.quotes.status })
      .from(schema.quotes)
      .where(eq(schema.quotes.id, q.id));
    expect(row).toMatchObject({ status: "envoye", tokenHash: "renvoi-concurrent" });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, q.id), eq(schema.auditLog.action, "quote.send")));
    expect(audit).toHaveLength(1);
    const mails = (
      await db
        .select()
        .from(schema.emailOutbox)
        .where(and(eq(schema.emailOutbox.organizationId, A.ctx.organizationId), eq(schema.emailOutbox.kind, "devis")))
    ).filter((m) => m.text.includes("Double renvoi"));
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain(first.link);
    // Sans concurrence, le renvoi reste possible.
    const again = await sendQuote(A.ctx, q.id, "http://localhost:3000", { email: false });
    await expect(publicQuoteView(tokenOf(again.link), TODAY)).resolves.toMatchObject({ status: "envoye" });
  });

  it("liste : recherche sans jokers SQL, devis accepté compté dans le mois de Paris", async () => {
    expect((await listQuotes(A.ctx, { selection: est, filter: "tous", q: "%" }, TODAY)).rows).toHaveLength(0);
    expect((await listQuotes(A.ctx, { selection: est, filter: "tous", q: "DEV_2026" }, TODAY)).rows).toHaveLength(0);
    expect((await listQuotes(A.ctx, { selection: est, filter: "tous", q: "DEV-2026-0001" }, TODAY)).rows).toHaveLength(
      1,
    );
    const q = await createQuote(A.ctx, { ...base(), title: "Réveillon" }, TODAY);
    await sendQuote(A.ctx, q.id, "http://h", { email: false });
    await setQuoteStatus(A.ctx, q.id, "accepte", { name: "Accord" });
    // 1er décembre 00 h 30 à Paris = 30 novembre 23 h 30 UTC.
    await db
      .update(schema.quotes)
      .set({ acceptedAt: new Date("2026-11-30T23:30:00Z") })
      .where(eq(schema.quotes.id, q.id));
    const dec = await listQuotes(A.ctx, { selection: est, filter: "tous" }, "2026-12-01");
    expect(dec.stats.acceptedCount).toBe(1);
  });
});

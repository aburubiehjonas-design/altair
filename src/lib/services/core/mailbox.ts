/**
 * ALTAIR Mail (v0.160, cahier des charges §14) : boîtes Gmail reliées en un clic (OAuth 2.0 + PKCE, lecture seule),
 * boîte de réception centralisée, factures, devis et attestations repérés dans les e-mails et leurs pièces jointes,
 * montants lus dans le PDF (Factur-X ou texte, sans IA ni clé payante), rapprochement avec Pennylane, les fournisseurs
 * et les pannes en attente de facture, classement dans Documents, rattachement à une panne.
 *
 * Règles :
 * - Lecture seule : ALTAIR ne modifie, ne déplace, ne supprime ni n'envoie rien dans Gmail (scope gmail.readonly).
 * - Plusieurs boîtes par organisation : boîte d'un établissement (vue par ceux qui y ont accès) ou de toute l'organisation
 *   (vue seulement par les personnes ayant accès à tous les établissements). Droits mail.view et mail.manage.
 * - Rien n'est décidé seul : une facture détectée est « à vérifier » ; la personne la valide, la classe ou l'ignore.
 *   Rien n'est écrit dans Pennylane (comptabilité officielle, accès en lecture seule).
 * - Déconnexion : accès révoqué chez Google (au mieux) puis boîte, e-mails et pièces lus effacés d'ALTAIR.
 * - Utilise l'application Google d'ALTAIR (GOOGLE_OAUTH_CLIENT_ID/SECRET) et la même adresse de retour que la connexion Google.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull, lte, or, sql, count } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { open, seal } from "@/lib/auth/secret-box";
import { toDecimal } from "@/lib/finance";
import { labelSimilarity } from "@/lib/finance/document-match";
import { readRepairDocument, sniffDocumentMime } from "@/lib/maintenance/document-reader";
import type { ReadDocument } from "@/lib/maintenance/invoice-text";
import { parseFrenchAmount } from "@/lib/maintenance/invoice-text";
import { classifyAttachment, classifyMessage, keepAttachment, senderLabel } from "@/lib/mail/classify";
import {
  GMAIL_SCOPE,
  GmailError,
  defaultGmailFetcher,
  fromB64Url,
  getAttachment,
  getMessage,
  listMessageIds,
  parseGmailMessage,
  type GmailFetcher,
} from "@/lib/mail/gmail-api";
import {
  GOOGLE_AUTH_URL,
  GOOGLE_REVOKE_URL,
  GOOGLE_TOKEN_URL,
  GOOGLE_USERINFO_URL,
  googleOAuthConfig,
  pkceChallenge,
  type HttpFetcher,
} from "@/lib/services/account/google-account";
import { addDocumentDetailed } from "@/lib/services/finance/business-docs";
import { attachInvoice } from "@/lib/services/compliance/maintenance-repairs";
import { dispatchNotification, membersWith } from "@/lib/services/core/notification-center";
import { loadAccessContext } from "@/lib/services/core/access";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { logged } from "@/lib/fallback";
import { DomainError } from "@/lib/errors";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const A = schema.mailAccounts,
  M = schema.mailMessages,
  Dc = schema.mailDocuments;

export class MailboxError extends DomainError {}

export const GMAIL_FLOW_COOKIE = "altair_gmail_oauth";
export const MAILBOX_SCOPES = ["openid", "email", GMAIL_SCOPE] as const;
/** Première lecture : les 30 derniers jours. Ensuite : depuis le plus récent e-mail lu, avec une heure de marge. */
export const FIRST_SYNC_DAYS = 30;
/** E-mails lus au plus par boîte et par passage (le reste au passage suivant). */
export const SYNC_BATCH = 40;
/** Lecture automatique toutes les 30 minutes ; après une erreur, reprise espacée (1 h, 2 h, 4 h… 24 h au plus). */
export const SYNC_EVERY_MIN = 30;
const FLOW_TTL_MS = 10 * 60_000;

const b64url = (b: Buffer) => b.toString("base64url");
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const defaultHttp: HttpFetcher = async (url, init) => {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000), cache: "no-store" });
  return { ok: r.ok, status: r.status, json: () => r.json() };
};

/* ──────────────── Visibilité ──────────────── */

type Account = typeof A.$inferSelect;
export const canSee = (ctx: AccessContext, a: Pick<Account, "establishmentId">) =>
  a.establishmentId === null
    ? ctx.establishmentIds === null
    : ctx.establishmentIds === null || ctx.establishmentIds.includes(a.establishmentId);

/** Boîtes de l'organisation visibles par la personne. */
async function visibleAccounts(ctx: AccessContext, dbx: DB | Tx) {
  const rows = await dbx.select().from(A).where(eq(A.organizationId, ctx.organizationId)).orderBy(A.email);
  return rows.filter((a) => canSee(ctx, a));
}

async function loadAccount(ctx: AccessContext, id: string, dbx: DB | Tx) {
  if (!isUuid(id)) throw new MailboxError("Boîte introuvable.", { code: "introuvable" });
  const [a] = await dbx
    .select()
    .from(A)
    .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId)));
  if (!a || !canSee(ctx, a)) throw new MailboxError("Boîte introuvable.", { code: "introuvable" });
  return a;
}

/* ──────────────── Connexion (OAuth Google) ──────────────── */

interface FlowCookie {
  k: "gmail";
  s: string;
  v: string;
  o: string;
  u: string;
  e: string | null;
  exp: number;
}

/** Début de connexion d'une boîte Gmail : adresse de la page Google et cookie chiffré qui protège le retour. */
export async function beginGmailConnect(
  ctx: AccessContext,
  establishmentId: string | null,
  now: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
  dbx: DB = defaultDb,
): Promise<{ url: string; cookie: string }> {
  assertPermission(ctx, "mail.manage");
  if (establishmentId) await requireEstablishment(ctx, establishmentId, dbx);
  else if (ctx.establishmentIds !== null)
    throw new MailboxError(
      "Choisissez l'établissement de cette boîte : une boîte de toute l'organisation est réservée aux personnes qui ont accès à tous les établissements.",
    );
  const cfg = googleOAuthConfig(env);
  if (!cfg.ok) throw new MailboxError(cfg.reason);
  const state = b64url(randomBytes(24)),
    verifier = b64url(randomBytes(48));
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: MAILBOX_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent select_account",
    state,
    code_challenge: pkceChallenge(verifier),
    code_challenge_method: "S256",
  });
  const c: FlowCookie = {
    k: "gmail",
    s: state,
    v: verifier,
    o: ctx.organizationId,
    u: ctx.userId,
    e: establishmentId,
    exp: now.getTime() + FLOW_TTL_MS,
  };
  return { url: `${GOOGLE_AUTH_URL}?${q}`, cookie: seal(JSON.stringify(c)) };
}

function readFlow(raw: string | null | undefined): FlowCookie | null {
  if (!raw) return null;
  try {
    const f = JSON.parse(open(raw)) as FlowCookie;
    return f?.k === "gmail" && typeof f.s === "string" && typeof f.v === "string" ? f : null;
  } catch {
    return null;
  }
}

/** Le retour de Google concerne-t-il une connexion de boîte mail (même adresse de retour que la connexion Google) ? */
export const isGmailFlow = (cookie: string | null | undefined, state: string | null) =>
  !!state && readFlow(cookie)?.s === state;

/** Retour de Google : vérifie la demande, échange le code, lit l'adresse (test réel) et enregistre la boîte. */
export async function finishGmailConnect(
  ctx: AccessContext,
  params: { code?: string | null; state?: string | null; error?: string | null },
  flowCookie: string | null | undefined,
  dbx: DB = defaultDb,
  http: HttpFetcher = defaultHttp,
  now: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ id: string; email: string }> {
  assertPermission(ctx, "mail.manage");
  const cfg = googleOAuthConfig(env);
  if (!cfg.ok) throw new MailboxError(cfg.reason);
  if (params.error)
    throw new MailboxError(
      params.error === "access_denied"
        ? "Connexion annulée sur la page de Google : aucune boîte reliée."
        : "Google a refusé la connexion : réessayez.",
    );
  const flow = readFlow(flowCookie);
  if (
    !flow ||
    flow.exp < now.getTime() ||
    !params.state ||
    flow.s !== params.state ||
    flow.o !== ctx.organizationId ||
    flow.u !== ctx.userId ||
    !params.code
  )
    throw new MailboxError("Demande de connexion expirée ou invalide : relancez « Relier une boîte Gmail ».");
  if (flow.e) await requireEstablishment(ctx, flow.e, dbx);
  else if (ctx.establishmentIds !== null) throw new PermissionDeniedError("establishment");
  const tokenRes = await http(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: cfg.redirectUri,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code_verifier: flow.v,
    }).toString(),
  }).catch(logged("mailbox", null));
  const tok = tokenRes?.ok ? ((await tokenRes.json()) as Record<string, unknown>) : null;
  const accessToken = typeof tok?.access_token === "string" ? tok.access_token : null;
  if (!accessToken)
    throw new MailboxError("Google n'a pas confirmé la connexion (échange du code refusé) : relancez la connexion.");
  const scopes = typeof tok?.scope === "string" ? tok.scope.split(/\s+/).filter(Boolean) : [];
  if (!scopes.includes(GMAIL_SCOPE))
    throw new MailboxError(
      "La lecture des e-mails n'a pas été cochée sur la page de Google : relancez la connexion et acceptez « Afficher vos e-mails ».",
    );
  const refreshToken = typeof tok?.refresh_token === "string" ? tok.refresh_token : null;
  const expiresIn = typeof tok?.expires_in === "number" ? tok.expires_in : 3600;
  const meRes = await http(GOOGLE_USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` } }).catch(
    () => null,
  );
  const me = meRes?.ok ? ((await meRes.json()) as Record<string, unknown>) : null;
  const email = typeof me?.email === "string" ? me.email.toLowerCase() : null;
  if (!email || me?.email_verified === false)
    throw new MailboxError("Adresse de la boîte illisible : connexion non enregistrée.");
  const secretEnc = seal(
    JSON.stringify({ accessToken, refreshToken, expiresAt: new Date(now.getTime() + expiresIn * 1000).toISOString() }),
  );
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(A)
      .where(and(eq(A.organizationId, ctx.organizationId), eq(A.provider, "gmail"), sql`lower(${A.email}) = ${email}`))
      .for("update");
    if (row && !canSee(ctx, row))
      throw new MailboxError("Cette boîte est déjà reliée pour un établissement auquel vous n'avez pas accès.");
    const values = {
      status: "connected",
      secretEnc,
      scopes,
      lastError: null,
      consecutiveFailures: 0,
      nextSyncAt: now,
      connectedBy: ctx.userId,
      establishmentId: flow.e,
    };
    const id = row
      ? (await tx.update(A).set(values).where(eq(A.id, row.id)).returning({ id: A.id }))[0]!.id
      : (
          await tx
            .insert(A)
            .values({ organizationId: ctx.organizationId, provider: "gmail", email, ...values })
            .returning({ id: A.id })
        )[0]!.id;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: row ? "mail.account_reconnect" : "mail.account_connect",
      entityType: "mail_account",
      entityId: id,
      after: { email, establishmentId: flow.e, offline: !!refreshToken },
    });
    return { id, email };
  });
}

/* ──────────────── Jeton d'accès ──────────────── */

interface Tokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string;
}
function readTokens(enc: string | null): Tokens | null {
  if (!enc) return null;
  try {
    const t = JSON.parse(open(enc)) as Partial<Tokens>;
    return typeof t.accessToken === "string"
      ? { accessToken: t.accessToken, refreshToken: t.refreshToken ?? null, expiresAt: String(t.expiresAt ?? "") }
      : null;
  } catch {
    return null;
  }
}

/** Jeton d'accès valable de la boîte (rafraîchi et ré-enregistré chiffré au besoin). Accès retiré : GmailError « revoked ». */
export async function mailAccessToken(
  a: Pick<Account, "id" | "secretEnc">,
  dbx: DB,
  http: HttpFetcher,
  now: Date,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const t = readTokens(a.secretEnc);
  if (!t) throw new GmailError("Accès à la boîte illisible : reliez-la à nouveau.", "revoked");
  const exp = Date.parse(t.expiresAt);
  if (Number.isFinite(exp) && exp - 60_000 > now.getTime()) return t.accessToken;
  if (!t.refreshToken)
    throw new GmailError("Accès à la boîte expiré sans accès hors ligne : reliez-la à nouveau.", "revoked");
  const cfg = googleOAuthConfig(env);
  if (!cfg.ok) throw new GmailError(cfg.reason, "retryable");
  const res = await http(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: t.refreshToken,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
    }).toString(),
  }).catch(logged("mailbox", null));
  if (!res) throw new GmailError("Google injoignable depuis le serveur ALTAIR (réseau).", "retryable");
  const o = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (!res.ok) {
    // En mode test chez Google, l'accès expire au bout de 7 jours : la boîte doit être reliée à nouveau (K-270).
    if (o.error === "invalid_grant")
      throw new GmailError("Accès à la boîte retiré ou expiré chez Google : reliez-la à nouveau.", "revoked");
    throw new GmailError(
      `Google a refusé le renouvellement de l'accès (code ${res.status}).`,
      res.status >= 500 || res.status === 429 ? "retryable" : null,
    );
  }
  const accessToken = typeof o.access_token === "string" ? o.access_token : "";
  if (!accessToken) throw new GmailError("Réponse de Google sans jeton d'accès.", "retryable");
  const next: Tokens = {
    accessToken,
    refreshToken: typeof o.refresh_token === "string" ? o.refresh_token : t.refreshToken,
    expiresAt: new Date(now.getTime() + (typeof o.expires_in === "number" ? o.expires_in : 3600) * 1000).toISOString(),
  };
  await dbx
    .update(A)
    .set({ secretEnc: seal(JSON.stringify(next)) })
    .where(and(eq(A.id, a.id), a.secretEnc ? eq(A.secretEnc, a.secretEnc) : undefined));
  return accessToken;
}

/* ──────────────── Rapprochements ──────────────── */

export interface DocMatch {
  establishmentId: string | null;
  supplierId: string | null;
  pennylaneRecordId: string | null;
  suggestedIssueId: string | null;
  reason: string | null;
}

const sameAmount = (a: string | null, b: string | null) =>
  !!a && !!b && toDecimal(a, "Montant").minus(toDecimal(b, "Montant")).abs().lte("0.02");
const daysApart = (a: string | null, b: string | null) =>
  a && b ? Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000 : Infinity;

/**
 * Rapproche une pièce lue : fournisseur ALTAIR (SIRET, sinon nom proche), facture Pennylane (même numéro, sinon même
 * tiers, même TTC à 2 centimes et date à 15 jours, une seule possible), panne dont le devis est validé et qui attend sa
 * facture (même réparateur, une seule possible). Établissement : celui de la boîte, sinon de la facture Pennylane,
 * sinon l'unique établissement de l'organisation.
 */
export async function matchDocument(
  dbx: DB | Tx,
  organizationId: string,
  d: {
    kind: string;
    supplierName: string | null;
    siret: string | null;
    invoiceNumber: string | null;
    invoiceDate: string | null;
    amountTtc: string | null;
  },
  establishmentId: string | null,
): Promise<DocMatch> {
  const reasons: string[] = [];
  let supplierId: string | null = null;
  const suppliers = await dbx
    .select({ id: schema.suppliers.id, name: schema.suppliers.name, siret: schema.suppliers.siret })
    .from(schema.suppliers)
    .where(eq(schema.suppliers.organizationId, organizationId));
  const bySiret = d.siret ? suppliers.find((s) => s.siret === d.siret) : undefined;
  if (bySiret) {
    supplierId = bySiret.id;
    reasons.push(`fournisseur ${bySiret.name} (SIRET)`);
  } else if (d.supplierName) {
    const best = suppliers
      .map((s) => ({ s, k: labelSimilarity(s.name, d.supplierName!) }))
      .filter((x) => x.k >= 0.6)
      .sort((x, y) => y.k - x.k);
    if (best.length && (best.length === 1 || best[0]!.k > best[1]!.k)) {
      supplierId = best[0]!.s.id;
      reasons.push(`fournisseur ${best[0]!.s.name}`);
    }
  }

  let pennylaneRecordId: string | null = null,
    est = establishmentId;
  if (d.kind === "facture") {
    const R = schema.pennylaneRecords;
    const rows = await dbx
      .select({
        id: R.id,
        establishmentId: R.establishmentId,
        number: R.number,
        thirdParty: R.thirdParty,
        date: R.date,
        amount: R.amount,
      })
      .from(R)
      .where(
        and(
          eq(R.organizationId, organizationId),
          eq(R.kind, "supplier_invoice"),
          est ? eq(R.establishmentId, est) : undefined,
        ),
      )
      .orderBy(desc(R.date))
      .limit(3000);
    const num = d.invoiceNumber?.trim().toLowerCase();
    let hits = num ? rows.filter((r) => r.number?.trim().toLowerCase() === num) : [];
    let why = "même numéro";
    if (hits.length !== 1) {
      hits = rows.filter(
        (r) =>
          sameAmount(r.amount, d.amountTtc) &&
          daysApart(r.date, d.invoiceDate) <= 15 &&
          (!d.supplierName || !r.thirdParty || labelSimilarity(r.thirdParty, d.supplierName) >= 0.6),
      );
      why = "même tiers, même montant TTC, date proche";
    }
    if (hits.length === 1) {
      pennylaneRecordId = hits[0]!.id;
      est ??= hits[0]!.establishmentId;
      reasons.push(`déjà dans Pennylane (${why})`);
    }
  }
  if (!est) {
    const ests = await dbx
      .select({ id: schema.establishments.id })
      .from(schema.establishments)
      .where(eq(schema.establishments.organizationId, organizationId))
      .limit(2);
    if (ests.length === 1) est = ests[0]!.id;
  }

  let suggestedIssueId: string | null = null;
  if (d.kind === "facture" && d.supplierName) {
    const Q = schema.maintenanceQuotes;
    const open = await dbx
      .select({ issueId: Q.issueId, repairer: Q.repairer })
      .from(Q)
      .where(
        and(
          eq(Q.organizationId, organizationId),
          eq(Q.status, "valide"),
          est ? eq(Q.establishmentId, est) : undefined,
          sql`NOT EXISTS (SELECT 1 FROM maintenance_invoices mi WHERE mi.issue_id = ${Q.issueId} AND mi.cancelled_at IS NULL)`,
        ),
      );
    const hits = open.filter((o) => o.repairer && labelSimilarity(o.repairer, d.supplierName!) >= 0.6);
    if (hits.length === 1) {
      suggestedIssueId = hits[0]!.issueId;
      reasons.push(`panne en attente de la facture de ${hits[0]!.repairer}`);
    }
  }
  return {
    establishmentId: est,
    supplierId,
    pennylaneRecordId,
    suggestedIssueId,
    reason: reasons.length ? reasons.join(" · ") : null,
  };
}

/* ──────────────── Lecture d'une boîte ──────────────── */

export interface SyncResult {
  messages: number;
  documents: number;
  invoices: number;
}

/** Destinataires des alertes d'une boîte : droit mail.manage et accès à son établissement (ou à tous, pour une boîte d'organisation). */
export async function mailManagers(dbx: DB | Tx, organizationId: string, establishmentId: string | null) {
  const ids = await membersWith(dbx, organizationId, "mail.manage", establishmentId);
  if (establishmentId) return ids;
  const out: string[] = [];
  for (const id of ids)
    if ((await loadAccessContext(id, organizationId, dbx as DB))?.establishmentIds === null) out.push(id);
  return out;
}

const fmtEur = (v: string | null) =>
  v ? `${toDecimal(v, "Montant").toFixed(2).replace(".", ",")} € TTC` : "montant à lire";

/**
 * Lit les nouveaux e-mails d'une boîte (sans personne connectée : planificateur, bouton « Lire maintenant »).
 * Chaque e-mail est trié ; ses factures, devis et attestations en PDF ou photo sont gardés, lus et rapprochés ;
 * les personnes concernées sont prévenues des factures et attestations reçues. Dédoublonné par l'identifiant Gmail.
 */
export async function syncMailAccount(
  accountId: string,
  opts: { dbx?: DB; http?: HttpFetcher; gmail?: GmailFetcher; now?: Date; env?: NodeJS.ProcessEnv } = {},
): Promise<SyncResult> {
  const dbx = opts.dbx ?? defaultDb,
    now = opts.now ?? new Date(),
    gmail = opts.gmail ?? defaultGmailFetcher;
  const [a] = await dbx.select().from(A).where(eq(A.id, accountId));
  if (!a || a.status === "disabled") throw new MailboxError("Boîte introuvable.", { code: "introuvable" });
  const res: SyncResult = { messages: 0, documents: 0, invoices: 0 };
  try {
    const token = await mailAccessToken(a, dbx, opts.http ?? defaultHttp, now, opts.env);
    const since = a.cursorMs ? Number(a.cursorMs) / 1000 - 3600 : now.getTime() / 1000 - FIRST_SYNC_DAYS * 86_400;
    const ids = await listMessageIds(gmail, token, since, SYNC_BATCH * 3);
    const known = ids.length
      ? new Set(
          (
            await dbx
              .select({ e: M.externalId })
              .from(M)
              .where(and(eq(M.accountId, a.id), inArray(M.externalId, ids)))
          ).map((r) => r.e),
        )
      : new Set<string>();
    let cursor = a.cursorMs ? Number(a.cursorMs) : 0;
    const alerts: { kind: string; title: string; body: string; href: string }[] = [];
    for (const id of ids.filter((x) => !known.has(x)).slice(0, SYNC_BATCH)) {
      const p = parseGmailMessage(await getMessage(gmail, token, id));
      if (!p) continue;
      cursor = Math.max(cursor, p.receivedAt.getTime());
      if (
        p.labels.includes("SPAM") ||
        p.labels.includes("TRASH") ||
        p.labels.includes("DRAFT") ||
        (p.labels.includes("SENT") && !p.labels.includes("INBOX"))
      )
        continue;
      const category = classifyMessage({
        subject: p.subject,
        fileNames: p.attachments.map((x) => x.fileName),
        body: p.bodyText,
      });
      const pieces: {
        partId: string;
        fileName: string;
        bytes: Buffer;
        mime: string;
        kind: string;
        read: ReadDocument | null;
      }[] = [];
      for (const att of p.attachments) {
        const kind = classifyAttachment(att.fileName, category);
        if (!keepAttachment(att, kind)) continue;
        const bytes = att.attachmentId
          ? await getAttachment(gmail, token, p.id, att.attachmentId)
          : att.inlineData
            ? fromB64Url(att.inlineData)
            : null;
        if (!bytes?.length || bytes.length > 4.5 * 1024 * 1024) continue;
        const mime = sniffDocumentMime(bytes);
        if (!mime) continue;
        pieces.push({
          partId: att.partId,
          fileName: att.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120),
          bytes,
          mime,
          kind,
          read: await readRepairDocument(bytes, mime),
        });
      }
      const inserted = await dbx.transaction(async (tx) => {
        const [m] = await tx
          .insert(M)
          .values({
            organizationId: a.organizationId,
            accountId: a.id,
            externalId: p.id,
            threadId: p.threadId,
            fromName: p.fromName,
            fromEmail: p.fromEmail,
            toText: p.to,
            subject: p.subject,
            snippet: p.snippet,
            bodyText: p.bodyText,
            receivedAt: p.receivedAt,
            category,
            attachmentCount: p.attachments.length,
          })
          .onConflictDoNothing()
          .returning({ id: M.id });
        if (!m) return null;
        for (const x of pieces) {
          const r = x.read;
          const supplierName = r?.seller ?? senderLabel(p.fromName, p.fromEmail);
          const amountTtc = r?.totalTtc ?? null;
          const match = await matchDocument(
            tx,
            a.organizationId,
            {
              kind: x.kind,
              supplierName,
              siret: r?.siret ?? null,
              invoiceNumber: r?.number ?? null,
              invoiceDate: r?.date ?? null,
              amountTtc,
            },
            a.establishmentId,
          );
          const [doc] = await tx
            .insert(Dc)
            .values({
              organizationId: a.organizationId,
              messageId: m.id,
              establishmentId: match.establishmentId,
              partId: x.partId,
              fileName: x.fileName,
              mime: x.mime,
              size: x.bytes.length,
              data: x.bytes,
              sha256: createHash("sha256").update(x.bytes).digest("hex"),
              kind: x.kind,
              extracted: r ? { ...r } : null,
              supplierName,
              siret: r?.siret ?? null,
              invoiceNumber: r?.number ?? null,
              invoiceDate: r?.date ?? null,
              amountHt: r?.totalHt ?? null,
              amountTtc,
              supplierId: match.supplierId,
              pennylaneRecordId: match.pennylaneRecordId,
              suggestedIssueId: match.suggestedIssueId,
              matchReason: match.reason,
            })
            .onConflictDoNothing()
            .returning({ id: Dc.id });
          if (!doc) continue;
          res.documents++;
          if (x.kind === "facture") {
            res.invoices++;
            alerts.push({
              kind: "facture_recue",
              title: `Facture reçue : ${supplierName ?? "fournisseur"}`,
              body: `${fmtEur(amountTtc)}${match.pennylaneRecordId ? " · déjà dans Pennylane" : ""}${match.suggestedIssueId ? " · panne en attente de cette facture" : ""} · à vérifier`,
              href: `/boite-mail/factures?d=${doc.id}`,
            });
          } else if (x.kind === "attestation") {
            alerts.push({
              kind: "document_recu",
              title: `Attestation reçue : ${supplierName ?? "expéditeur"}`,
              body: `${x.fileName} · à classer dans Documents`,
              href: `/boite-mail/factures?d=${doc.id}`,
            });
          }
        }
        return m.id;
      });
      if (inserted) res.messages++;
    }
    await dbx.transaction(async (tx) => {
      await tx
        .update(A)
        .set({
          status: "connected",
          lastError: null,
          consecutiveFailures: 0,
          lastSyncAt: now,
          nextSyncAt: new Date(now.getTime() + SYNC_EVERY_MIN * 60_000),
          cursorMs: cursor ? String(cursor) : a.cursorMs,
        })
        .where(eq(A.id, a.id));
      if (alerts.length) {
        const to = await mailManagers(tx, a.organizationId, a.establishmentId);
        // Au-delà de 5 pièces d'un coup (première lecture), une seule notification récapitulative.
        const list =
          alerts.length > 5
            ? [
                {
                  kind: "facture_recue",
                  title: `${alerts.length} pièces reçues dans ${a.email}`,
                  body: `${res.invoices} facture(s) à vérifier.`,
                  href: "/boite-mail/factures",
                },
              ]
            : alerts;
        for (const n of list) await dispatchNotification(tx, a.organizationId, to, { category: "courrier", ...n });
      }
      if (res.messages)
        await writeAudit(tx, {
          organizationId: a.organizationId,
          userId: null,
          action: "mail.sync",
          entityType: "mail_account",
          entityId: a.id,
          after: res,
        });
    });
    // Réponses automatiques (v0.169) : brouillons préparés d'après les modèles, jamais envoyés sans clic d'une personne.
    if (res.messages) {
      try {
        const { prepareReplyDrafts } = await import("@/lib/services/marketing/mail-replies");
        await prepareReplyDrafts(a.organizationId, dbx, now);
      } catch (e) {
        console.error("[boîte mail] réponses", e);
      }
    }
    return res;
  } catch (e) {
    const err = e instanceof GmailError || e instanceof MailboxError ? e : null;
    const message = (err?.message ?? "Erreur technique pendant la lecture de la boîte.").slice(0, 300);
    const revoked = e instanceof GmailError && e.code === "revoked";
    const failures = a.consecutiveFailures + 1;
    const wait = revoked
      ? null
      : new Date(now.getTime() + Math.min(24 * 60, 60 * 2 ** Math.min(failures - 1, 5)) * 60_000);
    await dbx.transaction(async (tx) => {
      await tx
        .update(A)
        .set({ status: "error", lastError: message, consecutiveFailures: failures, nextSyncAt: wait, lastSyncAt: now })
        .where(eq(A.id, a.id));
      // Prévenu une seule fois par panne (première erreur, ou accès retiré).
      if (a.status !== "error" || (revoked && a.lastError !== message)) {
        const to = await mailManagers(tx, a.organizationId, a.establishmentId);
        await dispatchNotification(tx, a.organizationId, to, {
          category: "courrier",
          kind: "boite_mail_erreur",
          title: `Boîte ${a.email} : lecture en échec`,
          body: message,
          href: "/boite-mail/boites",
        });
      }
    });
    if (!err) console.error("[boîte mail]", e);
    throw err ?? new MailboxError(message);
  }
}

/** Passage du planificateur : boîtes dont la lecture est due (hors organisations de démonstration). */
export async function runMailboxSyncs(
  now: Date = new Date(),
  dbx: DB = defaultDb,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ ok: number; failed: number }> {
  if (!googleOAuthConfig(env).ok) return { ok: 0, failed: 0 };
  const due = await dbx
    .select({ id: A.id })
    .from(A)
    .innerJoin(schema.organizations, eq(schema.organizations.id, A.organizationId))
    .where(
      and(inArray(A.status, ["connected", "error"]), lte(A.nextSyncAt, now), eq(schema.organizations.isDemo, false)),
    )
    .limit(20);
  let ok = 0,
    failed = 0;
  for (const d of due) {
    // L'erreur est journalisée (TEC-008) ; l'état de la boîte (« erreur », reprise) est tenu par syncMailAccount.
    try {
      await syncMailAccount(d.id, { dbx, now, env });
      ok++;
    } catch (e) {
      failed++;
      console.error("[boîtes mail] lecture en échec", d.id, e instanceof Error ? e.message : e);
    }
  }
  return { ok, failed };
}

/* ──────────────── Écrans ──────────────── */

export async function listMailAccounts(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "mail.view");
  const rows = await visibleAccounts(ctx, dbx);
  const ests = await dbx
    .select({ id: schema.establishments.id, name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.organizationId, ctx.organizationId));
  return rows.map((a) => ({
    id: a.id,
    email: a.email,
    provider: a.provider,
    status: a.status,
    lastError: a.lastError,
    lastSyncAt: a.lastSyncAt,
    nextSyncAt: a.nextSyncAt,
    establishmentId: a.establishmentId,
    establishment: ests.find((e) => e.id === a.establishmentId)?.name ?? null,
  }));
}

/** Lire une boîte tout de suite (bouton). */
export async function syncMailAccountNow(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
  opts: { http?: HttpFetcher; gmail?: GmailFetcher; now?: Date; env?: NodeJS.ProcessEnv } = {},
) {
  assertPermission(ctx, "mail.manage");
  const a = await loadAccount(ctx, id, dbx);
  return syncMailAccount(a.id, { dbx, ...opts });
}

/** Déconnexion : accès révoqué chez Google (au mieux), puis boîte, e-mails et pièces lus effacés d'ALTAIR. */
export async function disconnectMailAccount(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
  http: HttpFetcher = defaultHttp,
) {
  assertPermission(ctx, "mail.manage");
  const a = await loadAccount(ctx, id, dbx);
  const t = readTokens(a.secretEnc);
  const token = t?.refreshToken ?? t?.accessToken;
  if (token)
    await http(GOOGLE_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    }).catch(logged("mailbox", null));
  return dbx.transaction(async (tx) => {
    const [{ n: messages } = { n: 0 }] = await tx.select({ n: count() }).from(M).where(eq(M.accountId, a.id));
    await tx.delete(A).where(and(eq(A.id, a.id), eq(A.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "mail.account_disconnect",
      entityType: "mail_account",
      entityId: a.id,
      before: { email: a.email },
      after: { messagesDeleted: messages },
    });
    return { email: a.email, messagesDeleted: messages };
  });
}

const PAGE = 50;

/** Boîte de réception centralisée : e-mails de toutes les boîtes visibles, du plus récent au plus ancien. */
export async function listInbox(
  ctx: AccessContext,
  f: { accountId?: string | null; category?: string | null; page?: number } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "mail.view");
  const accounts = await visibleAccounts(ctx, dbx);
  const ids = accounts.filter((a) => !f.accountId || a.id === f.accountId).map((a) => a.id);
  if (!ids.length) return { rows: [], total: 0, unread: 0, page: 1, pages: 1 };
  const where = and(
    eq(M.organizationId, ctx.organizationId),
    inArray(M.accountId, ids),
    isNull(M.archivedAt),
    f.category ? eq(M.category, f.category) : undefined,
  );
  const [{ total, unread } = { total: 0, unread: 0 }] = await dbx
    .select({ total: count(), unread: sql<number>`count(*) FILTER (WHERE ${M.readAt} IS NULL)::int` })
    .from(M)
    .where(where);
  const pages = Math.max(1, Math.ceil(total / PAGE)),
    page = Math.min(Math.max(1, f.page ?? 1), pages);
  const rows = await dbx
    .select({
      id: M.id,
      accountId: M.accountId,
      fromName: M.fromName,
      fromEmail: M.fromEmail,
      subject: M.subject,
      snippet: M.snippet,
      receivedAt: M.receivedAt,
      category: M.category,
      attachmentCount: M.attachmentCount,
      readAt: M.readAt,
    })
    .from(M)
    .where(where)
    .orderBy(desc(M.receivedAt))
    .limit(PAGE)
    .offset((page - 1) * PAGE);
  const email = new Map(accounts.map((a) => [a.id, a.email]));
  return { rows: rows.map((r) => ({ ...r, mailbox: email.get(r.accountId) ?? "" })), total, unread, page, pages };
}

/** Un e-mail (marqué lu dans ALTAIR) et ses pièces gardées. */
export async function getMailMessage(ctx: AccessContext, id: string, dbx: DB = defaultDb, now: Date = new Date()) {
  assertPermission(ctx, "mail.view");
  if (!isUuid(id)) throw new MailboxError("E-mail introuvable.", { code: "introuvable" });
  const [m] = await dbx
    .select()
    .from(M)
    .where(and(eq(M.id, id), eq(M.organizationId, ctx.organizationId)));
  if (!m) throw new MailboxError("E-mail introuvable.", { code: "introuvable" });
  const a = await loadAccount(ctx, m.accountId, dbx).catch(() => {
    throw new MailboxError("E-mail introuvable.", { code: "introuvable" });
  });
  if (!m.readAt) await dbx.update(M).set({ readAt: now }).where(eq(M.id, m.id));
  const docs = await dbx
    .select({
      id: Dc.id,
      fileName: Dc.fileName,
      kind: Dc.kind,
      status: Dc.status,
      amountTtc: Dc.amountTtc,
      supplierName: Dc.supplierName,
    })
    .from(Dc)
    .where(eq(Dc.messageId, m.id));
  return { ...m, mailbox: a.email, documents: docs };
}

/** Pièces reçues (factures, devis, attestations) des boîtes visibles. */
export async function listMailDocuments(
  ctx: AccessContext,
  f: { status?: string | null; kind?: string | null } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "mail.view");
  const accounts = await visibleAccounts(ctx, dbx);
  if (!accounts.length) return [];
  const R = schema.pennylaneRecords;
  const rows = await dbx
    .select({
      id: Dc.id,
      messageId: Dc.messageId,
      establishmentId: Dc.establishmentId,
      fileName: Dc.fileName,
      mime: Dc.mime,
      kind: Dc.kind,
      status: Dc.status,
      supplierName: Dc.supplierName,
      siret: Dc.siret,
      invoiceNumber: Dc.invoiceNumber,
      invoiceDate: Dc.invoiceDate,
      amountHt: Dc.amountHt,
      amountTtc: Dc.amountTtc,
      matchReason: Dc.matchReason,
      supplierId: Dc.supplierId,
      pennylaneRecordId: Dc.pennylaneRecordId,
      pennylaneNumber: R.number,
      suggestedIssueId: Dc.suggestedIssueId,
      businessDocumentId: Dc.businessDocumentId,
      maintenanceInvoiceId: Dc.maintenanceInvoiceId,
      extracted: Dc.extracted,
      subject: M.subject,
      fromEmail: M.fromEmail,
      receivedAt: M.receivedAt,
      accountId: M.accountId,
      createdAt: Dc.createdAt,
    })
    .from(Dc)
    .innerJoin(M, eq(M.id, Dc.messageId))
    .leftJoin(R, eq(R.id, Dc.pennylaneRecordId))
    .where(
      and(
        eq(Dc.organizationId, ctx.organizationId),
        inArray(
          M.accountId,
          accounts.map((a) => a.id),
        ),
        f.status ? eq(Dc.status, f.status) : undefined,
        f.kind ? eq(Dc.kind, f.kind) : undefined,
      ),
    )
    .orderBy(desc(M.receivedAt))
    .limit(300);
  return rows.filter(
    (r) => !r.establishmentId || ctx.establishmentIds === null || ctx.establishmentIds.includes(r.establishmentId),
  );
}

async function loadDoc(ctx: AccessContext, id: string, dbx: DB | Tx) {
  if (!isUuid(id)) throw new MailboxError("Pièce introuvable.", { code: "introuvable" });
  const [d] = await dbx
    .select({ doc: Dc, accountId: M.accountId, fromName: M.fromName, fromEmail: M.fromEmail })
    .from(Dc)
    .innerJoin(M, eq(M.id, Dc.messageId))
    .where(and(eq(Dc.id, id), eq(Dc.organizationId, ctx.organizationId)));
  if (!d) throw new MailboxError("Pièce introuvable.", { code: "introuvable" });
  await loadAccount(ctx, d.accountId, dbx).catch(() => {
    throw new MailboxError("Pièce introuvable.", { code: "introuvable" });
  });
  if (d.doc.establishmentId && ctx.establishmentIds !== null && !ctx.establishmentIds.includes(d.doc.establishmentId))
    throw new MailboxError("Pièce introuvable.", { code: "introuvable" });
  return d.doc;
}

export async function readMailDocumentFile(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "mail.view");
  const d = await loadDoc(ctx, id, dbx);
  return { data: d.data, mime: d.mime, name: d.fileName };
}

const amount = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v ? (parseFrenchAmount(v) ?? "invalid") : null))
  .refine((v) => v !== "invalid", "Montant invalide (ex. 1 250,00)");
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
export const verifySchema = z.object({
  establishmentId: z.string().uuid("Choisissez l'établissement"),
  kind: z.enum(["facture", "devis", "attestation", "autre"]),
  supplierName: optText(120),
  invoiceNumber: optText(80),
  invoiceDate: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Date invalide"),
  amountHt: amount,
  amountTtc: amount,
});

/** Vérification par une personne : établissement, fournisseur, numéro, date et montants confirmés ou corrigés, puis nouveau rapprochement. */
export async function verifyMailDocument(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof verifySchema>,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "mail.manage");
  const v = verifySchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const d = await loadDoc(ctx, id, tx);
    if (v.kind === "facture" && !v.amountTtc && !v.amountHt)
      throw new MailboxError("Indiquez le montant de la facture (HT ou TTC).");
    const match = await matchDocument(
      tx,
      ctx.organizationId,
      {
        kind: v.kind,
        supplierName: v.supplierName,
        siret: d.siret,
        invoiceNumber: v.invoiceNumber,
        invoiceDate: v.invoiceDate,
        amountTtc: v.amountTtc,
      },
      v.establishmentId,
    );
    const after = {
      ...v,
      status: d.status === "classee" ? "classee" : "verifiee",
      supplierId: match.supplierId,
      pennylaneRecordId: match.pennylaneRecordId,
      suggestedIssueId: match.suggestedIssueId,
      matchReason: match.reason,
      decidedBy: ctx.userId,
      decidedAt: now,
    };
    await tx.update(Dc).set(after).where(eq(Dc.id, d.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "mail.document_verify",
      entityType: "mail_document",
      entityId: d.id,
      before: {
        kind: d.kind,
        supplierName: d.supplierName,
        invoiceNumber: d.invoiceNumber,
        invoiceDate: d.invoiceDate,
        amountHt: d.amountHt,
        amountTtc: d.amountTtc,
        establishmentId: d.establishmentId,
      },
      after: { ...v, matchReason: match.reason },
    });
    return match;
  });
}

export async function ignoreMailDocument(ctx: AccessContext, id: string, dbx: DB = defaultDb, now: Date = new Date()) {
  assertPermission(ctx, "mail.manage");
  await dbx.transaction(async (tx) => {
    const d = await loadDoc(ctx, id, tx);
    await tx
      .update(Dc)
      .set({ status: d.status === "ignoree" ? "a_verifier" : "ignoree", decidedBy: ctx.userId, decidedAt: now })
      .where(eq(Dc.id, d.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: d.status === "ignoree" ? "mail.document_restore" : "mail.document_ignore",
      entityType: "mail_document",
      entityId: d.id,
    });
  });
}

/** Range la pièce dans Documents (attestation, contrat, contrôle…) : copie du fichier, avec la même règle de droits que Documents. */
export async function fileMailDocument(
  ctx: AccessContext,
  id: string,
  input: {
    establishmentId: string;
    category: string;
    title: string;
    expiresOn?: string | null;
    issuedOn?: string | null;
  },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "mail.manage");
  const d = await loadDoc(ctx, id, dbx);
  if (d.businessDocumentId) throw new MailboxError("Cette pièce est déjà classée dans Documents.");
  const r = await addDocumentDetailed(
    ctx,
    {
      establishmentId: input.establishmentId,
      category: input.category,
      title: input.title,
      party: d.supplierName,
      reference: d.invoiceNumber,
      issuedOn: input.issuedOn || d.invoiceDate,
      expiresOn: input.expiresOn || null,
      notes: "Reçu par e-mail (ALTAIR Mail).",
    },
    { fileName: d.fileName ?? "document.pdf", bytes: new Uint8Array(d.data) },
    dbx,
  );
  await dbx.transaction(async (tx) => {
    await tx
      .update(Dc)
      .set({
        status: "classee",
        businessDocumentId: r.id,
        establishmentId: input.establishmentId,
        decidedBy: ctx.userId,
        decidedAt: new Date(),
      })
      .where(eq(Dc.id, d.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "mail.document_file",
      entityType: "mail_document",
      entityId: d.id,
      after: { businessDocumentId: r.id, category: input.category },
    });
  });
  return r;
}

/** Rattache la facture reçue à une panne (Maintenance) : facture déposée avec le PDF, montants vérifiés. */
export async function attachMailDocumentToIssue(
  ctx: AccessContext,
  id: string,
  issueId: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "mail.manage");
  const d = await loadDoc(ctx, id, dbx);
  if (d.maintenanceInvoiceId) throw new MailboxError("Cette facture est déjà rattachée à une panne.");
  const row = await attachInvoice(
    ctx,
    {
      issueId,
      repairer: d.supplierName,
      invoiceNumber: d.invoiceNumber,
      invoiceDate: d.invoiceDate && d.invoiceDate <= now.toISOString().slice(0, 10) ? d.invoiceDate : null,
      amountHt: d.amountHt ? toDecimal(d.amountHt, "Montant").toFixed(2) : null,
      amountTtc: d.amountHt ? null : d.amountTtc ? toDecimal(d.amountTtc, "Montant").toFixed(2) : null,
    },
    { bytes: new Uint8Array(d.data), name: d.fileName },
    now,
    dbx,
  );
  await dbx.transaction(async (tx) => {
    await tx
      .update(Dc)
      .set({ status: "classee", maintenanceInvoiceId: row.id, decidedBy: ctx.userId, decidedAt: now })
      .where(eq(Dc.id, d.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "mail.document_attach_issue",
      entityType: "mail_document",
      entityId: d.id,
      after: { issueId, maintenanceInvoiceId: row.id },
    });
  });
  return row;
}

/** Pannes qui attendent une facture (choix proposé à côté d'une facture reçue). */
export async function issuesAwaitingInvoice(ctx: AccessContext, dbx: DB = defaultDb) {
  if (!ctx.establishmentIds || ctx.establishmentIds.length) {
    const P = schema.maintenanceIssues;
    const rows = await dbx
      .select({ id: P.id, title: P.title, establishmentId: P.establishmentId, equipment: schema.equipment.name })
      .from(P)
      .innerJoin(schema.equipment, eq(schema.equipment.id, P.equipmentId))
      .where(
        and(
          eq(P.organizationId, ctx.organizationId),
          ctx.establishmentIds ? inArray(P.establishmentId, [...ctx.establishmentIds]) : undefined,
          sql`NOT EXISTS (SELECT 1 FROM maintenance_invoices mi WHERE mi.issue_id = ${P.id} AND mi.cancelled_at IS NULL)`,
          or(
            sql`${P.status} <> 'resolu'`,
            sql`EXISTS (SELECT 1 FROM maintenance_quotes q WHERE q.issue_id = ${P.id} AND q.status = 'valide')`,
          ),
        ),
      )
      .orderBy(desc(P.createdAt))
      .limit(100);
    return rows;
  }
  return [];
}

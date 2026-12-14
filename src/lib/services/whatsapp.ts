/**
 * Marketing › WhatsApp (v0.444, demande du porteur du 14/12/2026 : annoncer une soirée jazz, faire réserver le menu de la
 * Saint-Valentin…).
 * - Gratuit : numéro du restaurant pour le bouton « Écrire sur WhatsApp » et annonce prête à partager (lien wa.me).
 * - Payant chez Meta, en option : envoi automatique d'un modèle validé par Meta aux seuls clients d'accord WhatsApp, par le compte
 *   WhatsApp Business Platform du restaurant (jeton chiffré), avec un plafond mensuel (500 par défaut, choix du porteur).
 * Droits : lecture `marketing.view`, réglages et envois `marketing.manage` ; établissement vérifié ; organisation de démonstration
 * refusée pour tout appel à Meta ; chaque réglage et chaque envoi audités.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import { FIRST_NAME, capLeft, paramsFor, templatePayload, usableTemplate, waNumber, type WaTemplate } from "@/lib/whatsapp/rules";
import { WhatsappError, isMetaId, listTemplates, sendTemplate, type WaFetcher } from "@/lib/whatsapp/cloud";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

export { WhatsappError };
const WS = schema.whatsappSettings, SENDS = schema.whatsappSends;
/** Messages envoyés au plus par passage de la file (le reste part au passage suivant). */
export const WA_BATCH = 80;

async function isDemo(organizationId: string, dbx: DB) {
  const [o] = await dbx.select({ isDemo: schema.organizations.isDemo }).from(schema.organizations).where(eq(schema.organizations.id, organizationId));
  return !!o?.isDemo;
}

async function settingsRow(organizationId: string, establishmentId: string, dbx: DB) {
  const [r] = await dbx.select().from(WS).where(and(eq(WS.establishmentId, establishmentId), eq(WS.organizationId, organizationId)));
  return r ?? null;
}

const monthStart = sql`(date_trunc('month', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris')`;

/** Messages comptés sur le plafond du mois (envoyés ou en attente). */
async function usedThisMonth(establishmentId: string, dbx: DB) {
  const [r] = await dbx.select({ n: sql<number>`count(*)::int` }).from(SENDS)
    .where(and(eq(SENDS.establishmentId, establishmentId), inArray(SENDS.status, ["envoye", "en_attente"]), gte(SENDS.createdAt, monthStart)));
  return r?.n ?? 0;
}

/** Clients d'accord WhatsApp, avec un téléphone, venus réserver dans cet établissement. */
async function audience(organizationId: string, establishmentId: string, dbx: DB) {
  const c = schema.customers, r = schema.reservations;
  const rows = await dbx.select({ id: c.id, phone: c.phone, firstName: c.firstName }).from(c)
    .where(and(eq(c.organizationId, organizationId), eq(c.consentWhatsapp, true), isNull(c.anonymizedAt), sql`coalesce(${c.phone}, '') <> ''`,
      sql`exists (select 1 from ${r} where ${r.customerId} = ${c.id} and ${r.establishmentId} = ${establishmentId})`));
  const seen = new Set<string>();
  return rows.map((x) => ({ ...x, to: waNumber(x.phone) })).filter((x): x is typeof x & { to: string } => !!x.to && !seen.has(x.to) && !!seen.add(x.to));
}

export async function getWhatsapp(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const s = await settingsRow(ctx.organizationId, establishmentId, dbx);
  const [used, people] = await Promise.all([usedThisMonth(establishmentId, dbx), audience(ctx.organizationId, establishmentId, dbx)]);
  const batches = await dbx.select({
    batchId: SENDS.batchId, template: SENDS.template, at: sql<Date>`min(${SENDS.createdAt})`,
    sent: sql<number>`count(*) filter (where ${SENDS.status} = 'envoye')::int`, pending: sql<number>`count(*) filter (where ${SENDS.status} = 'en_attente')::int`,
    failed: sql<number>`count(*) filter (where ${SENDS.status} = 'echec')::int`, lastError: sql<string | null>`max(${SENDS.error})`,
  }).from(SENDS).where(and(eq(SENDS.establishmentId, establishmentId), eq(SENDS.organizationId, ctx.organizationId)))
    .groupBy(SENDS.batchId, SENDS.template).orderBy(desc(sql`min(${SENDS.createdAt})`)).limit(10);
  return {
    contactPhone: s?.contactPhone ?? null,
    connected: !!(s?.tokenEnc && s.wabaId && s.phoneNumberId),
    wabaId: s?.wabaId ?? null, phoneNumberId: s?.phoneNumberId ?? null, connectedAt: s?.connectedAt ?? null,
    cap: s?.monthlyCap ?? 500, used, left: capLeft(s?.monthlyCap ?? 500, used), audience: people.length,
    batches: batches.map((b) => ({ ...b, at: new Date(b.at) })),
    encryption: encryptionAvailable(),
  };
}

async function upsert(ctx: AccessContext, establishmentId: string, values: Partial<typeof WS.$inferInsert>, dbx: DB) {
  const v = { ...values, updatedBy: ctx.userId, updatedAt: new Date() };
  await dbx.insert(WS).values({ establishmentId, organizationId: ctx.organizationId, ...v })
    .onConflictDoUpdate({ target: WS.establishmentId, set: v, where: eq(WS.organizationId, ctx.organizationId) });
}

/** Numéro du bouton « Écrire sur WhatsApp » (vide = bouton retiré). */
export async function saveContactPhone(ctx: AccessContext, establishmentId: string, raw: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const phone = raw.trim() ? waNumber(raw) : null;
  if (raw.trim() && !phone) throw new WhatsappError("Numéro invalide : écrivez-le comme sur votre téléphone (06…) ou au format +33….");
  await upsert(ctx, establishmentId, { contactPhone: phone }, dbx);
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "whatsapp.contact", entityType: "establishment", entityId: establishmentId, after: { phone: phone ? `…${phone.slice(-4)}` : null } });
  return phone;
}

export async function saveMonthlyCap(ctx: AccessContext, establishmentId: string, cap: number, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!Number.isInteger(cap) || cap < 1 || cap > 10000) throw new WhatsappError("Plafond : de 1 à 10 000 messages par mois.");
  await upsert(ctx, establishmentId, { monthlyCap: cap }, dbx);
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "whatsapp.cap", entityType: "establishment", entityId: establishmentId, after: { cap } });
}

/** Relie le compte WhatsApp Business du restaurant : le jeton est vérifié (lecture des modèles) avant d'être gardé chiffré. */
export async function connectCloud(ctx: AccessContext, establishmentId: string, input: { wabaId: string; phoneNumberId: string; token: string }, dbx: DB = defaultDb, f?: WaFetcher) {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (await isDemo(ctx.organizationId, dbx)) throw new WhatsappError("Organisation de démonstration : aucune connexion à Meta.");
  if (!encryptionAvailable()) throw new WhatsappError("Chiffrement des secrets non configuré sur le serveur : connexion impossible.");
  const wabaId = input.wabaId.trim(), phoneNumberId = input.phoneNumberId.trim(), token = input.token.trim();
  if (!isMetaId(wabaId) || !isMetaId(phoneNumberId)) throw new WhatsappError("Identifiants Meta : chiffres seulement (copiés depuis WhatsApp Manager › API).");
  if (token.length < 20 || token.length > 2000 || /\s/.test(token)) throw new WhatsappError("Jeton d'accès invalide.");
  const templates = await listTemplates(token, wabaId, f);
  await upsert(ctx, establishmentId, { wabaId, phoneNumberId, tokenEnc: seal(token), connectedAt: new Date() }, dbx);
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "whatsapp.connect", entityType: "establishment", entityId: establishmentId, after: { wabaId, phoneNumberId, templates: templates.length } });
  return { templates: templates.filter(usableTemplate).length };
}

export async function disconnectCloud(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  await upsert(ctx, establishmentId, { wabaId: null, phoneNumberId: null, tokenEnc: null, connectedAt: null }, dbx);
  // Les messages pas encore partis ne partiront pas.
  await dbx.update(SENDS).set({ status: "annule", error: "Compte WhatsApp déconnecté" }).where(and(eq(SENDS.establishmentId, establishmentId), eq(SENDS.organizationId, ctx.organizationId), eq(SENDS.status, "en_attente")));
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "whatsapp.disconnect", entityType: "establishment", entityId: establishmentId });
}

async function cloud(organizationId: string, establishmentId: string, dbx: DB) {
  const s = await settingsRow(organizationId, establishmentId, dbx);
  if (!s?.tokenEnc || !s.wabaId || !s.phoneNumberId) throw new WhatsappError("Reliez d'abord votre compte WhatsApp Business (plus bas).");
  return { s, token: open(s.tokenEnc), wabaId: s.wabaId, phoneNumberId: s.phoneNumberId };
}

/** Modèles validés utilisables pour une annonce (promotion ou information). */
export async function usableTemplates(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb, f?: WaFetcher): Promise<WaTemplate[]> {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (await isDemo(ctx.organizationId, dbx)) return [];
  const c = await cloud(ctx.organizationId, establishmentId, dbx);
  return (await listTemplates(c.token, c.wabaId, f)).filter(usableTemplate);
}

/**
 * Met en file l'envoi d'un modèle à tous les clients d'accord, dans la limite du plafond du mois (les suivants ne partent pas).
 * `values` : une valeur par variable du modèle, dans l'ordre ; FIRST_NAME = prénom de chaque client.
 */
export async function queueAnnouncement(ctx: AccessContext, establishmentId: string, input: { template: string; language: string; values: string[] }, dbx: DB = defaultDb, f?: WaFetcher) {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (await isDemo(ctx.organizationId, dbx)) throw new WhatsappError("Organisation de démonstration : rien n'est envoyé.");
  const c = await cloud(ctx.organizationId, establishmentId, dbx);
  const t = (await listTemplates(c.token, c.wabaId, f)).find((x) => x.name === input.template && x.language === input.language);
  if (!t || !usableTemplate(t)) throw new WhatsappError("Modèle introuvable ou pas encore validé par Meta.");
  if (input.values.length !== t.variables.length || input.values.some((v) => !v.trim())) throw new WhatsappError("Remplissez chaque partie variable du message.");
  const people = await audience(ctx.organizationId, establishmentId, dbx);
  if (!people.length) throw new WhatsappError("Aucun client n'a encore accepté de recevoir vos nouvelles par WhatsApp.");
  const left = capLeft(c.s.monthlyCap, await usedThisMonth(establishmentId, dbx));
  if (!left) throw new WhatsappError(`Plafond du mois atteint (${c.s.monthlyCap} messages) : envoi refusé.`);
  const batchId = randomUUID();
  const chosen = people.slice(0, left);
  await dbx.insert(SENDS).values(chosen.map((p) => ({ organizationId: ctx.organizationId, establishmentId, batchId, customerId: p.id, phone: p.to, template: t.name, language: t.language,
    params: { format: t.format, variables: t.variables, values: paramsFor(input.values, p.firstName) }, createdBy: ctx.userId })));
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "whatsapp.announce", entityType: "establishment", entityId: establishmentId,
    after: { batchId, template: t.name, queued: chosen.length, skipped: people.length - chosen.length, firstName: input.values.includes(FIRST_NAME) } });
  return { batchId, queued: chosen.length, skipped: people.length - chosen.length };
}

/** Envoie les messages en attente (tâche système : toutes les organisations, ou une seule après un clic). */
export async function deliverWhatsappPending(opts: { organizationId?: string; limit?: number } = {}, dbx: DB = defaultDb, f?: WaFetcher, now = new Date()) {
  const rows = await dbx.select().from(SENDS)
    .where(and(eq(SENDS.status, "en_attente"), opts.organizationId ? eq(SENDS.organizationId, opts.organizationId) : undefined, sql`${SENDS.createdAt} > now() - interval '7 days'`))
    .orderBy(SENDS.createdAt).limit(opts.limit ?? WA_BATCH);
  let sent = 0, failed = 0;
  const creds = new Map<string, { token: string; phoneNumberId: string } | null>();
  /** Comptes mis en pause pour ce passage (erreur passagère ou jeton refusé) : leurs messages restent en file. */
  const paused = new Set<string>();
  for (const r of rows) {
    if (paused.has(r.establishmentId)) continue;
    if (!creds.has(r.establishmentId)) {
      const s = await settingsRow(r.organizationId, r.establishmentId, dbx);
      creds.set(r.establishmentId, s?.tokenEnc && s.phoneNumberId && !(await isDemo(r.organizationId, dbx)) ? { token: open(s.tokenEnc), phoneNumberId: s.phoneNumberId } : null);
    }
    const c = creds.get(r.establishmentId);
    if (!c) { await dbx.update(SENDS).set({ status: "annule", error: "Compte WhatsApp non relié" }).where(eq(SENDS.id, r.id)); continue; }
    const p = (r.params ?? {}) as { format?: "positional" | "named"; variables?: string[]; values?: string[] };
    try {
      const id = await sendTemplate(c.token, c.phoneNumberId, templatePayload({ to: r.phone, template: r.template, language: r.language, format: p.format ?? "positional", variables: p.variables ?? [], params: p.values ?? [] }), f);
      await dbx.update(SENDS).set({ status: "envoye", messageId: id, sentAt: now, error: null }).where(eq(SENDS.id, r.id));
      sent++;
    } catch (e) {
      const err = e instanceof WhatsappError ? e : new WhatsappError("Erreur technique pendant l'envoi.");
      // Erreur passagère : le message reste en file pour le passage suivant ; on arrête ce compte pour ce passage.
      // Jeton refusé : même chose, jusqu'à ce que le restaurant colle un nouveau jeton (ou déconnecte, ce qui annule la file).
      if (err.retryable || err.status === 401) { paused.add(r.establishmentId); await dbx.update(SENDS).set({ error: err.message.slice(0, 300) }).where(eq(SENDS.id, r.id)); continue; }
      await dbx.update(SENDS).set({ status: "echec", error: err.message.slice(0, 300) }).where(eq(SENDS.id, r.id));
      failed++;
    }
  }
  return { sent, failed };
}

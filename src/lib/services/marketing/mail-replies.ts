/**
 * Réponses automatiques aux e-mails (v0.169, MAIL-REPLY-001 à 003, src/lib/mail/replies.ts) : modèles par catégorie,
 * brouillons préparés après chaque lecture de la boîte, envoi seulement sur clic d'une personne.
 * Droits : lecture « mail.view », modèles et envoi « mail.manage » ; un brouillon n'est visible que si la boîte l'est
 * (même règle que la réception). Écritures auditées ; jamais d'envoi depuis une organisation de démonstration.
 */
import { and, asc, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { MAIL_CATEGORIES } from "@/lib/mail/classify";
import { REPLY_MAX_AGE_DAYS, REPLY_PRESETS, renderReply, replyBlocker, templateMatches } from "@/lib/mail/replies";
import { activeMailConfig, deliverOutbox, enqueueMailId } from "@/lib/services/core/mail";
import { canSee, mailManagers } from "@/lib/services/core/mailbox";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";

export class MailReplyError extends DomainError {}
const T = schema.mailReplyTemplates,
  R = schema.mailReplyDrafts,
  M = schema.mailMessages,
  A = schema.mailAccounts;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export const templateSchema = z.object({
  name: z.string().trim().min(2, "Nom du modèle obligatoire").max(80),
  category: z.enum(MAIL_CATEGORIES.map((c) => c.code) as [string, ...string[]], { message: "Catégorie invalide" }),
  keyword: z
    .string()
    .trim()
    .max(60)
    .optional()
    .nullable()
    .transform((v) => v || null),
  subject: z.string().trim().min(1, "Objet obligatoire").max(200),
  body: z.string().trim().min(10, "Texte de la réponse trop court").max(5000),
  active: z
    .union([z.boolean(), z.string()])
    .optional()
    .nullable()
    .transform((v) => (v === undefined || v === null ? true : typeof v === "boolean" ? v : v === "on" || v === "true")),
});

/* ──────────── Modèles ──────────── */

export async function listReplyTemplates(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "mail.view");
  return dbx.select().from(T).where(eq(T.organizationId, ctx.organizationId)).orderBy(asc(T.createdAt));
}

export async function createReplyTemplate(
  ctx: AccessContext,
  input: z.input<typeof templateSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "mail.manage");
  const v = templateSchema.parse(input);
  return dbx.transaction(async (tx) => {
    const [t] = await tx
      .insert(T)
      .values({ organizationId: ctx.organizationId, ...v, createdBy: ctx.userId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "mail.reply_template_create",
      entityType: "mail_reply_template",
      entityId: t!.id,
      after: t,
    });
    return t!;
  });
}

export async function createReplyTemplateFromPreset(ctx: AccessContext, code: string, dbx: DB = defaultDb) {
  const p = REPLY_PRESETS.find((x) => x.code === code);
  if (!p) throw new MailReplyError("Modèle proposé introuvable.", { code: "introuvable" });
  return createReplyTemplate(
    ctx,
    { name: p.name, category: p.category, keyword: p.keyword, subject: p.subject, body: p.body, active: true },
    dbx,
  );
}

async function loadTemplate(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new MailReplyError("Modèle introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select()
    .from(T)
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!t) throw new MailReplyError("Modèle introuvable.", { code: "introuvable" });
  return t;
}

export async function updateReplyTemplate(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof templateSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "mail.manage");
  const before = await loadTemplate(ctx, id, dbx);
  const v = templateSchema.parse(input);
  return dbx.transaction(async (tx) => {
    const [t] = await tx
      .update(T)
      .set({ ...v, updatedAt: new Date() })
      .where(eq(T.id, id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "mail.reply_template_update",
      entityType: "mail_reply_template",
      entityId: id,
      before,
      after: t,
    });
    return t!;
  });
}

export async function deleteReplyTemplate(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "mail.manage");
  const before = await loadTemplate(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(T).where(eq(T.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "mail.reply_template_delete",
      entityType: "mail_reply_template",
      entityId: id,
      before,
    });
  });
}

/* ──────────── Brouillons ──────────── */

/**
 * MAIL-REPLY-001 et 002 : prépare les brouillons des e-mails récents d'une organisation (après chaque lecture de boîte).
 * Ne fait rien sans modèle actif. Prévient une fois par passe les personnes qui gèrent la boîte.
 */
export async function prepareReplyDrafts(
  organizationId: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
): Promise<number> {
  const templates = await dbx
    .select()
    .from(T)
    .where(and(eq(T.organizationId, organizationId), eq(T.active, true)))
    .orderBy(asc(T.createdAt));
  if (!templates.length) return 0;
  const since = new Date(now.getTime() - REPLY_MAX_AGE_DAYS * 86_400_000);
  const rows = await dbx
    .select({ m: M, mailbox: A.email, accountEst: A.establishmentId, est: schema.establishments.name })
    .from(M)
    .innerJoin(A, eq(A.id, M.accountId))
    .leftJoin(schema.establishments, eq(schema.establishments.id, A.establishmentId))
    .leftJoin(R, eq(R.messageId, M.id))
    .where(and(eq(M.organizationId, organizationId), isNull(M.archivedAt), gte(M.receivedAt, since), isNull(R.id)))
    .orderBy(asc(M.receivedAt))
    .limit(200);
  if (!rows.length) return 0;
  const [org] = await dbx
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  const cfg = await activeMailConfig(organizationId, dbx);
  // Une seule réponse par conversation : les fils qui ont déjà un brouillon (envoyé, à valider ou écarté) sont ignorés.
  const threads = rows.map((r) => r.m.threadId).filter((x): x is string => !!x);
  const answered = new Set(
    threads.length
      ? (
          await dbx
            .select({ acc: M.accountId, th: M.threadId })
            .from(R)
            .innerJoin(M, eq(M.id, R.messageId))
            .where(and(eq(R.organizationId, organizationId), inArray(M.threadId, threads)))
        ).map((x) => `${x.acc}|${x.th}`)
      : [],
  );
  const byAccount = new Map<string, { est: string | null; n: number }>();
  let created = 0;
  for (const { m, mailbox, accountEst, est } of rows) {
    if (replyBlocker({ ...m, mailbox }, now)) continue;
    if (m.threadId && answered.has(`${m.accountId}|${m.threadId}`)) continue;
    const t = templates.find((x) => templateMatches(x, m));
    if (!t) continue;
    const vars = {
      establishment: est ?? org?.name ?? "notre établissement",
      signature: cfg?.senderName ?? est ?? org?.name ?? "",
    };
    const ins = await dbx
      .insert(R)
      .values({
        organizationId,
        accountId: m.accountId,
        messageId: m.id,
        templateId: t.id,
        toEmail: m.fromEmail!.trim().toLowerCase(),
        subject: renderReply(t.subject, m, vars).slice(0, 200),
        body: renderReply(t.body, m, vars),
      })
      .onConflictDoNothing()
      .returning({ id: R.id });
    if (!ins.length) continue;
    if (m.threadId) answered.add(`${m.accountId}|${m.threadId}`);
    created++;
    const b = byAccount.get(m.accountId) ?? { est: accountEst, n: 0 };
    b.n++;
    byAccount.set(m.accountId, b);
  }
  for (const [, b] of byAccount) {
    const to = await mailManagers(dbx, organizationId, b.est);
    if (to.length)
      await dispatchNotification(dbx, organizationId, to, {
        category: "courrier",
        kind: "reponse_a_valider",
        title: `${b.n} réponse(s) prête(s) à relire`,
        body: "Brouillons préparés d'après vos modèles : rien ne part sans votre clic « Envoyer ».",
        href: "/boite-mail/reponses",
      });
  }
  return created;
}

async function visibleAccountIds(ctx: AccessContext, dbx: DB) {
  return (await dbx.select().from(A).where(eq(A.organizationId, ctx.organizationId)))
    .filter((a) => canSee(ctx, a))
    .map((a) => a.id);
}

export async function listReplyDrafts(
  ctx: AccessContext,
  status: "a_valider" | "envoye" | "ecarte" = "a_valider",
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "mail.view");
  const ids = await visibleAccountIds(ctx, dbx);
  if (!ids.length) return [];
  return dbx
    .select({
      d: R,
      fromName: M.fromName,
      fromEmail: M.fromEmail,
      originalSubject: M.subject,
      snippet: M.snippet,
      receivedAt: M.receivedAt,
      category: M.category,
      template: T.name,
      mailbox: A.email,
    })
    .from(R)
    .innerJoin(M, eq(M.id, R.messageId))
    .innerJoin(A, eq(A.id, R.accountId))
    .leftJoin(T, eq(T.id, R.templateId))
    .where(and(eq(R.organizationId, ctx.organizationId), inArray(R.accountId, ids), eq(R.status, status)))
    .orderBy(desc(M.receivedAt))
    .limit(100);
}

async function loadDraft(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new MailReplyError("Brouillon introuvable.", { code: "introuvable" });
  const [row] = await dbx
    .select({ d: R, a: A })
    .from(R)
    .innerJoin(A, eq(A.id, R.accountId))
    .where(and(eq(R.id, id), eq(R.organizationId, ctx.organizationId)));
  if (!row || !canSee(ctx, row.a)) throw new MailReplyError("Brouillon introuvable.", { code: "introuvable" });
  if (row.d.status !== "a_valider") throw new MailReplyError("Ce brouillon a déjà été envoyé ou écarté.");
  return row.d;
}

export const sendSchema = z.object({
  subject: z.string().trim().min(1, "Objet obligatoire").max(200),
  body: z.string().trim().min(2, "Texte vide").max(10_000),
});

/** MAIL-REPLY-003 : envoi d'un brouillon relu (et éventuellement corrigé) par une personne. */
export async function sendReplyDraft(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof sendSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "mail.manage");
  const d = await loadDraft(ctx, id, dbx);
  const v = sendSchema.parse(input);
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  if (org?.isDemo) throw new MailReplyError("Démonstration : aucun e-mail n'est envoyé.");
  const cfg = await activeMailConfig(ctx.organizationId, dbx);
  if (!cfg) throw new MailReplyError("Boîte d'envoi non configurée (Équipe › E-mails) : rien n'a été envoyé.");
  await dbx.transaction(async (tx) => {
    const outboxId = await enqueueMailId(
      tx,
      ctx.organizationId,
      { kind: "reponse_mail", to: d.toEmail, subject: v.subject, text: v.body },
      cfg,
    );
    if (!outboxId) throw new MailReplyError("Adresse du destinataire invalide : rien n'a été envoyé.");
    const done = await tx
      .update(R)
      .set({
        status: "envoye",
        subject: v.subject,
        body: v.body,
        decidedBy: ctx.userId,
        decidedAt: new Date(),
        outboxId,
      })
      .where(and(eq(R.id, id), eq(R.status, "a_valider")))
      .returning({ id: R.id });
    if (!done.length) throw new MailReplyError("Ce brouillon a déjà été envoyé ou écarté.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "mail.reply_sent",
      entityType: "mail_reply_draft",
      entityId: id,
      after: { to: d.toEmail, subject: v.subject, edited: v.body !== d.body || v.subject !== d.subject },
    });
  });
  await deliverOutbox(ctx.organizationId, dbx);
}

export async function discardReplyDraft(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "mail.manage");
  await loadDraft(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(R)
      .set({ status: "ecarte", decidedBy: ctx.userId, decidedAt: new Date() })
      .where(and(eq(R.id, id), eq(R.status, "a_valider")))
      .returning({ id: R.id });
    if (!done.length) throw new MailReplyError("Ce brouillon a déjà été envoyé ou écarté.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "mail.reply_discarded",
      entityType: "mail_reply_draft",
      entityId: id,
    });
  });
}

/**
 * Messagerie d'équipe (lot 4, étape 5) : conversations à deux ou en groupe entre membres d'une même organisation.
 * Seuls les participants lisent une conversation. L'audit trace l'envoi (jamais le contenu du message).
 */
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "./audit";
import { activeMailConfig, enqueueMail } from "./mail";
import { unreadMessagesMail } from "@/lib/mail/messages";

export class MessagingError extends Error {}
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
export const MAX_MESSAGE = 2000;

/** Membres de l'organisation à qui l'on peut écrire (hors soi-même), avec leur équipe si une fiche salarié est reliée. */
export async function contacts(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "messages.use");
  const rows = await dbx.select({ id: schema.users.id, name: schema.users.displayName, disabledAt: schema.users.disabledAt, role: schema.memberships.role })
    .from(schema.memberships).innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.memberships.organizationId, ctx.organizationId), ne(schema.users.id, ctx.userId)));
  const ids = rows.map((r) => r.id);
  const emps = ids.length ? await dbx.select({ userId: schema.employees.userId, team: schema.employees.team }).from(schema.employees)
    .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.userId, ids))) : [];
  return rows.filter((r) => !r.disabledAt).map((r) => ({ id: r.id, name: r.name, role: r.role, team: emps.find((e) => e.userId === r.id)?.team ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

async function requireMember(ctx: AccessContext, conversationId: string, dbx: DB) {
  if (!isUuid(conversationId)) throw new MessagingError("Conversation introuvable.");
  const [c] = await dbx.select({ c: schema.conversations }).from(schema.conversations)
    .innerJoin(schema.conversationMembers, and(eq(schema.conversationMembers.conversationId, schema.conversations.id), eq(schema.conversationMembers.userId, ctx.userId)))
    .where(and(eq(schema.conversations.id, conversationId), eq(schema.conversations.organizationId, ctx.organizationId)));
  if (!c) throw new MessagingError("Conversation introuvable.");
  return c.c;
}

/**
 * Démarre une conversation. À deux sans titre : rouvre la conversation existante s'il y en a une.
 * Tous les participants doivent être membres de l'organisation.
 */
export async function startConversation(ctx: AccessContext, input: { userIds: string[]; title?: string | null }, dbx: DB = defaultDb) {
  assertPermission(ctx, "messages.use");
  const others = [...new Set(input.userIds.filter((id) => isUuid(id) && id !== ctx.userId))];
  if (!others.length) throw new MessagingError("Choisissez au moins une personne.");
  if (others.length > 50) throw new MessagingError("50 participants au maximum.");
  const members = await dbx.select({ userId: schema.memberships.userId }).from(schema.memberships)
    .where(and(eq(schema.memberships.organizationId, ctx.organizationId), inArray(schema.memberships.userId, others)));
  if (members.length !== others.length) throw new MessagingError("Une des personnes choisies n'est pas membre de l'équipe.");
  const title = input.title?.trim().slice(0, 80) || null;
  const isGroup = others.length > 1 || !!title;
  if (!isGroup) {
    const [existing] = await dbx.select({ id: schema.conversations.id }).from(schema.conversations)
      .innerJoin(schema.conversationMembers, eq(schema.conversationMembers.conversationId, schema.conversations.id))
      .where(and(eq(schema.conversations.organizationId, ctx.organizationId), eq(schema.conversations.isGroup, false),
        inArray(schema.conversationMembers.userId, [ctx.userId, others[0]!])))
      .groupBy(schema.conversations.id).having(sql`count(*) = 2`).limit(1);
    if (existing) return existing.id;
  }
  return dbx.transaction(async (tx) => {
    const [c] = await tx.insert(schema.conversations).values({ organizationId: ctx.organizationId, title, isGroup, createdBy: ctx.userId }).returning({ id: schema.conversations.id });
    await tx.insert(schema.conversationMembers).values([ctx.userId, ...others].map((userId) => ({ conversationId: c!.id, userId, lastReadAt: userId === ctx.userId ? new Date() : null })));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "conversation.create", entityType: "conversation", entityId: c!.id, after: { members: others.length + 1, isGroup } });
    return c!.id;
  });
}

export async function sendMessage(ctx: AccessContext, conversationId: string, body: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "messages.use");
  const text = body.replace(/\r\n/g, "\n").trim();
  if (!text) throw new MessagingError("Message vide.");
  if (text.length > MAX_MESSAGE) throw new MessagingError(`${MAX_MESSAGE} caractères au maximum.`);
  const c = await requireMember(ctx, conversationId, dbx);
  return dbx.transaction(async (tx) => {
    const now = new Date();
    const [m] = await tx.insert(schema.messages).values({ organizationId: ctx.organizationId, conversationId: c.id, userId: ctx.userId, body: text, createdAt: now }).returning({ id: schema.messages.id });
    await tx.update(schema.conversations).set({ lastMessageAt: now }).where(eq(schema.conversations.id, c.id));
    await tx.update(schema.conversationMembers).set({ lastReadAt: now }).where(and(eq(schema.conversationMembers.conversationId, c.id), eq(schema.conversationMembers.userId, ctx.userId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "message.send", entityType: "conversation", entityId: c.id, after: { messageId: m!.id } });
    return m!.id;
  });
}

/** Conversations de l'utilisateur, la plus récente en premier, avec le dernier message et le nombre de non-lus. */
export async function listConversations(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "messages.use");
  const mine = await dbx.select({ c: schema.conversations, lastReadAt: schema.conversationMembers.lastReadAt }).from(schema.conversationMembers)
    .innerJoin(schema.conversations, eq(schema.conversations.id, schema.conversationMembers.conversationId))
    .where(and(eq(schema.conversationMembers.userId, ctx.userId), eq(schema.conversations.organizationId, ctx.organizationId)))
    .orderBy(desc(sql`coalesce(${schema.conversations.lastMessageAt}, ${schema.conversations.createdAt})`));
  if (!mine.length) return [];
  const ids = mine.map((m) => m.c.id);
  const [people, lasts, unread] = await Promise.all([
    dbx.select({ conversationId: schema.conversationMembers.conversationId, userId: schema.users.id, name: schema.users.displayName }).from(schema.conversationMembers)
      .innerJoin(schema.users, eq(schema.users.id, schema.conversationMembers.userId)).where(inArray(schema.conversationMembers.conversationId, ids)),
    dbx.selectDistinctOn([schema.messages.conversationId], { conversationId: schema.messages.conversationId, body: schema.messages.body, userId: schema.messages.userId, createdAt: schema.messages.createdAt })
      .from(schema.messages).where(inArray(schema.messages.conversationId, ids)).orderBy(schema.messages.conversationId, desc(schema.messages.createdAt)),
    dbx.select({ conversationId: schema.messages.conversationId, n: sql<number>`count(*)::int` }).from(schema.messages)
      .innerJoin(schema.conversationMembers, and(eq(schema.conversationMembers.conversationId, schema.messages.conversationId), eq(schema.conversationMembers.userId, ctx.userId)))
      .where(and(inArray(schema.messages.conversationId, ids), ne(schema.messages.userId, ctx.userId),
        sql`${schema.messages.createdAt} > coalesce(${schema.conversationMembers.lastReadAt}, 'epoch'::timestamptz)`))
      .groupBy(schema.messages.conversationId),
  ]);
  return mine.map(({ c }) => {
    const members = people.filter((p) => p.conversationId === c.id);
    const others = members.filter((p) => p.userId !== ctx.userId);
    const last = lasts.find((l) => l.conversationId === c.id) ?? null;
    return {
      id: c.id, isGroup: c.isGroup, title: c.title ?? (others.map((o) => o.name).join(", ") || "Vous seul"), memberCount: members.length,
      last: last ? { body: last.body, mine: last.userId === ctx.userId, author: members.find((m) => m.userId === last.userId)?.name ?? "", at: last.createdAt } : null,
      unread: unread.find((u) => u.conversationId === c.id)?.n ?? 0,
    };
  });
}

/** Ouvre une conversation : 200 derniers messages, participants ; marque comme lu. */
export async function getConversation(ctx: AccessContext, conversationId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "messages.use");
  const c = await requireMember(ctx, conversationId, dbx);
  const [members, rows] = await Promise.all([
    dbx.select({ userId: schema.users.id, name: schema.users.displayName }).from(schema.conversationMembers)
      .innerJoin(schema.users, eq(schema.users.id, schema.conversationMembers.userId)).where(eq(schema.conversationMembers.conversationId, c.id)).orderBy(asc(schema.users.displayName)),
    dbx.select({ id: schema.messages.id, userId: schema.messages.userId, body: schema.messages.body, createdAt: schema.messages.createdAt }).from(schema.messages)
      .where(eq(schema.messages.conversationId, c.id)).orderBy(desc(schema.messages.createdAt)).limit(200),
  ]);
  await dbx.update(schema.conversationMembers).set({ lastReadAt: new Date() }).where(and(eq(schema.conversationMembers.conversationId, c.id), eq(schema.conversationMembers.userId, ctx.userId)));
  const others = members.filter((m) => m.userId !== ctx.userId);
  return {
    id: c.id, isGroup: c.isGroup, title: c.title ?? (others.map((o) => o.name).join(", ") || "Vous seul"), members,
    messages: rows.reverse().map((m) => ({ ...m, mine: m.userId === ctx.userId, author: members.find((x) => x.userId === m.userId)?.name ?? "Ancien membre" })),
  };
}

/** Nombre total de messages non lus (pastille du menu). */
export async function unreadTotal(ctx: AccessContext, dbx: DB = defaultDb) {
  try { assertPermission(ctx, "messages.use"); } catch { return 0; }
  const [r] = await dbx.select({ n: sql<number>`count(*)::int` }).from(schema.messages)
    .innerJoin(schema.conversationMembers, and(eq(schema.conversationMembers.conversationId, schema.messages.conversationId), eq(schema.conversationMembers.userId, ctx.userId)))
    .where(and(eq(schema.messages.organizationId, ctx.organizationId), ne(schema.messages.userId, ctx.userId),
      sql`${schema.messages.createdAt} > coalesce(${schema.conversationMembers.lastReadAt}, 'epoch'::timestamptz)`));
  return r?.n ?? 0;
}

/** Quitter un groupe (une conversation à deux reste, pour l'historique). */
export async function leaveConversation(ctx: AccessContext, conversationId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "messages.use");
  const c = await requireMember(ctx, conversationId, dbx);
  if (!c.isGroup) throw new MessagingError("On ne quitte qu'un groupe.");
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.conversationMembers).where(and(eq(schema.conversationMembers.conversationId, c.id), eq(schema.conversationMembers.userId, ctx.userId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "conversation.leave", entityType: "conversation", entityId: c.id });
  });
}


/* ──────────────── Rappel par e-mail des messages non lus ──────────────── */

/** Délai avant le rappel : le message a pu être lu entre-temps dans l'application. */
export const MESSAGE_REMINDER_DELAY_MINUTES = 30;

export async function getMessageEmails(ctx: AccessContext, dbx: DB = defaultDb) {
  const [u] = await dbx.select({ on: schema.users.messageEmails }).from(schema.users).where(eq(schema.users.id, ctx.userId));
  return u?.on ?? true;
}

export async function setMessageEmails(ctx: AccessContext, on: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "messages.use");
  await dbx.transaction(async (tx) => {
    await tx.update(schema.users).set({ messageEmails: on }).where(eq(schema.users.id, ctx.userId));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "message.email_pref", entityType: "user", entityId: ctx.userId, after: { messageEmails: on } });
  });
}

/**
 * Passage du planificateur (7 h – 22 h, heure de Paris) : un e-mail par personne et par organisation quand des messages
 * qu'elle n'a pas lus attendent depuis plus de 30 minutes. Un seul rappel par lot de nouveaux messages (`notified_at`),
 * jamais le contenu des messages, jamais pour une organisation de démonstration, sans boîte d'envoi rien ne part.
 */
export async function runMessageReminders(now: Date, parisHourNow: number, dbx: DB = defaultDb) {
  if (parisHourNow < 7 || parisHourNow >= 22) return { sent: 0 };
  const cm = schema.conversationMembers, m = schema.messages, c = schema.conversations, u = schema.users;
  const cutoff = new Date(now.getTime() - MESSAGE_REMINDER_DELAY_MINUTES * 60_000);
  const due = await dbx.select({ userId: cm.userId, organizationId: c.organizationId, conversationId: c.id, n: sql<number>`count(*)::int`, lastAt: sql<string>`max(${m.createdAt})::text`,
      senders: sql<string[]>`array_agg(distinct ${m.userId}::text)` })
    .from(cm).innerJoin(c, eq(c.id, cm.conversationId)).innerJoin(m, eq(m.conversationId, c.id)).innerJoin(u, eq(u.id, cm.userId))
    .innerJoin(schema.organizations, eq(schema.organizations.id, c.organizationId))
    .innerJoin(schema.memberships, and(eq(schema.memberships.userId, cm.userId), eq(schema.memberships.organizationId, c.organizationId)))
    .where(and(ne(m.userId, cm.userId), eq(u.messageEmails, true), sql`${u.disabledAt} is null`, eq(schema.organizations.isDemo, false),
      sql`${m.createdAt} > coalesce(${cm.lastReadAt}, 'epoch'::timestamptz)`, sql`${m.createdAt} > coalesce(${cm.notifiedAt}, 'epoch'::timestamptz)`,
      sql`${m.createdAt} <= ${cutoff}`))
    .groupBy(cm.userId, c.organizationId, c.id);
  if (!due.length) return { sent: 0 };
  const byOrg = new Map<string, Map<string, typeof due>>();
  for (const d of due) {
    const o = byOrg.get(d.organizationId) ?? new Map<string, typeof due>();
    o.set(d.userId, [...(o.get(d.userId) ?? []), d]);
    byOrg.set(d.organizationId, o);
  }
  let sent = 0;
  for (const [organizationId, people] of byOrg) {
    await dbx.transaction(async (tx) => {
      const cfg = await activeMailConfig(organizationId, tx);
      if (!cfg) return;
      const ids = [...people.keys()];
      const senderIds = [...new Set([...people.values()].flat().flatMap((d) => d.senders))];
      const users = await tx.select({ id: u.id, email: u.email, name: u.displayName }).from(u).where(inArray(u.id, [...new Set([...ids, ...senderIds])]));
      const name = (id: string) => users.find((x) => x.id === id)?.name ?? "Un collègue";
      for (const [userId, rows] of people) {
        const to = users.find((x) => x.id === userId);
        if (!to) continue;
        const ok = await enqueueMail(tx, organizationId, { kind: "messages_non_lus", to: to.email, ...unreadMessagesMail({
          firstName: to.name.split(" ")[0] ?? to.name, count: rows.reduce((a, r) => a + r.n, 0), conversations: rows.length,
          from: [...new Set(rows.flatMap((r) => r.senders))].map(name).slice(0, 4), link: `${cfg.appUrl}/messages`, sender: cfg.senderName }) }, cfg);
        // Repère = dernier message signalé (et non l'heure du passage) : un message arrivé pendant le passage sera signalé au suivant.
        for (const r of rows) await tx.update(cm).set({ notifiedAt: sql`${r.lastAt}::timestamptz` }).where(and(eq(cm.userId, userId), eq(cm.conversationId, r.conversationId)));
        if (ok) sent++;
      }
    });
  }
  return { sent };
}

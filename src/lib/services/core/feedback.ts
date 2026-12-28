/**
 * Idées et demandes (v0.800) : chaque membre d'un restaurant écrit à l'équipe ALTAIR (idée, demande de modification,
 * problème, question) depuis le logo IA.LTAIR en haut de l'écran, suit l'avancement et répond. L'équipe ALTAIR traite tout dans
 * Admin ALTAIR › Demandes (`platform/platform-feedback.ts`).
 *
 * Remplace la boîte à idées interne (v0.34, retirée le 05/12/2026) : plus de votes, de testeurs ni de tri par la direction.
 * Visibilité dans le restaurant : l'auteur, et la direction (`feedback.manage`) pour ses établissements. Jamais les collègues.
 * Écrire à ALTAIR n'est lié à aucun droit : tout membre peut le faire, même un accès limité à un seul module.
 */
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  not,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { CURRENT_RELEASE } from "@/lib/releases";
import { DAILY_LIMIT, KIND_CODES, cleanText, isSilentClose, kindDef, safePagePath } from "@/lib/feedback/rules";
import { moduleForPath } from "@/lib/feedback/module";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { alertesLisibles } from "@/lib/services/core/alerte-permise";
import { listUserOrganizations, loadAccessContext } from "@/lib/services/core/access";
import { dropWaiting } from "@/lib/services/core/notification-waiting";
import { type NotificationInput } from "@/lib/services/core/notification-commun";
import { altairAdmins } from "@/lib/services/platform/team-notice";
import { pushTag } from "@/lib/notify/priority";
import { DomainError } from "@/lib/errors";
import { assertNotAssistance, inAssistance } from "@/lib/services/core/assistance-guard";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export class FeedbackError extends DomainError {}

const MAX_SCREENSHOT = 5 * 1024 * 1024;
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const F = schema.feedbackItems,
  C = schema.feedbackComments;

/** Ce que la personne voit : ses demandes ; la direction, aussi celles de ses établissements (toutes si elle n'est pas limitée). */
function visibleTo(ctx: AccessContext): SQL {
  const mine = eq(F.authorId, ctx.userId);
  if (!hasPermission(ctx, "feedback.manage")) return mine;
  if (ctx.establishmentIds === null) return sql`true`;
  return ctx.establishmentIds.length ? or(mine, inArray(F.establishmentId, [...ctx.establishmentIds]))! : mine;
}

/** Tout sauf l'image (jusqu'à 5 Mo) : elle n'est lue que par la route qui l'affiche. */
const { screenshot: _image, ...ITEM } = getTableColumns(F);

/* ──────────────── Envoi ──────────────── */

export const submitSchema = z.object({
  kind: z.enum(KIND_CODES, { message: "Choisissez : idée, modification, problème ou question" }),
  title: z
    .string()
    .transform((v) => cleanText(v).replace(/\s+/g, " ").trim())
    .pipe(z.string().min(5, "Le titre doit faire au moins 5 caractères").max(140, "Titre : 140 caractères au plus")),
  body: z
    .string()
    .trim()
    .max(4000, "Détails : 4 000 caractères au plus")
    .optional()
    .nullable()
    .transform((v) => (v && cleanText(v).trim()) || null),
  /** Vide : la demande concerne tous les établissements du compte. */
  establishmentId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Établissement inconnu"),
  pagePath: z
    .string()
    .optional()
    .nullable()
    .transform((v) => safePagePath(v)),
});

/**
 * Au plus DAILY_LIMIT envois (demandes et messages) par personne et par 24 h : un compte ne peut pas noyer l'équipe ALTAIR.
 * Compté dans le journal, pas dans les demandes : envoyer puis retirer en boucle compte aussi (chaque envoi prévient ALTAIR).
 */
async function assertDailyLimit(tx: Tx, ctx: AccessContext, now = new Date()) {
  const A = schema.auditLog;
  const [r] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.entityType, "feedback"),
        inArray(A.action, ["feedback.submit", "feedback.comment"]),
        eq(A.userId, ctx.userId),
        gte(A.createdAt, new Date(now.getTime() - 864e5)),
      ),
    );
  if (Number(r?.n ?? 0) >= DAILY_LIMIT)
    throw new FeedbackError(
      `Vous avez déjà envoyé ${DAILY_LIMIT} messages en 24 heures. Réessayez demain, ou écrivez-nous depuis la page Assistance.`,
    );
}

/** Enregistre une demande avec son contexte (page, rôle, version), puis prévient l'équipe ALTAIR. */
export async function submitFeedback(
  ctx: AccessContext,
  input: z.input<typeof submitSchema>,
  screenshot: Uint8Array | null,
  meta: { userAgent?: string | null } = {},
  dbx: DB = defaultDb,
) {
  const d = submitSchema.parse(input);
  if (d.establishmentId) await requireEstablishment(ctx, d.establishmentId, dbx);
  let mime: string | null = null;
  if (screenshot && screenshot.length) {
    if (screenshot.length > MAX_SCREENSHOT) throw new FeedbackError("Capture trop lourde : 5 Mo au maximum.");
    mime = sniffMime(screenshot);
    if (!mime || !mime.startsWith("image/"))
      throw new FeedbackError("La capture doit être une image JPEG, PNG ou WebP.");
  }
  const moduleCode = moduleForPath(d.pagePath);
  const row = await dbx.transaction(async (tx) => {
    // Un envoi à la fois par société : numéros sans doublon et limite par jour exacte.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"feedback:" + ctx.organizationId}))`);
    await assertDailyLimit(tx, ctx);
    // Double envoi (double appui, réseau lent) : la même demande dans les deux minutes n'est pas créée deux fois.
    const [same] = await tx
      .select({ id: F.id, number: F.number })
      .from(F)
      .where(
        and(
          eq(F.organizationId, ctx.organizationId),
          eq(F.authorId, ctx.userId),
          eq(F.kind, d.kind),
          eq(F.title, d.title),
          sql`${F.body} IS NOT DISTINCT FROM ${d.body}`,
          sql`${F.establishmentId} IS NOT DISTINCT FROM ${d.establishmentId}::uuid`,
          gte(F.createdAt, new Date(Date.now() - 120_000)),
        ),
      )
      .limit(1);
    if (same) {
      // Renvoyée avec une image oubliée la première fois : l'image rejoint la demande déjà créée.
      if (mime)
        await tx
          .update(F)
          .set({ screenshot: Buffer.from(screenshot!), screenshotMime: mime })
          .where(and(eq(F.id, same.id), eq(F.organizationId, ctx.organizationId), isNull(F.screenshot)));
      return { ...same, created: false };
    }
    const [last] = await tx
      .select({ next: sql<number>`coalesce(max(${F.number}), 0)::int + 1` })
      .from(F)
      .where(eq(F.organizationId, ctx.organizationId));
    const [r] = await tx
      .insert(F)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        number: Number(last!.next),
        kind: d.kind,
        title: d.title,
        body: d.body,
        module: moduleCode,
        pagePath: d.pagePath,
        appVersion: CURRENT_RELEASE.version,
        authorRole: ctx.role,
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
        screenshot: mime ? Buffer.from(screenshot!) : null,
        screenshotMime: mime,
        authorId: ctx.userId,
      })
      .returning({ id: F.id, number: F.number });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "feedback.submit",
      entityType: "feedback",
      entityId: r!.id,
      // Le texte n'est pas recopié : une demande retirée est vraiment effacée.
      after: { kind: d.kind, establishmentId: d.establishmentId, module: moduleCode, screenshot: !!mime },
    });
    return { ...r!, created: true };
  });
  const mailOrganizations = row.created
    ? await notifyAltairTeam(ctx.organizationId, row.id, `${kindDef(d.kind).label} : ${d.title}`, d.body, dbx)
    : [];
  return { id: row.id, number: row.number, mailOrganizations };
}

/**
 * Prévient les administrateurs ALTAIR (cloche, e-mail, téléphone) dans la société qui exploite ALTAIR. Après l'enregistrement
 * et sans jamais le bloquer : la demande reste dans Admin ALTAIR › Demandes même si l'avertissement échoue. Rend les sociétés
 * dont la file d'e-mails est à envoyer.
 */
async function notifyAltairTeam(organizationId: string, id: string, title: string, body: string | null, dbx: DB) {
  try {
    // Sans isolation : l'équipe ALTAIR n'est pas membre du restaurant qui écrit (ADR-180).
    return await withoutTenant(async () => {
      const O = schema.organizations;
      const [from] = await dbx.select({ name: O.name }).from(O).where(eq(O.id, organizationId));
      const mail: string[] = [];
      for (const [org, users] of await altairAdmins(dbx)) {
        const r = await dispatchNotification(dbx, org, users, {
          category: "feedback_nouveau",
          kind: "feedback_nouveau",
          title: `${from?.name ?? "Un restaurant"} · ${title}`,
          body: body?.slice(0, 300) ?? null,
          href: `/plateforme/demandes/${id}`,
        });
        if (r.email) mail.push(org);
      }
      return mail;
    });
  } catch (e) {
    console.error("[demandes] équipe ALTAIR non prévenue", e);
    return [];
  }
}

/* ──────────────── Lecture ──────────────── */

export const MY_REQUESTS_PER_PAGE = 20;

/** Demandes visibles, les plus récentes d'abord, par pages. `answers` : nombre de réponses de l'équipe ALTAIR. */
export async function listFeedback(ctx: AccessContext, dbx: DB = defaultDb, wanted = 1) {
  const where = and(eq(F.organizationId, ctx.organizationId), visibleTo(ctx));
  const [c] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(F)
    .where(where);
  const pages = Math.max(1, Math.ceil(Number(c?.n ?? 0) / MY_REQUESTS_PER_PAGE));
  const page = Math.min(pages, Math.max(1, Math.trunc(wanted) || 1));
  const items = await dbx
    .select({
      id: F.id,
      number: F.number,
      kind: F.kind,
      title: F.title,
      status: F.status,
      createdAt: F.createdAt,
      mine: sql<boolean>`${F.authorId} = ${ctx.userId}`,
      authorName: schema.users.displayName,
      establishment: schema.establishments.name,
      answers: sql<number>`(select count(*)::int from ${C} c where c.feedback_id = ${F.id} and c.kind in ('reponse', 'statut') and (c.kind <> 'statut' or c.from_status is distinct from c.to_status))`,
    })
    .from(F)
    .leftJoin(schema.users, eq(schema.users.id, F.authorId))
    .leftJoin(schema.establishments, eq(schema.establishments.id, F.establishmentId))
    .where(where)
    .orderBy(desc(F.createdAt), F.id)
    .limit(MY_REQUESTS_PER_PAGE)
    .offset((page - 1) * MY_REQUESTS_PER_PAGE);
  return { items, page, pages };
}

async function loadItem(ctx: AccessContext, id: string, dbx: DB | Tx, lock = false) {
  if (!isUuid(id)) throw new FeedbackError("Demande introuvable.", { code: "introuvable" });
  const q = dbx
    .select({ ...ITEM, hasScreenshot: sql<boolean>`${F.screenshot} is not null` })
    .from(F)
    .where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId), visibleTo(ctx)));
  const [it] = lock ? await q.for("update") : await q;
  if (!it) throw new FeedbackError("Demande introuvable.", { code: "introuvable" });
  return it;
}

/** Une demande et ses échanges. Les réponses sont signées « ALTAIR » : leur auteur n'est pas membre du restaurant. */
export async function getFeedback(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  const { userAgent: _ua, ...item } = await loadItem(ctx, id, dbx);
  const U = schema.users;
  const [[author], [est], thread] = await Promise.all([
    dbx.select({ name: U.displayName }).from(U).where(eq(U.id, item.authorId)),
    item.establishmentId
      ? dbx
          .select({ name: schema.establishments.name })
          .from(schema.establishments)
          .where(eq(schema.establishments.id, item.establishmentId))
      : Promise.resolve([]),
    dbx
      .select({
        id: C.id,
        kind: C.kind,
        body: C.body,
        fromStatus: C.fromStatus,
        toStatus: C.toStatus,
        createdAt: C.createdAt,
        name: U.displayName,
      })
      .from(C)
      .leftJoin(U, eq(U.id, C.userId))
      .where(and(eq(C.feedbackId, id), eq(C.organizationId, ctx.organizationId)))
      .orderBy(asc(C.createdAt)),
  ]);
  return {
    item,
    mine: item.authorId === ctx.userId,
    authorName: author?.name ?? "Ancien membre",
    establishment: est?.name ?? null,
    thread: thread.filter((m) => !isSilentClose(m)),
    canWithdraw: item.authorId === ctx.userId && !item.firstResponseAt,
  };
}

export async function readScreenshot(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  await loadItem(ctx, id, dbx);
  const [it] = await dbx
    .select({ data: F.screenshot, mime: F.screenshotMime })
    .from(F)
    .where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId)));
  if (!it?.data || !it.mime) throw new FeedbackError("Pas de capture.");
  return { data: it.data, mime: it.mime };
}

/* ──────────────── Suite de l'échange ──────────────── */

export const commentSchema = z.object({
  body: z
    .string()
    .transform((v) => cleanText(v).trim())
    .pipe(z.string().min(2, "Message trop court").max(2000, "2 000 caractères au plus")),
});

/** Précision ou réponse du restaurant : la demande repasse dans « À traiter » chez ALTAIR, qui est prévenue. */
export async function addComment(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof commentSchema>,
  dbx: DB = defaultDb,
) {
  const d = commentSchema.parse(input);
  const it = await dbx.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"feedback:" + ctx.organizationId}))`);
    const item = await loadItem(ctx, id, tx, true);
    // Double envoi (réseau lent) : le même message dans les deux minutes n'est pas ajouté deux fois.
    const [same] = await tx
      .select({ id: C.id })
      .from(C)
      .where(
        and(
          eq(C.feedbackId, id),
          eq(C.organizationId, ctx.organizationId),
          eq(C.userId, ctx.userId),
          eq(C.body, d.body),
          gte(C.createdAt, new Date(Date.now() - 120_000)),
        ),
      )
      .limit(1);
    if (same) return null;
    await assertDailyLimit(tx, ctx);
    await tx.insert(C).values({
      organizationId: ctx.organizationId,
      feedbackId: id,
      userId: ctx.userId,
      kind: "commentaire",
      body: d.body,
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "feedback.comment",
      entityType: "feedback",
      entityId: id,
    });
    return item;
  });
  return {
    mailOrganizations: it
      ? await notifyAltairTeam(ctx.organizationId, id, `Message sur « ${it.title} »`, d.body, dbx)
      : [],
  };
}

/** L'auteur retire sa demande tant qu'ALTAIR n'a pas répondu ; ensuite l'échange est gardé. */
export async function withdrawFeedback(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  await dbx.transaction(async (tx) => {
    const it = await loadItem(ctx, id, tx, true);
    if (it.authorId !== ctx.userId) throw new FeedbackError("Seul l'auteur peut retirer cette demande.");
    if (it.firstResponseAt)
      throw new FeedbackError("ALTAIR a déjà répondu : l'échange est gardé. Écrivez que vous n'en avez plus besoin.");
    await tx.delete(F).where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "feedback.delete",
      entityType: "feedback",
      entityId: id,
      before: { number: it.number, kind: it.kind },
    });
  });
  // La cloche de l'équipe ALTAIR ne mène pas à une demande effacée.
  // Ni téléphone ni e-mail gardé pour le matin (C16-211) : arrêtés avant la cloche, qui dit encore lesquels.
  const href = `/plateforme/demandes/${id}`,
    N = schema.notifications,
    D = schema.notificationDeliveries;
  await withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const bells = tx.select({ id: N.id }).from(N).where(eq(N.href, href));
      await dropWaiting(
        tx,
        null,
        or(sql`${D.payload} ->> 'href' = ${href}`, inArray(D.notificationId, bells)),
        "Demande retirée avant l'envoi.",
      );
      await tx.delete(N).where(eq(N.href, href));
    }),
  ).catch((e) => console.error("[demandes] cloche ALTAIR non nettoyée", e));
}

/* ──────────────── Notifications ──────────────── */

/** Passe par le centre de notifications (préférences de chaque personne : cloche, e-mail, push, SMS). */
export async function notify(
  dbx: DB | Tx,
  organizationId: string,
  userIds: string[],
  n: Pick<NotificationInput, "title" | "body" | "href" | "email" | "establishmentId" | "sansDoublon" | "bellOnly"> & {
    kind: string;
  },
) {
  if (!userIds.length) return;
  await dispatchNotification(dbx, organizationId, userIds, { category: n.kind, ...n });
}

export async function unreadNotificationCount(ctx: AccessContext, dbx: DB = defaultDb) {
  const N = schema.notifications;
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(N)
    .where(
      and(
        eq(N.organizationId, ctx.organizationId),
        eq(N.userId, ctx.userId),
        isNull(N.readAt),
        await alertesLisibles(ctx, dbx),
      ),
    );
  return Number(r?.n ?? 0);
}

/**
 * Plus rien à lire, dans aucune des sociétés de la personne (elles partagent ses appareils) ? Faux aussi si elle a coupé la
 * cloche pour un sujet : une alerte de ce sujet n'existe que sur son téléphone, l'effacer la perdrait.
 */
export async function nothingToRead(userId: string, dbx: DB = defaultDb): Promise<boolean> {
  const N = schema.notifications,
    M = schema.memberships,
    P = schema.notificationPreferences;
  return withoutTenant(async () => {
    const unread = await dbx
      .selectDistinct({ org: N.organizationId })
      .from(M)
      .innerJoin(N, and(eq(N.organizationId, M.organizationId), eq(N.userId, M.userId), isNull(N.readAt)))
      .where(eq(M.userId, userId));
    // Même compte que la cloche : une alerte qu'un droit retiré cache ne garde pas les autres sur l'écran verrouillé.
    for (const { org } of unread) {
      const ctx = await loadAccessContext(userId, org, dbx);
      if (ctx && (await unreadNotificationCount(ctx, dbx))) return false;
    }
    const [cut] = await dbx
      .select({ c: P.category })
      .from(P)
      .where(and(eq(P.userId, userId), eq(P.channel, "in_app"), eq(P.enabled, false)))
      .limit(1);
    return !cut;
  });
}

/**
 * Mes autres sociétés où des alertes restent à lire (C16-355) : la cloche ne compte que la société ouverte, et rien ne le
 * disait. Même compte que leur propre cloche, droits du jour compris. Rien pour l'équipe ALTAIR en assistance chez un client.
 */
export async function unreadElsewhere(ctx: AccessContext, dbx: DB = defaultDb) {
  if (inAssistance()) return [];
  const others = (await listUserOrganizations(ctx.userId, dbx)).filter((o) => o.id !== ctx.organizationId);
  if (!others.length) return [];
  return withoutTenant(async () => {
    const out: { id: string; name: string; unread: number }[] = [];
    for (const { id, name } of others) {
      const there = await loadAccessContext(ctx.userId, id, dbx);
      const unread = there ? await unreadNotificationCount(there, dbx) : 0;
      if (unread) out.push({ id, name, unread });
    }
    return out;
  });
}

/**
 * Mes alertes récentes non lues que mes droits d'aujourd'hui ne montrent plus (C16-271) : absentes de la cloche, elles restaient sur
 * l'écran verrouillé avec leur texte. Une société quittée les cache toutes.
 */
async function noLongerMine(userId: string, dbx: DB): Promise<Set<string>> {
  const N = schema.notifications;
  const unread = and(
    eq(N.userId, userId),
    isNull(N.readAt),
    gte(N.createdAt, new Date(Date.now() - SHOWN_DAYS * 86_400_000)),
  );
  const orgs = await dbx.selectDistinct({ org: N.organizationId }).from(N).where(unread);
  const out = new Set<string>();
  for (const { org } of orgs) {
    const ctx = await loadAccessContext(userId, org, dbx);
    const readable = ctx ? await alertesLisibles(ctx, dbx) : sql`false`;
    if (!readable) continue;
    const rows = await dbx
      .select({ id: N.id })
      .from(N)
      .where(and(unread, eq(N.organizationId, org), not(readable)));
    for (const r of rows) out.add(r.id);
  }
  return out;
}

/** Alertes affichées examinées d'un coup : au-delà, un téléphone n'en garde pas. */
export const SHOWN_MAX = 60;
const SHOWN_DAYS = 7;

/**
 * Parmi les alertes que l'appareil affiche encore, celles qui n'ont plus rien à dire : lues, réglées ou supprimées dans ALTAIR
 * (C16-258). Tant qu'une seule autre restait à lire, toutes demeuraient sur l'écran verrouillé, même un frigo réparé la veille.
 * L'appareil donne l'identifiant de l'alerte ou, sur Android, son étiquette. Une alerte inconnue n'est jamais effacée.
 */
export async function doneOnDevice(userId: string, shown: readonly string[], dbx: DB = defaultDb): Promise<string[]> {
  const N = schema.notifications;
  const refs = [...new Set(shown)].slice(0, SHOWN_MAX);
  const ids = refs.filter(isUuid);
  const hash = (tag: string) => /-([0-9a-f]{16})$/.exec(tag)?.[1];
  const tags = refs.filter((r) => !isUuid(r) && hash(r));
  if (!ids.length && !tags.length) return [];
  return withoutTenant(async () => {
    const rows = ids.length
      ? await dbx.select({ id: N.id, userId: N.userId, readAt: N.readAt }).from(N).where(inArray(N.id, ids))
      : [];
    const row = new Map(rows.map((r) => [r.id, r]));
    const closed = await noLongerMine(userId, dbx);
    // Plus en base : supprimée. À quelqu'un d'autre (appareil partagé) : on n'y touche pas.
    const done = ids.filter((id) => {
      const r = row.get(id.toLowerCase());
      return !r || (r.userId === userId && (!!r.readAt || closed.has(r.id)));
    });
    if (!tags.length) return done;
    const recent = await dbx
      .select()
      .from(N)
      .where(and(eq(N.userId, userId), gte(N.createdAt, new Date(Date.now() - SHOWN_DAYS * 86_400_000))))
      .orderBy(desc(N.createdAt))
      .limit(500);
    // Étiquettes du téléphone, avec ou sans la société (personne de plusieurs restaurants) : lues seulement si toutes le sont.
    const read = new Map<string, boolean>();
    for (const n of recent)
      for (const href of [n.href, `${n.organizationId}${n.href ?? ""}`]) {
        const h = hash(pushTag("", n.title, href, n.body, n.kind))!;
        read.set(h, (read.get(h) ?? true) && (!!n.readAt || closed.has(n.id)));
      }
    return [...done, ...tags.filter((t) => read.get(hash(t)!))];
  });
}

export const NOTIFICATIONS_PER_PAGE = 30;
export type NotificationFilter = "toutes" | "non_lues";

/** Une page de MES notifications (répétitions du jour comprises), de la plus récente à la plus ancienne, avec le nombre total et le nombre de non lues. */
export async function listNotifications(
  ctx: AccessContext,
  opts: {
    page?: number;
    filter?: NotificationFilter;
    perPage?: number;
    /** Lignes supprimées sur les pages précédentes : les suivantes sont remontées d'autant (C16-359). */
    less?: number;
  } = {},
  dbx: DB = defaultDb,
) {
  const N = schema.notifications;
  const mine = and(eq(N.organizationId, ctx.organizationId), eq(N.userId, ctx.userId), await alertesLisibles(ctx, dbx));
  const perPage = opts.perPage ?? NOTIFICATIONS_PER_PAGE;
  const [c] = await dbx
    .select({
      all: sql<number>`count(*)::int`,
      unread: sql<number>`(count(*) filter (where ${N.readAt} is null))::int`,
    })
    .from(N)
    .where(mine);
  const total = Number(c?.all ?? 0),
    unread = Number(c?.unread ?? 0);
  // Une page compte des lignes affichées : les répétitions du jour n'en font qu'une (mêmes règles que `groupNotifications`).
  // Comptées une à une, 28 connexions identiques ne laissaient que trois lignes en première page.
  const listed = opts.filter === "non_lues" ? and(mine, isNull(N.readAt)) : mine;
  const lines = dbx
    .select({
      ids: sql<string[]>`array_agg(${N.id})`.as("ids"),
      latest: sql`max(${N.createdAt})`.as("latest"),
      last: sql`max(${N.id}::text)`.as("last"),
    })
    .from(N)
    .where(listed)
    .groupBy(
      sql`(${N.createdAt} at time zone 'Europe/Paris')::date`,
      N.href,
      N.title,
      sql`regexp_replace(coalesce(${N.body}, ''), '\\y\\d{1,2}\\s?[:h]\\s?\\d{2}\\y', '', 'g')`,
    )
    .as("lines");
  const [k] = total ? await dbx.select({ n: sql<number>`count(*)::int` }).from(lines) : [];
  const shown = Number(k?.n ?? 0);
  const asked = Math.max(1, Math.trunc(opts.page ?? 1) || 1);
  const gone = Math.min(Math.max(0, Math.trunc(opts.less ?? 0) || 0), (asked - 1) * perPage);
  const pages = Math.max(1, Math.ceil((shown + gone) / perPage));
  const page = Math.min(asked, pages);
  const less = Math.min(gone, (page - 1) * perPage);
  const ids = shown
    ? (
        await dbx
          .select({ ids: lines.ids })
          .from(lines)
          .orderBy(desc(lines.latest), desc(lines.last))
          .limit(perPage)
          .offset((page - 1) * perPage - less)
      ).flatMap((r) => r.ids)
    : [];
  const items = ids.length
    ? await dbx
        .select()
        .from(N)
        .where(and(mine, inArray(N.id, ids)))
        .orderBy(desc(N.createdAt), desc(N.id))
    : [];
  return { items, total, unread, page, pages, less };
}

/**
 * Marque MES notifications comme lues : celles données (la page affichée), ou toutes sans liste. Avant la v0.901, ouvrir la
 * page marquait tout comme lu, y compris les notifications au-delà des 50 affichées, que personne n'avait vues.
 * `until` : heure d'affichage de la page. Une alerte arrivée depuis, que la personne n'a pas vue, reste non lue (C16-152).
 */
export async function markNotificationsRead(
  ctx: AccessContext,
  ids?: readonly string[],
  dbx: DB = defaultDb,
  until?: Date,
) {
  if (ids && !ids.length) return;
  // Assistance ALTAIR : la page s'ouvre sans rien marquer lu, sinon la personne ne verrait jamais ses alertes (C13-136).
  if (ids && inAssistance()) return;
  assertNotAssistance((m) => new FeedbackError(m));
  const N = schema.notifications;
  await dbx
    .update(N)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(N.organizationId, ctx.organizationId),
        eq(N.userId, ctx.userId),
        isNull(N.readAt),
        ids ? inArray(N.id, [...ids]) : undefined,
        until && lte(N.createdAt, until),
      ),
    );
}

/**
 * Alerte touchée sur un appareil : lue, avec ses répétitions plus anciennes (même étiquette : l'appareil n'en montrait qu'une). Elle peut venir
 * d'une autre société de la personne que celle ouverte à l'écran : seul son destinataire compte.
 */
export async function markTouchedNotification(userId: string, id: string, dbx: DB = defaultDb): Promise<number> {
  if (!isUuid(id) || inAssistance()) return 0;
  const N = schema.notifications;
  return withoutTenant(async () => {
    const [n] = await dbx
      .select()
      .from(N)
      .where(and(eq(N.id, id), eq(N.userId, userId)));
    if (!n) return 0;
    const older = await dbx
      .select()
      .from(N)
      .where(
        and(
          eq(N.organizationId, n.organizationId),
          eq(N.userId, userId),
          eq(N.kind, n.kind),
          n.href ? eq(N.href, n.href) : isNull(N.href),
          isNull(N.readAt),
          // Comparée en base : une date lue ici perd ses microsecondes et l'alerte s'exclurait elle-même.
          sql`${N.createdAt} <= (select x.created_at from ${N} x where x.id = ${id})`,
        ),
      );
    const tag = (x: typeof n) => pushTag("", x.title, x.href, x.body, x.kind);
    const ids = older.filter((x) => tag(x) === tag(n)).map((x) => x.id);
    if (ids.length) await dbx.update(N).set({ readAt: new Date() }).where(inArray(N.id, ids));
    return ids.length;
  });
}

/** Supprime une ligne de MA cloche (toutes ses répétitions du jour). Renvoie le nombre effacé. */
export async function deleteNotifications(ctx: AccessContext, ids: readonly string[], dbx: DB = defaultDb) {
  const N = schema.notifications;
  const valid = ids.filter(isUuid).slice(0, 2000);
  if (!valid.length) return 0;
  assertNotAssistance((m) => new FeedbackError(m));
  await forgetWaitingPush(dbx, ctx, valid);
  const gone = await dbx
    .delete(N)
    .where(and(eq(N.organizationId, ctx.organizationId), eq(N.userId, ctx.userId), inArray(N.id, valid)))
    .returning({ id: N.id });
  return gone.length;
}

/** Notification supprimée pendant la nuit : son push gardé pour le matin ne part plus. */
async function forgetWaitingPush(dbx: DB | Tx, ctx: AccessContext, ids?: string[], until?: Date) {
  const D = schema.notificationDeliveries,
    N = schema.notifications;
  await dbx
    .update(D)
    .set({ status: "desactive", error: "Supprimée avant l'envoi.", payload: null, nextAttemptAt: null })
    .where(
      and(
        eq(D.organizationId, ctx.organizationId),
        eq(D.userId, ctx.userId),
        eq(D.channel, "push"),
        eq(D.status, "en_attente"),
        ids ? inArray(D.notificationId, ids) : isNotNull(D.notificationId),
        until &&
          inArray(
            D.notificationId,
            dbx
              .select({ id: N.id })
              .from(N)
              .where(and(eq(N.organizationId, ctx.organizationId), eq(N.userId, ctx.userId), lte(N.createdAt, until))),
          ),
      ),
    );
}

/**
 * « Tout supprimer » : efface toutes MES notifications de la cloche (jamais celles des autres). Renvoie le nombre effacé.
 * `until` : heure d'affichage de la page. Un frigo hors plage signalé entre-temps partait avec le reste, sans être vu (C16-152).
 */
export async function clearNotifications(ctx: AccessContext, until?: Date, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new FeedbackError(m));
  const N = schema.notifications;
  return dbx.transaction(async (tx) => {
    await forgetWaitingPush(tx, ctx, undefined, until);
    const gone = await tx
      .delete(N)
      .where(and(eq(N.organizationId, ctx.organizationId), eq(N.userId, ctx.userId), until && lte(N.createdAt, until)))
      .returning({ id: N.id });
    if (gone.length)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "notification.clear_all",
        entityType: "notification",
        entityId: ctx.userId,
        after: { count: gone.length },
      });
    return gone.length;
  });
}

/**
 * Admin ALTAIR › Demandes (v0.800) : idées, demandes de modification, problèmes et questions de tous les restaurants
 * (écrits depuis le logo IA.LTAIR, voir core/feedback.ts). Réservé aux administrateurs ALTAIR, droit relu en base à chaque appel.
 * Seules les demandes que les restaurants ont eux-mêmes envoyées à ALTAIR sont lues, jamais une donnée métier.
 */
import { uneLigne } from "@/lib/platform/texte";
import { and, asc, desc, eq, isNull, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { contient } from "@/lib/db/contient";
import { withoutTenant } from "@/lib/db/tenant";
import { STATUS_CODES, cleanText, statusDef, type AdminFilter, KIND_CODES } from "@/lib/feedback/rules";
import { feedbackAnswerMail } from "@/lib/mail/messages";
import { CURRENT_RELEASE } from "@/lib/releases";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { type NotificationInput } from "@/lib/services/core/notification-commun";
import { ownersOf } from "@/lib/services/account/owner-notices";
import { PlatformActionError, assertPlatformAdmin } from "@/lib/services/platform/platform";
import { sansFichiers } from "@/lib/db/sans-fichiers";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

const F = schema.feedbackItems,
  C = schema.feedbackComments,
  O = schema.organizations,
  E = schema.establishments,
  U = schema.users;
const notFoundError = () => new PlatformActionError("Demande introuvable.", { code: "introuvable" });

/** À traiter : aucun échange, ou dernier message écrit par le restaurant. */
const toHandle = sql`(coalesce((select c.kind from ${C} c where c.feedback_id = ${F.id} order by c.created_at desc, c.id desc limit 1), 'commentaire') = 'commentaire')`;
/**
 * Depuis quand le restaurant attend : son premier message resté sans suite, sinon l'envoi de la demande. Trier sur la date de
 * la demande faisait passer un « merci » d'hier sur une vieille demande avant un restaurant qui attend depuis dix jours (C14-067).
 */
const waitingSince = sql<string>`coalesce((select min(c.created_at) from ${C} c where c.feedback_id = ${F.id} and c.kind = 'commentaire' and c.created_at > (select max(a.created_at) from ${C} a where a.feedback_id = ${F.id} and a.kind <> 'commentaire')), ${F.createdAt})`;
const FILTER: Record<AdminFilter, SQL> = {
  "a-traiter": toHandle,
  // Répondue sans changer de statut (« Reçue ») : elle n'était dans aucun onglet, seulement dans « Toutes » (C14-232).
  "en-cours": sql`(${F.status} in ('etude', 'prevue', 'en_cours') or (${F.status} = 'recue' and not ${toHandle}))`,
  faites: sql`${F.status} = 'livree'`,
  "non-retenues": sql`${F.status} = 'pas_maintenant'`,
  toutes: sql`true`,
};
/** Restaurants encore ouverts ; les anciennes demandes regroupées restent masquées. */
const visible = and(isNull(F.mergedIntoId), isNull(O.deletedAt))!;

async function countToHandleUnscoped(adminUserId: string, dbx: DB = defaultDb): Promise<number> {
  await assertPlatformAdmin(adminUserId, dbx);
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(F)
    .innerJoin(O, eq(O.id, F.organizationId))
    .where(and(visible, toHandle));
  return Number(r?.n ?? 0);
}

export const REQUESTS_PER_PAGE = 50;

async function listRequestsUnscoped(
  adminUserId: string,
  input: { filter: AdminFilter; kind?: string; q?: string; organizationId?: string; page?: number },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  const conds: SQL[] = [visible];
  const kind = z.enum(KIND_CODES).safeParse(input.kind);
  if (kind.success) conds.push(eq(F.kind, kind.data));
  // Client demandé depuis sa fiche : son nom est rendu, l'écran dit de qui sont les demandes (C14-086).
  const [client] = z.string().uuid().safeParse(input.organizationId).success
    ? await dbx.select({ id: O.id, name: O.name }).from(O).where(eq(O.id, input.organizationId!))
    : [];
  if (input.organizationId) conds.push(client ? eq(F.organizationId, client.id) : sql`false`);
  const q = uneLigne(input.q ?? "").slice(0, 100);
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
    conds.push(
      sql`(${contient(F.title, like)} or ${contient(F.body, like)} or ${contient(O.name, like)} or ${contient(sql`coalesce(${E.name}, '')`, like)})`,
    );
  }
  const base = and(...conds)!;
  const [c] = await dbx
    .select({
      "a-traiter": sql<number>`count(*) filter (where ${FILTER["a-traiter"]})::int`,
      "en-cours": sql<number>`count(*) filter (where ${FILTER["en-cours"]})::int`,
      faites: sql<number>`count(*) filter (where ${FILTER.faites})::int`,
      "non-retenues": sql<number>`count(*) filter (where ${FILTER["non-retenues"]})::int`,
      toutes: sql<number>`count(*)::int`,
    })
    .from(F)
    .innerJoin(O, eq(O.id, F.organizationId))
    .leftJoin(E, eq(E.id, F.establishmentId))
    .where(base);
  const counts = c as Record<AdminFilter, number>;
  const pages = Math.max(1, Math.ceil(counts[input.filter] / REQUESTS_PER_PAGE));
  const page = Math.min(pages, Math.max(1, Math.trunc(input.page ?? 1) || 1));
  const items = await dbx
    .select({
      id: F.id,
      number: F.number,
      kind: F.kind,
      title: F.title,
      status: F.status,
      module: F.module,
      createdAt: F.createdAt,
      organization: O.name,
      establishment: E.name,
      author: U.displayName,
      toHandle: sql<boolean>`${toHandle}`,
      waitingSince,
      replied: sql<boolean>`${F.firstResponseAt} is not null`,
      hasScreenshot: sql<boolean>`${F.screenshot} is not null`,
    })
    .from(F)
    .innerJoin(O, eq(O.id, F.organizationId))
    .leftJoin(E, eq(E.id, F.establishmentId))
    .leftJoin(U, eq(U.id, F.authorId))
    .where(and(base, FILTER[input.filter]))
    // À traiter : celui qui attend depuis le plus longtemps d'abord, personne n'est oublié. Sinon la plus récente.
    .orderBy(input.filter === "a-traiter" ? asc(waitingSince) : desc(F.createdAt), F.id)
    .limit(REQUESTS_PER_PAGE)
    .offset((page - 1) * REQUESTS_PER_PAGE);
  return {
    items: items.map((i) => ({ ...i, waitingSince: new Date(i.waitingSince) })),
    counts,
    page,
    pages,
    client: client ?? null,
  };
}

async function getRequestUnscoped(adminUserId: string, id: string, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!z.string().uuid().safeParse(id).success) throw notFoundError();
  const [r] = await dbx
    .select({
      id: F.id,
      organizationId: F.organizationId,
      number: F.number,
      kind: F.kind,
      title: F.title,
      body: F.body,
      status: F.status,
      module: F.module,
      pagePath: F.pagePath,
      appVersion: F.appVersion,
      authorRole: F.authorRole,
      userAgent: F.userAgent,
      createdAt: F.createdAt,
      hasScreenshot: sql<boolean>`${F.screenshot} is not null`,
      replied: sql<boolean>`${F.firstResponseAt} is not null`,
      organization: O.name,
      establishment: E.name,
      organizationSuspended: sql<boolean>`${O.suspendedAt} is not null`,
      author: U.displayName,
      authorEmail: U.email,
      authorActive: sql<boolean>`${U.disabledAt} is null and exists (select 1 from ${schema.memberships} m where m.user_id = ${F.authorId} and m.organization_id = ${F.organizationId})`,
    })
    .from(F)
    .innerJoin(O, eq(O.id, F.organizationId))
    .leftJoin(E, eq(E.id, F.establishmentId))
    .leftJoin(U, eq(U.id, F.authorId))
    .where(and(eq(F.id, id), visible));
  if (!r) throw notFoundError();
  const thread = await dbx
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
    .where(eq(C.feedbackId, id))
    .orderBy(asc(C.createdAt), asc(C.id));
  return { ...r, thread };
}

async function readRequestScreenshotUnscoped(adminUserId: string, id: string, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!z.string().uuid().safeParse(id).success) throw notFoundError();
  const [r] = await dbx.select({ data: F.screenshot, mime: F.screenshotMime }).from(F).where(eq(F.id, id));
  if (!r?.data || !r.mime) throw notFoundError();
  return { data: r.data, mime: r.mime };
}

const answerSchema = z.object({
  status: z.enum(STATUS_CODES, { message: "Statut inconnu" }),
  /** Statut affiché à l'ouverture de la page : si un autre administrateur l'a changé entre-temps, rien n'est écrasé. */
  seenStatus: z.enum(STATUS_CODES, { message: "Statut inconnu" }),
  message: z
    .string()
    .transform((v) => cleanText(v).trim())
    .pipe(z.string().max(2000, "2 000 caractères au plus"))
    .optional()
    .nullable()
    .transform((v) => v || null),
  /** Dernier message affiché à l'ouverture de la page (vide : aucun). */
  seenMessage: z.string().max(60).optional(),
});

/** Demande à traiter, prise pour écriture : ni regroupée, ni d'un client supprimé entre-temps. */
async function lockRequest(tx: Tx, id: string) {
  const [it] = await tx
    .select({ item: sansFichiers(F), suspendedAt: O.suspendedAt })
    .from(F)
    .innerJoin(O, eq(O.id, F.organizationId))
    .where(and(eq(F.id, id), visible))
    .for("update", { of: F });
  if (!it) throw notFoundError();
  return it;
}

/** L'auteur a toujours un compte actif dans ce restaurant. */
async function authorPresent(tx: Tx, organizationId: string, authorId: string): Promise<boolean> {
  const [m] = await tx
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .innerJoin(U, eq(U.id, schema.memberships.userId))
    .where(
      and(
        eq(schema.memberships.userId, authorId),
        eq(schema.memberships.organizationId, organizationId),
        isNull(U.disabledAt),
      ),
    )
    .limit(1);
  return !!m;
}

/**
 * Dernier message de l'échange. Le restaurant a écrit pendant que l'administrateur lisait ou répondait : sans ce contrôle, la
 * demande quittait « À traiter » et ce message n'était jamais lu (C14-054).
 */
async function assertLastMessageSeen(tx: Tx, id: string, seen: string | undefined) {
  const [last] = await tx
    .select({ id: C.id, kind: C.kind })
    .from(C)
    .where(eq(C.feedbackId, id))
    .orderBy(desc(C.createdAt), desc(C.id))
    .limit(1);
  if (seen !== undefined && last?.kind === "commentaire" && last.id !== seen)
    throw new PlatformActionError(
      "Le restaurant a écrit un nouveau message entre-temps : il s'affiche maintenant dans les échanges. Lisez-le, puis envoyez.",
      { code: "conflit" },
    );
  return last ?? null;
}

/** Répond au restaurant et/ou change le statut ; l'auteur est prévenu (cloche, e-mail, téléphone, selon ses préférences). */
async function answerRequestUnscoped(
  adminUserId: string,
  id: string,
  input: z.input<typeof answerSchema>,
  meta: { ip: string | null } = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  const parsed = answerSchema.safeParse(input);
  if (!parsed.success) throw new PlatformActionError(parsed.error.issues[0]!.message);
  const d = parsed.data;
  if (!z.string().uuid().safeParse(id).success) throw notFoundError();
  return dbx.transaction(async (tx) => {
    const { item: it, suspendedAt } = await lockRequest(tx, id);
    await assertLastMessageSeen(tx, id, d.seenMessage);
    if (it.status !== d.seenStatus)
      throw new PlatformActionError(
        `Le statut a changé entre-temps (${statusDef(it.status).label}). Rechargez la page avant de répondre.`,
      );
    const changed = d.status !== it.status;
    if (!changed && !d.message) throw new PlatformActionError("Écrivez une réponse ou changez le statut.");
    if (changed && d.status === "pas_maintenant" && !d.message)
      throw new PlatformActionError("Expliquez en une phrase pourquoi la demande n'est pas retenue.");
    const now = new Date();
    const delivered = d.status === "livree";
    await tx
      .update(F)
      .set({
        status: d.status,
        statusNote: changed ? d.message : it.statusNote,
        statusChangedAt: changed ? now : it.statusChangedAt,
        deliveredAt: delivered ? (it.deliveredAt ?? now) : null,
        releaseVersion: delivered ? (it.releaseVersion ?? CURRENT_RELEASE.version) : null,
        firstResponseAt: it.firstResponseAt ?? now,
      })
      .where(eq(F.id, id));
    await tx.insert(C).values({
      organizationId: it.organizationId,
      feedbackId: id,
      userId: adminUserId,
      kind: changed ? "statut" : "reponse",
      body: d.message,
      fromStatus: changed ? it.status : null,
      toStatus: changed ? d.status : null,
    });
    await writeAudit(tx, {
      organizationId: it.organizationId,
      userId: adminUserId,
      action: "feedback.answer",
      entityType: "feedback",
      entityId: id,
      before: { status: it.status },
      after: { status: d.status, message: d.message },
      ip: meta.ip,
    });
    const st = statusDef(d.status);
    const present = await authorPresent(tx, it.organizationId, it.authorId);
    const notice: NotificationInput = {
      category: "feedback_reponse",
      kind: changed ? (delivered ? "feedback_livree" : "feedback_statut") : "feedback_reponse",
      title: changed ? `${st.label} : ${it.title}` : `ALTAIR vous a répondu : ${it.title}`,
      body: d.message ?? st.promise,
      href: `/idees/${id}`,
      email: ({ firstName, cfg }) =>
        feedbackAnswerMail({
          firstName,
          title: it.title,
          status: changed ? st.label : null,
          note: d.message,
          link: `${cfg.appUrl}/idees/${id}`,
          duRestaurant: !present,
        }),
    };
    // Auteur parti : la direction voit la demande, elle reçoit la réponse à sa place (C14-284). Avant, « Corrigé » ne prévenait
    // personne et le restaurant contournait encore le problème.
    const relais = present ? [] : (await ownersOf(tx, it.organizationId)).filter((o) => o !== it.authorId);
    const sent = await dispatchNotification(tx, it.organizationId, present ? [it.authorId] : relais, notice);
    // La direction qui a écrit dans l'échange attend aussi la réponse.
    const others = await tx
      .selectDistinct({ id: C.userId })
      .from(C)
      .where(and(eq(C.feedbackId, id), eq(C.kind, "commentaire"), ne(C.userId, it.authorId)));
    const more = await dispatchNotification(
      tx,
      it.organizationId,
      others.map((o) => o.id).filter((o) => !relais.includes(o)),
      notice,
    );
    return {
      organizationId: it.organizationId,
      changed,
      suspended: !!suspendedAt,
      notified: sent.inApp + sent.email + sent.push > 0,
      /** L'auteur n'est plus là : c'est la direction qui est prévenue. */
      relais: !present,
      email: sent.email + more.email > 0,
    };
  });
}

/**
 * Message du restaurant qui n'attend rien (« merci ») : retiré d'« À traiter » sans rien lui envoyer (C14-053). Avant, la seule
 * façon de le faire était de lui écrire. Une demande qui n'a jamais eu de réponse en attend toujours une.
 */
async function closeWithoutAnswerUnscoped(
  adminUserId: string,
  id: string,
  seenMessage: string,
  meta: { ip: string | null } = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!z.string().uuid().safeParse(id).success) throw notFoundError();
  await dbx.transaction(async (tx) => {
    const { item: it } = await lockRequest(tx, id);
    const last = await assertLastMessageSeen(tx, id, seenMessage);
    if (!it.firstResponseAt)
      throw new PlatformActionError("Cette demande n'a pas encore eu de réponse : répondez-lui.");
    if (last?.kind !== "commentaire") throw new PlatformActionError("Cette demande n'est plus à traiter.");
    await tx.insert(C).values({
      organizationId: it.organizationId,
      feedbackId: id,
      userId: adminUserId,
      kind: "statut",
      fromStatus: it.status,
      toStatus: it.status,
    });
    await writeAudit(tx, {
      organizationId: it.organizationId,
      userId: adminUserId,
      action: "feedback.close_without_answer",
      entityType: "feedback",
      entityId: id,
      ip: meta.ip,
    });
  });
}

/** Sans isolation des restaurants (RLS) : l'équipe ALTAIR traite les demandes de toutes les organisations (ADR-180). */
export const countToHandle = (...a: Parameters<typeof countToHandleUnscoped>) =>
  withoutTenant(() => countToHandleUnscoped(...a));
export const listRequests = (...a: Parameters<typeof listRequestsUnscoped>) =>
  withoutTenant(() => listRequestsUnscoped(...a));
export const getRequest = (...a: Parameters<typeof getRequestUnscoped>) =>
  withoutTenant(() => getRequestUnscoped(...a));
export const readRequestScreenshot = (...a: Parameters<typeof readRequestScreenshotUnscoped>) =>
  withoutTenant(() => readRequestScreenshotUnscoped(...a));
export const answerRequest = (...a: Parameters<typeof answerRequestUnscoped>) =>
  withoutTenant(() => answerRequestUnscoped(...a));
export const closeWithoutAnswer = (...a: Parameters<typeof closeWithoutAnswerUnscoped>) =>
  withoutTenant(() => closeWithoutAnswerUnscoped(...a));

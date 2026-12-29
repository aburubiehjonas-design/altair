/**
 * Centre de notifications (v0.101) : un seul point d'envoi pour tous les modules.
 * `dispatchNotification` applique les préférences de chaque personne, sujet par sujet et canal par canal :
 * - cloche (notifications dans ALTAIR) ;
 * - e-mail (file d'envoi Gmail existante, `enqueueMailId`) ;
 * - push (Web Push vers les appareils activés, envoyé juste après la transaction puis par le planificateur) ;
 * - SMS (adaptateur de prestataire ; prestataire simulé tant que le porteur n'en a pas choisi : rien n'est envoyé).
 * Chaque envoi laisse une ligne d'historique (`notification_deliveries`), sans le texte complet.
 */
import { lienDeNotification } from "@/lib/auth/lien-ouvrable";
import { createHash, randomUUID } from "node:crypto";
import { eq, and, inArray, isNull, sql, or, gte, lt, desc } from "drizzle-orm";
import { serviceDayIs } from "@/lib/db/service-day";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { toutOuRien } from "@/lib/db/tout-ou-rien";
import { type AccessContext, assertPermission, memberSubject } from "@/lib/auth/permissions";
import { pathRemoved } from "@/lib/modules/removed";
import { viewOf, pathHidden } from "@/lib/modules/packs";
import { sujetMasque } from "@/lib/services/core/alerte-permise";
import { type Channel, resolveEnabled, categoryOf, type TemplateVars, CHANNEL_CODES } from "@/lib/notify/catalog";
import { cutText } from "@/lib/format/couper";
import { untilMorning, NIGHT_PREF, LEAVE_PREF, BODY_MAX } from "@/lib/notify/priority";
import { dropWaiting, WITHOUT_NOTICE } from "@/lib/services/core/notification-waiting";
import { comptesActifs, organisationOuverte } from "@/lib/services/core/access";
import { aLieu } from "@/lib/format/lieu";
import {
  UUID,
  type Tx,
  type NotificationInput,
  P,
  S,
  type DispatchResult,
  N,
  D,
  appUrlFallback,
  firstName,
} from "@/lib/services/core/notification-commun";
import { schedulePushFlush, scheduleMailFlush } from "@/lib/services/core/notification-envois";
import { TEMPLATE_PERMISSION } from "@/lib/services/core/notification-modeles";
import { rappelDe } from "@/lib/services/core/notification-rappel";
import { REPEAT_MS, dejaPrevenus } from "@/lib/services/core/notification-doublons";
import { onLeave, reglagesDeLEnvoi, type Destinataire } from "@/lib/services/core/notification-reglages";
import { parEmail, parSms, parTelephone, type Envoi } from "@/lib/services/core/notification-canaux";

export { untilMorning };

/** « ?e= » ajouté au lien d'une liste ; la page d'une fiche (adresse finie par son identifiant) sait déjà d'où elle vient. */
function withPlace(href: string, id: string): string {
  const u = new URL(href, "https://altair.invalid");
  if (u.searchParams.has("e") || UUID.test(u.pathname.split("/").pop()!)) return href;
  u.searchParams.set("e", id);
  return `${u.pathname}${u.search}${u.hash}`;
}

/** Restaurant porté par un lien (« ?e= »). */
const lieuDuLien = (href?: string | null) => new URLSearchParams(href?.split(/[?#]/)[1] ?? "").get("e");

/**
 * Restaurant à écrire au début de l'alerte : « Chambre froide : 9 °C hors plage » ne disait pas où aller à une personne qui
 * en suit plusieurs. Rien si la société n'en a qu'un, ou si le texte le nomme déjà. Le lien vers une liste ouvre aussi ce
 * restaurant : sans « ?e= », elle s'ouvrait sur le dernier choisi, où l'alerte ne se retrouvait pas.
 */
async function placeOf(
  dbx: DB | Tx,
  organizationId: string,
  n: NotificationInput,
): Promise<{ name: string | null; href: string | null }> {
  const none = { name: null, href: n.href ?? null };
  const id = n.establishmentId ?? lieuDuLien(n.href);
  if (!id || !UUID.test(id)) return none;
  const E = schema.establishments;
  const all = await dbx.select({ id: E.id, name: E.name }).from(E).where(eq(E.organizationId, organizationId));
  const name = all.length > 1 ? all.find((e) => e.id === id)?.name : null;
  if (!name) return none;
  // « au Bistrot » nomme déjà « Le Bistrot » : le nom n'est pas répété au début du texte.
  const text = `${n.title} ${n.body ?? ""}`.toLowerCase();
  const said = [name, aLieu(name)].some((x) => text.includes(x.toLowerCase()));
  return { name: said ? null : name, href: n.href ? withPlace(n.href, id) : null };
}

/**
 * E-mail d'alerte écrit hors du centre (règle d'avis) : même silence la nuit. Heure d'envoi pour chaque personne, null pour
 * tout de suite (journée, urgence, ou silence arrêté dans ses réglages).
 */
export async function nightWait(
  dbx: DB | Tx,
  organizationId: string,
  kind: string,
  now = new Date(),
): Promise<(userId: string) => Date | null> {
  const later = untilMorning(kind, now);
  if (!later) return () => null;
  const loud = await dbx
    .select({ userId: P.userId })
    .from(P)
    .where(and(eq(P.organizationId, organizationId), eq(P.category, NIGHT_PREF), eq(P.enabled, false)));
  return (userId) => (loud.some((x) => x.userId === userId) ? null : later);
}

/** Parmi ces personnes, celles qui veulent bien un e-mail écrit hors du centre pour ce sujet (réglages de leurs notifications). */
export async function mailWanted(
  dbx: DB | Tx,
  organizationId: string,
  kind: string,
  userIds: readonly string[],
): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const { code } = categoryOf(kind);
  const saved = await dbx
    .select({ userId: P.userId, enabled: P.enabled })
    .from(P)
    .where(
      and(
        eq(P.organizationId, organizationId),
        eq(P.category, code),
        eq(P.channel, "email"),
        inArray(P.userId, [...userIds]),
      ),
    );
  return new Set(userIds.filter((u) => resolveEnabled(code, "email", saved.find((s) => s.userId === u)?.enabled)));
}

/**
 * Congés, pour un module qui prévient ses destinataires un par un ou écrit lui-même l'e-mail (règles automatiques) :
 * `resting` = absents qui gardent leurs alertes dans la cloche, `covering` = présents joignables. À n'appliquer qu'à ce
 * qu'une personne de `covering` reçoit aussi. `mailed` : l'e-mail part à chaque destinataire, tous sont donc joignables.
 */
export async function leavePlan(
  dbx: DB | Tx,
  organizationId: string,
  userIds: readonly string[],
  category: string,
  mailed: boolean,
  now = new Date(),
): Promise<{ resting: Set<string>; covering: Set<string> }> {
  const none = { resting: new Set<string>(), covering: new Set<string>() };
  if (userIds.length < 2) return none;
  const away = await onLeave(
    dbx,
    organizationId,
    userIds.map((id) => ({ id })),
    now,
  );
  if (!away.size) return none;
  const prefs = await dbx
    .select()
    .from(P)
    .where(
      and(
        eq(P.organizationId, organizationId),
        inArray(P.category, [category, LEAVE_PREF]),
        inArray(P.userId, [...userIds]),
      ),
    );
  const want = (u: string, c: Channel) =>
    resolveEnabled(
      category,
      c,
      prefs.find((p) => p.userId === u && p.category === category && p.channel === c)?.enabled,
    );
  const phones = new Set(
    (
      await dbx
        .select({ userId: S.userId })
        .from(S)
        .where(and(eq(S.organizationId, organizationId), inArray(S.userId, [...userIds])))
    ).map((s) => s.userId),
  );
  const covering = new Set(userIds.filter((u) => !away.has(u) && (mailed || (phones.has(u) && want(u, "push")))));
  const resting = [...away].filter(
    (u) => want(u, "in_app") && (prefs.find((p) => p.userId === u && p.category === LEAVE_PREF)?.enabled ?? true),
  );
  return covering.size ? { resting: new Set(resting), covering } : none;
}

/** Une personne : sa cloche, puis son e-mail, son téléphone et son SMS selon ses réglages. */
async function prevenir(envoi: Envoi, p: Destinataire, notices: (typeof N.$inferInsert)[], mark: string) {
  const { organizationId, orgName, n, cat, kind, title, body, href, base, deliveries, res } = envoi;
  const { cfg, mailByCentre, mailedToday, resting, want } = envoi.reglages;
  let noticeId: string | null = null;
  const sentBefore = res.email + res.push;
  let trace: (typeof deliveries)[number] | null = null;
  const link = href ? `${cfg?.appUrl ?? appUrlFallback() ?? ""}${href}` : null;
  const vars: TemplateVars = {
    prenom: firstName(p.name),
    titre: title,
    message: body,
    lien: link ?? "",
    organisation: orgName ?? "",
    expediteur: cfg?.senderName ?? "ALTAIR",
  };
  // Cloche
  if (want(p.id, "in_app")) {
    noticeId = randomUUID();
    notices.push({ id: noticeId, organizationId, userId: p.id, kind, title, body: body || null, href });
    deliveries.push({
      ...base,
      userId: p.id,
      channel: "in_app",
      status: "envoye",
      notificationId: noticeId,
      payload: n.rappel ? { body: "", href: null, rappel: n.rappel } : null,
      sentAt: new Date(),
    });
    res.inApp++;
  } else {
    trace = { ...base, userId: p.id, channel: "in_app", status: "desactive" };
    deliveries.push(trace);
  }
  if (resting(p.id)) {
    for (const channel of ["email", "push"] as const)
      if (want(p.id, channel))
        deliveries.push({
          ...base,
          userId: p.id,
          channel,
          status: "desactive",
          error: n.bellOnly?.includes(p.id) ? "Gardée dans la cloche." : "Absence : gardée dans la cloche.",
        });
    return;
  }
  const personne = { p, noticeId, vars, link };
  // E-mail (seulement si le centre le gère pour ce sujet)
  if (mailByCentre && !mailedToday.has(p.id)) await parEmail(envoi, personne);
  if (cat.channels.push.mode !== "none" && cat.channels.push.mode !== "elsewhere" && want(p.id, "push"))
    parTelephone(envoi, personne);
  if (cat.channels.sms.mode === "choice" && want(p.id, "sms") && p.phone) await parSms(envoi, personne, p.phone);
  // Rien n'est parti pour cette personne : la même alerte, plus tard, n'est pas un doublon.
  if (trace && res.email + res.push > sentBefore)
    trace.payload = { body: "", href, kind, mark, ...(n.rappel && { rappel: n.rappel }) };
}

/**
 * Envoie une notification à des membres de l'organisation (les autres identifiants sont ignorés), dans la transaction
 * de l'action qui la provoque. Ne lève pas d'erreur pour un canal indisponible : l'historique le dit.
 */
export function dispatchNotification(
  dbx: DB | Tx,
  organizationId: string,
  userIds: readonly string[],
  n: NotificationInput,
): Promise<DispatchResult> {
  return toutOuRien(dbx as DB, (tx) => prevenirEnsemble(tx, organizationId, userIds, n));
}

async function prevenirEnsemble(
  dbx: DB | Tx,
  organizationId: string,
  userIds: readonly string[],
  n: NotificationInput,
): Promise<DispatchResult> {
  const res: DispatchResult = { inApp: 0, email: 0, push: 0, sms: 0 };
  const ids = [...new Set(userIds)];
  if (!ids.length) return res;
  const cat = categoryOf(n.category);
  const title = n.title.slice(0, 200);
  const people = await dbx
    .select({
      id: schema.users.id,
      email: schema.users.email,
      name: schema.users.displayName,
      phone: schema.users.notificationPhone,
      role: schema.memberships.role,
      permissionsAdded: schema.memberships.permissionsAdded,
      permissionsRemoved: schema.memberships.permissionsRemoved,
    })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(
      and(
        eq(schema.memberships.organizationId, organizationId),
        inArray(schema.users.id, ids),
        isNull(schema.users.disabledAt),
        // Société suspendue ou supprimée : plus personne n'y entre, plus aucune alerte n'en part. Accès arrêté faute d'abonnement :
        // seule la sécurité du compte continue, puisqu'on s'y connecte encore pour s'abonner (C16-158).
        (cat.code === "securite" ? comptesActifs : organisationOuverte)(schema.memberships.organizationId),
        n.stillAt
          ? or(
              eq(schema.memberships.allEstablishments, true),
              sql`exists (select 1 from ${schema.membershipEstablishments} me where me.membership_id = ${schema.memberships.id} and me.establishment_id = ${n.stillAt})`,
            )
          : undefined,
      ),
    );
  if (!people.length) return res;
  // Page refusée à une partie des personnes : elles gardent l'information (IBAN changé, écart ouvert, résumé des achats…), sans un
  // lien qui ouvre « Accès refusé » (C16-249 pour Mon planning, C07-228 pour toutes les pages).
  if (n.href) {
    const parLien = new Map<string | null, string[]>();
    for (const p of people) {
      const lien = lienDeNotification(memberSubject(p), n.href);
      parLien.set(lien, [...(parLien.get(lien) ?? []), p.id]);
    }
    if (parLien.size > 1 || !parLien.has(n.href)) {
      let repeated = 0;
      // Le restaurant se lisait dans le lien : sans lui, l'alerte ne dirait plus lequel.
      const establishmentId = n.establishmentId ?? lieuDuLien(n.href);
      for (const [href, groupe] of parLien) {
        const r = await prevenirEnsemble(dbx, organizationId, groupe, { ...n, href, establishmentId });
        for (const c of ["inApp", "email", "push", "sms"] as const) res[c] += r[c];
        repeated += r.repeated ?? 0;
      }
      return { ...res, ...(repeated ? { repeated } : {}) };
    }
  }
  const place = await placeOf(dbx, organizationId, n);
  const body = cutText([place.name, n.body].filter(Boolean).join(" · "), BODY_MAX);
  const [org] = await dbx
    .select({
      name: schema.organizations.name,
      isDemo: schema.organizations.isDemo,
      modulePacks: schema.organizations.modulePacks,
    })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  // Page retirée d'ALTAIR ou d'un module masqué : la notification part sans lien, au lieu d'ouvrir l'accueil sans explication.
  const path = place.href?.split(/[?#]/)[0];
  const href = path && !pathRemoved(path) && !(org && pathHidden(path, viewOf(org))) ? place.href : null;
  // Module fermé par le restaurant : plus aucune notification de ce sujet (il n'est plus dans « Mes notifications », la
  // personne ne pouvait donc pas la couper, et son lien ramenait à l'accueil).
  if (org && sujetMasque(cat, viewOf(org))) return res;
  const kind = n.kind ?? cat.code;
  const now = new Date();
  // Cloche coupée par la personne : le doublon se reconnaît à la trace de l'envoi, une empreinte du texte et jamais le texte.
  const mark = createHash("sha256")
    .update(`${kind}\n${body}\n${href ?? ""}`)
    .digest("base64url")
    .slice(0, 22);
  const repeated = await dejaPrevenus(dbx, organizationId, people, n, { kind, title, body, href, mark, now });
  const reglages = await reglagesDeLEnvoi(dbx, organizationId, people, n, {
    cat,
    kind,
    href,
    isDemo: org?.isDemo,
    now,
  });
  const base = { organizationId, category: cat.code, title };

  // Écrites ensemble à la fin : publier le planning de 100 personnes faisait 300 écritures l'une après l'autre.
  const notices: (typeof N.$inferInsert)[] = [];
  const deliveries: (typeof D.$inferInsert)[] = [];
  const envoi: Envoi = {
    dbx,
    organizationId,
    orgName: org?.name,
    n,
    cat,
    kind,
    title,
    body,
    href,
    reglages,
    base,
    deliveries,
    res,
  };
  for (const p of people) {
    if (repeated.has(p.id)) res.repeated = (res.repeated ?? 0) + 1;
    else await prevenir(envoi, p, notices, mark);
  }
  for (let k = 0; k < notices.length; k += 500) await dbx.insert(N).values(notices.slice(k, k + 500));
  for (let k = 0; k < deliveries.length; k += 500) await dbx.insert(D).values(deliveries.slice(k, k + 500));
  if (res.push) schedulePushFlush();
  if (res.email) scheduleMailFlush(organizationId);
  return res;
}

type Reglee = {
  kinds: readonly string[];
  title?: string;
  body?: string;
  href?: string;
  serviceDay?: string;
  userIds?: readonly string[];
  /** Rappel de la semaine d'un restaurant : reconnu par sa clé, le titre ne sert qu'aux rappels envoyés sans elle. */
  rappel?: string;
};

/**
 * Demande traitée, retirée ou panne réparée : l'alerte devient « lue » chez tous ceux qui l'avaient reçue (elle reste dans la
 * liste), et son push gardé pour le matin ne part plus. Avant, chaque responsable devait ouvrir la page pour découvrir
 * qu'un collègue avait déjà répondu. `body` : fin du texte (le nom du restaurant peut le précéder).
 */
export function settleNotifications(dbx: DB | Tx, organizationId: string, n: Reglee): Promise<number> {
  return toutOuRien(dbx as DB, (tx) => reglerEnsemble(tx, organizationId, n));
}

async function reglerEnsemble(dbx: DB | Tx, organizationId: string, n: Reglee): Promise<number> {
  if (n.userIds && !n.userIds.length) return 0;
  const done = await dbx
    .update(N)
    // Heure de lecture = heure d'arrivée : repère « réglée sans être lue », qu'une nouvelle demande identique ne doit pas
    // prendre pour un doublon (commande refusée puis renvoyée aussitôt).
    .set({ readAt: sql`${N.createdAt}` })
    .where(
      and(
        eq(N.organizationId, organizationId),
        inArray(N.kind, [...n.kinds]),
        isNull(N.readAt),
        n.title === undefined
          ? undefined
          : n.rappel
            ? sql`coalesce(${rappelDe(sql`${N.id}`)} = ${n.rappel}, ${N.title} = ${n.title.slice(0, 200)})`
            : eq(N.title, n.title.slice(0, 200)),
        n.href === undefined ? undefined : eq(N.href, n.href),
        n.userIds === undefined ? undefined : inArray(N.userId, [...n.userIds]),
        n.serviceDay === undefined ? undefined : serviceDayIs(N.createdAt, n.serviceDay),
        n.body === undefined ? undefined : sql`right(${N.body}, ${n.body.length}::int) = ${n.body}`,
      ),
    )
    .returning({ id: N.id });
  // Personnes qui ont coupé la cloche pour ce sujet (C16-123) : leur téléphone ou leur e-mail gardé pour plus tard s'arrête aussi.
  const same = and(
    eq(D.organizationId, organizationId),
    sql`${D.payload} ->> 'kind' in ${[...n.kinds]}`,
    n.title === undefined ? undefined : eq(D.title, n.title.slice(0, 200)),
    n.href === undefined ? undefined : sql`${D.payload} ->> 'href' = ${n.href}`,
    n.userIds === undefined ? undefined : inArray(D.userId, [...n.userIds]),
    n.serviceDay === undefined ? undefined : serviceDayIs(D.createdAt, n.serviceDay),
  );
  await dropWaiting(
    dbx,
    organizationId,
    and(
      same,
      WITHOUT_NOTICE,
      n.body === undefined
        ? undefined
        : sql`(case when ${D.channel} = 'push' then right(${D.payload} ->> 'body', ${n.body.length}::int) = ${n.body}
            else position(${n.body} in ${schema.emailOutbox.text}) > 0 end)`,
    ),
    "Réglée avant l'envoi.",
  );
  // La même demande renvoyée aussitôt n'est plus un doublon.
  await dbx
    .update(D)
    .set({ payload: sql`${D.payload} - 'mark'` })
    .where(
      and(
        same,
        eq(D.channel, "in_app"),
        eq(D.status, "desactive"),
        gte(D.createdAt, new Date(Date.now() - REPEAT_MS)),
        sql`${D.payload} ->> 'mark' is not null`,
      ),
    );
  return done.length;
}

/**
 * Rappels encore non lus de ce genre, toutes sociétés, pour que leur module dise s'ils valent toujours (C16-129, C16-130) : sa
 * règle est la seule juste, une copie en SQL finirait par en différer.
 */
export async function unreadReminders(dbx: DB | Tx, kind: string, now = new Date()) {
  const rows = await dbx
    .selectDistinct({
      org: N.organizationId,
      title: N.title,
      href: N.href,
      rappel: sql<string | null>`${rappelDe(sql`${N.id}`)}`,
    })
    .from(N)
    .where(and(eq(N.kind, kind), isNull(N.readAt), gte(N.createdAt, new Date(now.getTime() - 60 * 86_400_000))));
  return rows.map((r) => ({ ...r, est: new URLSearchParams(r.href?.split(/[?#]/)[1] ?? "").get("e") }));
}

/** Historique de plus de 180 jours effacé (planificateur). */
export async function purgeOldDeliveries(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  const r = await dbx
    .delete(D)
    .where(lt(D.createdAt, new Date(now.getTime() - 180 * 86_400_000)))
    .returning({ id: D.id });
  return r.length;
}

/** Cloche : notifications de plus d'un an effacées (planificateur), pour qu'elle ne grossisse pas sans fin. */
export async function purgeOldNotifications(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  const r = await dbx
    .delete(N)
    .where(lt(N.createdAt, new Date(now.getTime() - 365 * 86_400_000)))
    .returning({ id: N.id });
  return r.length;
}

/* ──────────────── Historique ──────────────── */

export async function listDeliveries(
  ctx: AccessContext,
  opts: { all?: boolean; channel?: string | null; limit?: number } = {},
  dbx: DB = defaultDb,
) {
  if (opts.all) assertPermission(ctx, TEMPLATE_PERMISSION);
  const conds = [eq(D.organizationId, ctx.organizationId)];
  if (!opts.all) conds.push(eq(D.userId, ctx.userId));
  if (opts.channel && (CHANNEL_CODES as readonly string[]).includes(opts.channel))
    conds.push(eq(D.channel, opts.channel));
  const rows = await dbx
    .select({
      d: D,
      who: schema.users.displayName,
      mailStatus: schema.emailOutbox.status,
      mailError: schema.emailOutbox.lastError,
      mailSentAt: schema.emailOutbox.sentAt,
    })
    .from(D)
    .leftJoin(schema.users, eq(schema.users.id, D.userId))
    .leftJoin(schema.emailOutbox, eq(schema.emailOutbox.id, D.emailOutboxId))
    .where(and(...conds))
    .orderBy(desc(D.createdAt))
    .limit(Math.min(opts.limit ?? 100, 300));
  return rows.map(({ d, who, mailStatus, mailError, mailSentAt }) => {
    // E-mail : l'état réel est celui de la file d'envoi.
    const status =
      d.channel === "email" && d.emailOutboxId && mailStatus
        ? mailStatus === "envoye"
          ? "envoye"
          : mailStatus === "echec"
            ? "echec"
            : "en_attente"
        : d.status;
    return {
      id: d.id,
      createdAt: d.createdAt,
      who: who ?? "—",
      category: categoryOf(d.category).label,
      channel: d.channel,
      status,
      title: d.title,
      target: d.target,
      error: d.channel === "email" && mailError ? mailError : d.error,
      sentAt: d.channel === "email" ? (mailSentAt ?? d.sentAt) : d.sentAt,
    };
  });
}

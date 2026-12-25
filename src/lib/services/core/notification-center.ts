/**
 * Centre de notifications (v0.101) : un seul point d'envoi pour tous les modules.
 * `dispatchNotification` applique les préférences de chaque personne, sujet par sujet et canal par canal :
 * - cloche (notifications dans ALTAIR) ;
 * - e-mail (file d'envoi Gmail existante, `enqueueMailId`) ;
 * - push (Web Push vers les appareils activés, envoyé juste après la transaction puis par le planificateur) ;
 * - SMS (adaptateur de prestataire ; prestataire simulé tant que le porteur n'en a pas choisi : rien n'est envoyé).
 * Chaque envoi laisse une ligne d'historique (`notification_deliveries`), sans le texte complet.
 */
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { serviceDayIs } from "@/lib/db/service-day";
import { serviceDay } from "@/lib/haccp/service-time";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import {
  assertPermission,
  canAccessEstablishment,
  hasPermission,
  memberSubject,
  type AccessContext,
  type Permission,
} from "@/lib/auth/permissions";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import { pathRemoved } from "@/lib/modules/removed";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import {
  CATEGORIES,
  CHANNEL_CODES,
  DEFAULT_TEMPLATES,
  TEMPLATE_LIMITS,
  categoryOf,
  normalizePhone,
  renderFor,
  resolveEnabled,
  unknownVars,
  type Channel,
  type Template,
  type TemplateChannel,
  type TemplateVars,
} from "@/lib/notify/catalog";
import { activeSmsProvider } from "@/lib/notify/sms";
import { generatePushKeys, pushLogTransport, safeEndpoint, sendPush, type PushKeys } from "@/lib/notify/push";
import {
  isNativeEndpoint,
  nativeEndpoint,
  nativePushReady,
  apnsKeyProblem,
  parseNativeEndpoint,
  sendNativePush,
} from "@/lib/notify/native-push";
import { ADDRESS_REFUSED } from "@/lib/mail/refus";
import { privatePushBody, privatePushTitle } from "@/lib/notify/private-push";
import { cutText } from "@/lib/format/couper";
import {
  BODY_MAX,
  FULL_LIST,
  LEAVE_PREF,
  NIGHT_PREF,
  ON_LEAVE,
  NIGHT_OK,
  GROUPED,
  GROUP_OVER,
  GROUP_WAIT_MS,
  NIGHT_SUMMARY_OVER,
  nightSummary,
  pushLevel,
  waitsForReturn,
  pushTag,
  untilMorning,
} from "@/lib/notify/priority";
import { devicesForHref } from "@/lib/notify/devices";
import { linksToCompany, linksToNotice } from "@/lib/notify/company-link";
import { inSeveralCompanies } from "@/lib/services/core/company-mail";
import { dropWaiting, WITHOUT_NOTICE } from "@/lib/services/core/notification-waiting";
import { companyHref } from "@/lib/notify/notification-href";
import { createFlusher } from "@/lib/notify/flusher";
import { STORE_APPS } from "@/lib/pwa/store-apps";
import { withoutTenant } from "@/lib/db/tenant";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import { controleDesAlertes } from "@/lib/services/core/alerte-permise";
import { listUserOrganizations, loadAccessContext, organisationOuverte } from "@/lib/services/core/access";
import {
  deliverOutbox,
  enqueueMailId,
  mailLimitReached,
  teamMailConfig,
  type MailConfig,
} from "@/lib/services/core/mail";
import { aLieu } from "@/lib/format/lieu";
import { DomainError } from "@/lib/errors";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const N = schema.notifications,
  D = schema.notificationDeliveries,
  P = schema.notificationPreferences,
  T = schema.notificationTemplates,
  S = schema.pushSubscriptions,
  O = schema.organizations;

export class NotificationError extends DomainError {}

export interface NotificationInput {
  /** Sujet du catalogue (planning, absences…) ou ancien `kind` (rangé dans son sujet). */
  category: string;
  /** Valeur de `notifications.kind` (par défaut : le sujet). */
  kind?: string;
  title: string;
  body?: string | null;
  href?: string | null;
  /** Restaurant concerné, sinon lu dans le lien (« ?e= ») : nommé dans l'alerte quand la société en a plusieurs. */
  establishmentId?: string | null;
  /**
   * Personne retenue au moment d'une saisie (qui a signalé la panne, qui a demandé le devis) : prévenue seulement si elle a
   * encore accès à ce restaurant. Les listes de `membersWith` sont déjà triées.
   */
  stillAt?: string;
  /** Contenu d'e-mail préparé par le module (sinon : modèle). Un modèle personnalisé par l'organisation l'emporte. */
  /** false : l'e-mail de cette notification part déjà autrement (boîte de l'organisation, liste de destinataires). */
  email?:
    | ((p: { firstName: string; link: string | null; cfg: MailConfig }) => { subject: string; text: string })
    | null
    | false;
  /** Modèle de SMS préparé par le module (variables {{…}} acceptées), sinon le modèle par défaut. Un modèle de l'organisation l'emporte. */
  sms?: string | null;
  /** Ne peut pas attendre la fin de la nuit (horaires changés pour aujourd'hui ou demain matin). */
  nightOk?: boolean;
  /** Compte modifié : l'e-mail part même si ce sujet est coupé, sinon il suffirait de le couper avant de changer le compte. */
  emailToujours?: boolean;
  /** L'action qui prévient a déjà écarté les doublons (alerte sanitaire) : un texte identique annonce un nouvel écart. */
  sansDoublon?: boolean;
  /** Parmi les destinataires, ceux qui la gardent dans la cloche seulement (en congé, un collègue présent est prévenu : `leavePlan`). */
  bellOnly?: readonly string[];
}
export interface DispatchResult {
  inApp: number;
  email: number;
  push: number;
  sms: number;
  /** Personnes qui ont déjà reçu la même il y a moins de dix minutes. */
  repeated?: number;
}
/** Quelqu'un l'a reçue (ou l'avait déjà) : un rappel peut être noté comme fait. Faux si le sujet est coupé par tous. */
export const reachedSomeone = (r: DispatchResult) => r.inApp + r.email + r.push + (r.repeated ?? 0) > 0;

/**
 * La même notification (même personne, même texte, même lien) n'est pas renvoyée dans ce délai. Jamais quand l'e-mail porte un
 * contenu à lui (horaires d'un planning) : deux textes identiques dans la cloche peuvent annoncer deux changements.
 */
const REPEAT_MS = 10 * 60_000;
export { untilMorning };

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const maskPhone = (p: string) => `${p.slice(0, 3)} •• •• ${p.slice(-2)}`;
const appUrlFallback = () =>
  process.env.APP_URL
    ? process.env.APP_URL.replace(/\/$/, "")
    : process.env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(process.env.ALTAIR_DOMAIN)
      ? `https://${process.env.ALTAIR_DOMAIN}`
      : null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** « ?e= » ajouté au lien d'une liste ; la page d'une fiche (adresse finie par son identifiant) sait déjà d'où elle vient. */
function withPlace(href: string, id: string): string {
  const u = new URL(href, "https://altair.invalid");
  if (u.searchParams.has("e") || UUID.test(u.pathname.split("/").pop()!)) return href;
  u.searchParams.set("e", id);
  return `${u.pathname}${u.search}${u.hash}`;
}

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
  const id = n.establishmentId ?? new URLSearchParams(n.href?.split(/[?#]/)[1] ?? "").get("e");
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

/** Parmi ces personnes, celles qui sont absentes toute la journée (congé, maladie) d'après le planning. */
export async function onLeave(
  dbx: DB | Tx,
  organizationId: string,
  people: readonly { id: string }[],
  now = new Date(),
): Promise<Set<string>> {
  const A = schema.planningAbsences,
    E = schema.employees;
  const rows = await dbx
    .select({ userId: E.userId })
    .from(A)
    .innerJoin(E, eq(E.id, A.employeeId))
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.date, new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(now)),
        inArray(A.kind, [...ON_LEAVE]),
        isNull(E.archivedAt),
        inArray(
          E.userId,
          people.map((p) => p.id),
        ),
      ),
    )
    .groupBy(E.userId)
    .having(sql`bool_or(${A.part} = 'journee') or count(distinct ${A.part}) = 2`);
  return new Set(rows.map((r) => r.userId!));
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

/**
 * Envoie une notification à des membres de l'organisation (les autres identifiants sont ignorés), dans la transaction
 * de l'action qui la provoque. Ne lève pas d'erreur pour un canal indisponible : l'historique le dit.
 */
export async function dispatchNotification(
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
    })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(
      and(
        eq(schema.memberships.organizationId, organizationId),
        inArray(schema.users.id, ids),
        isNull(schema.users.disabledAt),
        // Société suspendue ou supprimée : plus personne n'y entre, plus aucune alerte n'en part.
        organisationOuverte(schema.memberships.organizationId),
        n.stillAt
          ? or(
              eq(schema.memberships.allEstablishments, true),
              sql`exists (select 1 from ${schema.membershipEstablishments} me where me.membership_id = ${schema.memberships.id} and me.establishment_id = ${n.stillAt})`,
            )
          : undefined,
      ),
    );
  if (!people.length) return res;
  const place = await placeOf(dbx, organizationId, n);
  // Page retirée d'ALTAIR : la notification part sans lien, au lieu d'ouvrir l'accueil sans explication.
  const href = place.href && !pathRemoved(place.href.split(/[?#]/)[0]!) ? place.href : null;
  const body = cutText([place.name, n.body].filter(Boolean).join(" · "), BODY_MAX);
  const [org] = await dbx
    .select({
      name: schema.organizations.name,
      isDemo: schema.organizations.isDemo,
      modulePacks: schema.organizations.modulePacks,
    })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  // Module fermé par le restaurant : plus aucune notification de ce sujet (il n'est plus dans « Mes notifications », la
  // personne ne pouvait donc pas la couper, et son lien ramenait à l'accueil).
  // Sauf les réservations : un client peut annuler une table déjà prise après la fermeture du module.
  if (org && cat.modules?.length && cat.code !== "reservations") {
    const view = viewOf(org);
    if (!cat.modules.some((m) => moduleVisible(m, view))) return res;
  }
  const kind = n.kind ?? cat.code;
  const now = new Date();
  const repeated = new Set(
    kind === "test" || n.sansDoublon || typeof n.email === "function"
      ? []
      : (
          await dbx
            .select({ userId: N.userId })
            .from(N)
            .where(
              and(
                eq(N.organizationId, organizationId),
                inArray(
                  N.userId,
                  people.map((p) => p.id),
                ),
                eq(N.kind, kind),
                eq(N.title, title),
                body ? eq(N.body, body) : isNull(N.body),
                href ? eq(N.href, href) : isNull(N.href),
                gte(N.createdAt, new Date(now.getTime() - REPEAT_MS)),
                or(isNull(N.readAt), ne(N.readAt, N.createdAt)),
              ),
            )
        ).map((r) => r.userId),
  );
  // Cloche coupée par la personne : le doublon se reconnaît à la trace de l'envoi, une empreinte du texte et jamais le texte.
  const mark = createHash("sha256")
    .update(`${kind}\n${body}\n${href ?? ""}`)
    .digest("base64url")
    .slice(0, 22);
  if (kind !== "test" && !n.sansDoublon && typeof n.email !== "function")
    for (const r of await dbx
      .select({ userId: D.userId })
      .from(D)
      .where(
        and(
          eq(D.organizationId, organizationId),
          inArray(
            D.userId,
            people.map((p) => p.id),
          ),
          eq(D.channel, "in_app"),
          eq(D.status, "desactive"),
          eq(D.title, title),
          gte(D.createdAt, new Date(now.getTime() - REPEAT_MS)),
          sql`${D.payload} ->> 'mark' = ${mark}`,
        ),
      ))
      if (r.userId) repeated.add(r.userId);
  const prefs = await dbx
    .select()
    .from(P)
    .where(
      and(
        eq(P.organizationId, organizationId),
        inArray(P.category, [cat.code, NIGHT_PREF, LEAVE_PREF]),
        inArray(
          P.userId,
          people.map((p) => p.id),
        ),
      ),
    );
  const saved = (u: string, c: Channel) =>
    prefs.find((p) => p.userId === u && p.category === cat.code && p.channel === c)?.enabled;
  const quietNight = (u: string) => prefs.find((p) => p.userId === u && p.category === NIGHT_PREF)?.enabled ?? true;
  const later = n.nightOk ? null : untilMorning(kind, now);
  const grouped = GROUPED.has(kind) ? new Date(now.getTime() + GROUP_WAIT_MS) : null;
  // Attendra le matin si l'envoi, décidé le soir, glisse dans la nuit (nouvel essai, serveur redémarré).
  const quiet = (u: string) => !n.nightOk && !NIGHT_OK.has(kind) && quietNight(u);
  const want = (u: string, c: Channel) => resolveEnabled(cat.code, c, saved(u, c));
  // Personnalisation des modèles retirée (v0.569, demande du porteur du 18/12/2026) : le texte par défaut part toujours ;
  // les modèles déjà enregistrés sont gardés en base mais plus utilisés.
  const tpl = (_c: TemplateChannel): Template | null => null;
  const wantMail = (u: string) => !!n.emailToujours || want(u, "email");
  const mailByCentre = cat.channels.email.mode === "choice" && n.email !== false;
  const needsMail = mailByCentre && people.some((p) => wantMail(p.id));
  const cfg = needsMail ? await teamMailConfig(organizationId, dbx) : null;
  // Démonstration : rien ne part vers un téléphone (cloche seulement).
  const pushUsers = org?.isDemo && !pushLogTransport() ? [] : people.filter((p) => want(p.id, "push")).map((p) => p.id);
  const subs = pushUsers.length
    ? await dbx
        .select({ id: S.id, userId: S.userId, endpoint: S.endpoint, label: S.label })
        .from(S)
        .where(and(eq(S.organizationId, organizationId), inArray(S.userId, pushUsers)))
    : [];
  // Personne en congé : le travail de l'équipe reste dans sa cloche, sans e-mail ni sonnerie, à condition qu'un collègue
  // présent soit prévenu sur son téléphone ou par e-mail. Seule à pouvoir l'être, elle reçoit tout comme d'habitude.
  const leave =
    people.length > 1 && waitsForReturn(cat.code, kind) ? await onLeave(dbx, organizationId, people, now) : null;
  // Une alerte de sécurité et l'essai demandé par la personne tentent toujours l'envoi.
  const refused =
    cfg && !n.emailToujours && kind !== "test" && cat.code !== "securite"
      ? await refusedAddresses(dbx, organizationId, people, now)
      : new Set<string>();
  const reachable = (u: string) => (!!cfg && !refused.has(u) && want(u, "email")) || subs.some((s) => s.userId === u);
  const covered = !!leave?.size && people.some((p) => !leave.has(p.id) && reachable(p.id));
  const resting = (u: string) =>
    want(u, "in_app") &&
    (n.bellOnly?.includes(u) ||
      (covered && leave!.has(u) && (prefs.find((p) => p.userId === u && p.category === LEAVE_PREF)?.enabled ?? true)));

  const sms = activeSmsProvider();
  const base = { organizationId, category: cat.code, title };

  // Rappel répété dans la journée (il redonne chaque fois toute la liste) : un seul e-mail par jour et par restaurant, la suite
  // arrive dans la cloche et sur le téléphone. Une journée HACCP sans saisie envoyait huit e-mails à chaque responsable.
  const onceADay = FULL_LIST.has(kind);
  const E = schema.emailOutbox;
  const mailedToday = new Set(
    cfg && href && onceADay
      ? (
          await dbx
            .select({ userId: D.userId })
            .from(D)
            .innerJoin(E, eq(E.id, D.emailOutboxId))
            .where(
              and(
                eq(D.organizationId, organizationId),
                eq(D.channel, "email"),
                ne(E.status, "echec"),
                serviceDayIs(D.createdAt, serviceDay(now)),
                sql`${D.payload}->>'kind' = ${kind} and ${D.payload}->>'href' = ${href}`,
              ),
            )
        ).map((r) => r.userId)
      : [],
  );

  // Leurs liens d'e-mail ouvrent la société de l'alerte.
  const several = cfg
    ? await inSeveralCompanies(
        dbx,
        people.map((p) => p.id),
      )
    : new Set<string>();

  // Écrites ensemble à la fin : publier le planning de 100 personnes faisait 300 écritures l'une après l'autre.
  const notices: (typeof N.$inferInsert)[] = [];
  const deliveries: (typeof D.$inferInsert)[] = [];
  for (const p of people) {
    let noticeId: string | null = null;
    if (repeated.has(p.id)) {
      res.repeated = (res.repeated ?? 0) + 1;
      continue;
    }
    const sentBefore = res.email + res.push;
    let trace: (typeof deliveries)[number] | null = null;
    const link = href ? `${cfg?.appUrl ?? appUrlFallback() ?? ""}${href}` : null;
    const vars: TemplateVars = {
      prenom: firstName(p.name),
      titre: title,
      message: body,
      lien: link ?? "",
      organisation: org?.name ?? "",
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
      continue;
    }
    // E-mail (seulement si le centre le gère pour ce sujet)
    if (mailByCentre && !mailedToday.has(p.id)) {
      if (!wantMail(p.id)) deliveries.push({ ...base, userId: p.id, channel: "email", status: "desactive" });
      else if (!cfg)
        deliveries.push({
          ...base,
          userId: p.id,
          channel: "email",
          status: "indisponible",
          error:
            "Aucune boîte Gmail connectée (Réglages › Connexions) et boîte ALTAIR indisponible ou limite d'envoi atteinte.",
        });
      else if (refused.has(p.id))
        deliveries.push({ ...base, userId: p.id, channel: "email", status: "echec", error: ADDRESS_REFUSED });
      else {
        const custom = tpl("email");
        const m = custom
          ? (({ subject, body: text }) => ({ subject, text }))(renderFor("email", custom, vars))
          : n.email
            ? n.email({ firstName: firstName(p.name), link, cfg })
            : (({ subject, body: text }) => ({ subject, text }))(
                // Personne de plusieurs sociétés : l'e-mail dit laquelle, comme le téléphone.
                renderFor("email", DEFAULT_TEMPLATES.email, {
                  ...vars,
                  message: several.has(p.id) ? [org?.name, body].filter(Boolean).join(" · ") : body,
                }),
              );
        // La nuit, un e-mail fait sonner le même téléphone : il attend 7 h avec le reste.
        const wait = quietNight(p.id) ? later : null;
        // Ouvrir la page de l'alerte depuis l'e-mail la marque comme lue dans la cloche.
        const said = href && noticeId ? linksToNotice(m.text, cfg.appUrl, href, noticeId) : m.text;
        const text = `${said}\n\n—\nChoisir les e-mails que je reçois : ${cfg.appUrl}/notifications/preferences`;
        const id = await enqueueMailId(
          dbx,
          organizationId,
          {
            kind,
            to: p.email,
            subject: m.subject,
            text: several.has(p.id) ? linksToCompany(text, cfg.appUrl, organizationId) : text,
            alert: !n.email,
            notBefore: wait,
          },
          cfg,
        );
        deliveries.push({
          ...base,
          userId: p.id,
          channel: "email",
          status: id ? "en_attente" : "echec",
          emailOutboxId: id,
          notificationId: noticeId,
          payload:
            onceADay || quiet(p.id)
              ? {
                  body: "",
                  href,
                  kind,
                  ...(quiet(p.id) ? { quiet: true } : {}),
                  ...(quiet(p.id) && n.email ? { own: true } : {}),
                  ...(wait && noticeId ? { night: true } : {}),
                }
              : null,
          error: id ? null : validEmail(p.email) ? "Limite d'envoi d'e-mails atteinte pour les alertes." : BAD_ADDRESS,
        });
        if (id) res.email++;
      }
    }
    // Push : une ligne par appareil, envoyée après la transaction
    if (cat.channels.push.mode !== "none" && cat.channels.push.mode !== "elsewhere" && want(p.id, "push")) {
      const m = renderFor("push", tpl("push") ?? DEFAULT_TEMPLATES.push, vars);
      const mine = subs.filter((x) => x.userId === p.id);
      for (const s of pushLevel(cat.code, kind) === "urgent" ? mine : devicesForHref(mine, href)) {
        const wait = quietNight(p.id) ? later : null;
        deliveries.push({
          ...base,
          userId: p.id,
          channel: "push",
          status: "en_attente",
          notificationId: noticeId,
          pushSubscriptionId: s.id,
          payload: {
            body: m.body || m.subject,
            href,
            kind,
            ...(quiet(p.id) ? { quiet: true } : {}),
            ...(wait ? { night: true } : grouped ? { grouped: true } : {}),
          },
          nextAttemptAt: wait ?? grouped,
          title: (m.subject || title).slice(0, 200),
        });
        res.push++;
      }
    }
    // SMS : prestataire simulé, rien ne part
    if (cat.channels.sms.mode === "choice" && want(p.id, "sms") && p.phone) {
      const m = renderFor("sms", tpl("sms") ?? (n.sms ? { subject: "", body: n.sms } : DEFAULT_TEMPLATES.sms), vars);
      const r = await sms.send(p.phone, m.body);
      deliveries.push({
        ...base,
        userId: p.id,
        channel: "sms",
        status: r.status,
        target: maskPhone(p.phone),
        provider: sms.code,
        error: r.error,
        sentAt: r.status === "echec" ? null : new Date(),
      });
      res.sms++;
    }
    // Rien n'est parti pour cette personne : la même alerte, plus tard, n'est pas un doublon.
    if (trace && res.email + res.push > sentBefore) trace.payload = { body: "", href, kind, mark };
  }
  for (let k = 0; k < notices.length; k += 500) await dbx.insert(N).values(notices.slice(k, k + 500));
  for (let k = 0; k < deliveries.length; k += 500) await dbx.insert(D).values(deliveries.slice(k, k + 500));
  if (res.push) schedulePushFlush();
  if (res.email) scheduleMailFlush(organizationId);
  return res;
}

/**
 * Demande traitée, retirée ou panne réparée : l'alerte devient « lue » chez tous ceux qui l'avaient reçue (elle reste dans la
 * liste), et son push gardé pour le matin ne part plus. Avant, chaque responsable devait ouvrir la page pour découvrir
 * qu'un collègue avait déjà répondu. `body` : fin du texte (le nom du restaurant peut le précéder).
 */
export async function settleNotifications(
  dbx: DB | Tx,
  organizationId: string,
  n: {
    kinds: readonly string[];
    title?: string;
    body?: string;
    href?: string;
    serviceDay?: string;
    userIds?: readonly string[];
  },
): Promise<number> {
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
        n.title === undefined ? undefined : eq(N.title, n.title.slice(0, 200)),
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
    .set({ payload: null })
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
    .selectDistinct({ org: N.organizationId, title: N.title, href: N.href })
    .from(N)
    .where(and(eq(N.kind, kind), isNull(N.readAt), gte(N.createdAt, new Date(now.getTime() - 60 * 86_400_000))));
  return rows.map((r) => ({ ...r, est: new URLSearchParams(r.href?.split(/[?#]/)[1] ?? "").get("e") }));
}

/** Après un refus définitif, l'adresse est laissée tranquille ce temps-là, puis essayée de nouveau. */
const REFUSED_REST_MS = 3 * 86_400_000;

/**
 * Personnes dont l'adresse vient d'être refusée pour de bon (C16-150) : leur écrire quand même à chaque alerte use la limite d'envoi
 * et la réputation de la boîte, pour tous les autres. Une adresse corrigée, ou un e-mail passé depuis, rouvre l'envoi aussitôt.
 */
async function refusedAddresses(
  dbx: DB | Tx,
  organizationId: string,
  people: readonly { id: string; email: string }[],
  now: Date,
): Promise<Set<string>> {
  const E = schema.emailOutbox;
  const key = (email: string) => email.trim().toLowerCase();
  const rows = await dbx
    .selectDistinct({ to: sql<string>`lower(${E.toEmail})` })
    .from(E)
    .where(
      and(
        eq(E.organizationId, organizationId),
        eq(E.status, "echec"),
        eq(E.lastError, ADDRESS_REFUSED),
        gte(E.createdAt, new Date(now.getTime() - REFUSED_REST_MS)),
        inArray(
          sql`lower(${E.toEmail})`,
          people.map((p) => key(p.email)),
        ),
        sql`not exists (select 1 from ${E} later where later.organization_id = ${organizationId} and later.status = 'envoye'
          and lower(later.to_email) = lower(${E.toEmail}) and later.created_at > ${E.createdAt})`,
      ),
    );
  const to = new Set(rows.map((r) => r.to));
  return new Set(people.filter((p) => to.has(key(p.email))).map((p) => p.id));
}

/** Membres actifs ayant un droit (et l'accès à l'établissement, s'il est donné) : destinataires d'une notification d'équipe. */
export async function membersWith(
  dbx: DB | Tx,
  organizationId: string,
  permission: Permission,
  establishmentId?: string | null,
  exceptUserId?: string | null,
): Promise<string[]> {
  const rows = await dbx
    .select({
      u: schema.memberships.userId,
      role: schema.memberships.role,
      permissionsAdded: schema.memberships.permissionsAdded,
      permissionsRemoved: schema.memberships.permissionsRemoved,
    })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.memberships.organizationId, organizationId), isNull(schema.users.disabledAt)));
  const out: string[] = [];
  for (const r of rows) {
    if (r.u === exceptUserId || !hasPermission(memberSubject(r), permission)) continue;
    if (establishmentId) {
      const c = await loadAccessContext(r.u, organizationId, dbx as DB);
      if (!c || !canAccessEstablishment(c, establishmentId)) continue;
    }
    out.push(r.u);
  }
  return out;
}

/* ──────────────── Push : clés, envoi, file ──────────────── */

/** Clés VAPID de la plateforme : créées au premier besoin, clé privée chiffrée. null sans clé de chiffrement. */
export async function pushKeys(dbx: DB | Tx = defaultDb): Promise<PushKeys | null> {
  if (!encryptionAvailable()) return null;
  const read = async () =>
    (
      await dbx
        .select({ pub: schema.platformSettings.vapidPublicKey, priv: schema.platformSettings.vapidPrivateEnc })
        .from(schema.platformSettings)
        .where(eq(schema.platformSettings.id, 1))
    )[0];
  let row = await read();
  if (!row?.pub || !row.priv) {
    const k = generatePushKeys();
    await dbx.insert(schema.platformSettings).values({ id: 1 }).onConflictDoNothing();
    // Deux créations simultanées : seule la première est gardée (condition « encore vide »).
    await dbx
      .update(schema.platformSettings)
      .set({ vapidPublicKey: k.publicKey, vapidPrivateEnc: seal(k.privateKey) })
      .where(and(eq(schema.platformSettings.id, 1), isNull(schema.platformSettings.vapidPublicKey)));
    row = await read();
  }
  return row?.pub && row.priv ? { publicKey: row.pub, privateKey: open(row.priv) } : null;
}

export const PUSH_RETRY_MIN = [1, 5, 30] as const;
const TEST_TITLE = "Notification d'essai";
const BAD_ADDRESS = "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).";
const validEmail = (email: string) => z.string().email().safeParse(email.trim()).success;
const PUSH_MAX_ATTEMPTS = PUSH_RETRY_MIN.length + 1;
/** Une notification push non partie après 24 h n'a plus d'intérêt (durée de vie donnée au service de notification). */
const PUSH_EXPIRY_MS = 24 * 3600_000;

const vapidSubject = () => {
  const u = appUrlFallback();
  return u?.startsWith("https://") ? u : "mailto:notifications@altair.invalid";
};

const PUSH_BATCH = 50;
const PUSH_PARALLEL = 10;
const PUSH_ROUNDS = 40;

/** Membre actif de la société, ou tablette encore reliée (elle n'a pas d'accès de membre). */
async function stillReachable(dbx: DB, organizationId: string, userId: string): Promise<boolean> {
  const M = schema.memberships,
    U = schema.users,
    T = schema.tabletDevices;
  const [member] = await dbx
    .select({ id: M.id })
    .from(M)
    .innerJoin(U, eq(U.id, M.userId))
    .where(
      and(
        eq(M.organizationId, organizationId),
        eq(M.userId, userId),
        isNull(U.disabledAt),
        organisationOuverte(M.organizationId),
      ),
    )
    .limit(1);
  if (member) return true;
  const [tablet] = await dbx
    .select({ id: T.id })
    .from(T)
    .where(
      and(
        eq(T.organizationId, organizationId),
        eq(T.serviceUserId, userId),
        isNull(T.revokedAt),
        organisationOuverte(T.organizationId),
      ),
    )
    .limit(1);
  return !!tablet;
}

/** Un push réservé : envoi, puis résultat écrit (parti, refusé pour de bon, ou nouvel essai plus tard). */
async function deliverOnePush(
  dbx: DB,
  d: typeof D.$inferSelect,
  s: typeof S.$inferSelect | null,
  readAt: Date | null,
  keys: PushKeys | null,
  now: Date,
): Promise<"envoye" | "echec" | "plus_tard" | "deja_lue"> {
  // Nouvel essai ou envoi retardé par une panne : ce qui a été lu ou réglé entre-temps ne sonne plus. Sauf la sécurité du
  // compte : quelqu'un d'autre a pu la lire avec le mot de passe volé.
  if (readAt && d.payload?.kind !== "test" && d.category !== "securite") {
    await dbx
      .update(D)
      .set({ status: "desactive", error: "Déjà lue dans ALTAIR avant l'envoi.", payload: null, nextAttemptAt: null })
      .where(eq(D.id, d.id));
    return "deja_lue";
  }
  if (!s || !d.payload) {
    await dbx
      .update(D)
      .set({ status: "echec", error: "Appareil retiré avant l'envoi.", payload: null, nextAttemptAt: null })
      .where(eq(D.id, d.id));
    return "echec";
  }
  // Téléphone partagé passé à un autre compte entre-temps (un push de nuit attend jusqu'à 8 h) : rien de l'ancien ne s'y affiche.
  if (s.userId !== d.userId || s.organizationId !== d.organizationId) {
    await dbx
      .update(D)
      .set({ status: "echec", error: "Appareil passé à un autre compte.", payload: null, nextAttemptAt: null })
      .where(eq(D.id, d.id));
    return "echec";
  }
  // Décidé en soirée, mais son envoi a glissé dans la nuit : 7 h, comme une alerte née la nuit.
  const morning = d.payload.quiet ? untilMorning(d.payload.kind ?? "", now) : null;
  if (morning) {
    await dbx
      .update(D)
      .set({ attempts: 0, nextAttemptAt: morning, payload: { ...d.payload, night: true } })
      .where(eq(D.id, d.id));
    return "plus_tard";
  }
  // Accès retiré ou réduit, ou compte fermé entre-temps (alerte de nuit gardée jusqu'à 8 h) : plus rien de la société n'arrive.
  if (!(await stillReachable(dbx, d.organizationId, s.userId)) || !(await controleDesAlertes(dbx)(d))) {
    await dbx
      .update(D)
      .set({ status: "echec", error: "Accès retiré avant l'envoi.", payload: null, nextAttemptAt: null })
      .where(eq(D.id, d.id));
    return "echec";
  }
  // Appareil rattaché à plusieurs sociétés : dire laquelle, et y ouvrir la page (la dernière ouverte peut être une autre).
  const [n] = await dbx
    .select({
      n: sql<number>`count(*)::int`,
      name: sql<string>`max(${O.name}) filter (where ${O.id} = ${s.organizationId})`,
    })
    .from(S)
    .innerJoin(O, eq(O.id, S.organizationId))
    .where(eq(S.endpoint, s.endpoint));
  const many = !!n && n.n > 1;
  // Écrit ici, pas à la mise en file : la file se règle en comparant le texte complet, et l'étiquette en dépend.
  const body = privatePushBody(d.payload.kind, d.payload.body);
  const message = {
    title: privatePushTitle(d.payload.kind, d.title),
    body: many ? `${n.name}${body ? ` · ${body}` : ""}` : body,
    href: many ? companyHref(s.organizationId, d.payload.href) : d.payload.href,
    tag: pushTag(
      d.category,
      d.title,
      many ? `${s.organizationId}${d.payload.href ?? ""}` : d.payload.href,
      d.payload.body,
      d.payload.kind,
    ),
    category: d.category,
    level: pushLevel(d.category, d.payload.kind),
    ...(d.notificationId ? { notice: d.notificationId } : {}),
  };
  const isNative = isNativeEndpoint(s.endpoint);
  const native = isNative ? parseNativeEndpoint(s.endpoint) : null;
  if (!isNative && !keys) return "plus_tard"; // Web Push sans clé de chiffrement : reste en attente (abandonné après 24 h).
  const out = isNative
    ? native
      ? await sendNativePush(native, message, pushLogTransport())
      : { ok: false as const, gone: true, error: "Adresse d'appareil illisible." }
    : await sendPush({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, message, keys!, vapidSubject());
  const attempts = d.attempts + 1;
  if (out.ok) {
    await dbx
      .update(D)
      .set({ status: "envoye", attempts, sentAt: new Date(), payload: null, error: null, nextAttemptAt: null })
      .where(eq(D.id, d.id));
    await dbx.update(S).set({ lastSuccessAt: new Date() }).where(eq(S.id, s.id));
    return "envoye";
  }
  if (out.gone || attempts >= PUSH_MAX_ATTEMPTS) {
    await dbx
      .update(D)
      .set({
        status: "echec",
        attempts,
        error: out.error,
        // L'appareil est retiré : son nom reste ici, pour que les réglages disent lequel ne reçoit plus rien, et son
        // identifiant, pour que ce navigateur puisse prendre un abonnement neuf (pushNeedsRenewal).
        payload: out.gone ? { body: "", href: null, device: s.id } : null,
        nextAttemptAt: null,
        ...(out.gone ? { target: s.label } : {}),
      })
      .where(eq(D.id, d.id));
    if (out.gone) await dbx.delete(S).where(eq(S.id, s.id));
    return "echec";
  }
  await dbx
    .update(D)
    .set({
      attempts,
      error: out.error,
      nextAttemptAt: new Date(now.getTime() + (PUSH_RETRY_MIN[attempts - 1] ?? 30) * 60_000),
    })
    .where(eq(D.id, d.id));
  return "plus_tard";
}

/**
 * Au matin, avant l'envoi des push gardés la nuit : ceux déjà lus dans ALTAIR ne sonnent plus, et au-delà de trois sur un
 * même appareil, un seul les résume. Tous restent dans la cloche. Même règle, au-delà de deux, pour les rappels de la journée
 * partis dans la même passe (C16-120) : le premier arrivé à son heure emmène les autres.
 */
async function groupPush(dbx: DB, now: Date, mode: "night" | "grouped") {
  const day = mode === "grouped";
  await dbx.transaction(async (tx) => {
    const rows = await tx
      .select({ d: D, readAt: N.readAt })
      .from(D)
      .leftJoin(N, eq(N.id, D.notificationId))
      .where(
        and(
          eq(D.channel, "push"),
          eq(D.status, "en_attente"),
          eq(D.attempts, 0),
          lte(D.nextAttemptAt, day ? new Date(now.getTime() + GROUP_WAIT_MS) : now),
          sql`${D.payload} ->> ${mode} = 'true'`,
        ),
      )
      .orderBy(asc(D.createdAt))
      .for("update", { of: D, skipLocked: true });
    const drop = (ids: string[], error: string) =>
      ids.length
        ? tx.update(D).set({ status: "desactive", error, payload: null, nextAttemptAt: null }).where(inArray(D.id, ids))
        : null;
    await drop(
      rows.filter((r) => r.readAt).map((r) => r.d.id),
      "Déjà lue dans ALTAIR avant l'envoi.",
    );
    // Avant le résumé : il reprend les titres.
    const permise = controleDesAlertes(tx as unknown as DB);
    const refused = new Set<string>();
    for (const { d, readAt } of rows) if (!readAt && !(await permise(d))) refused.add(d.id);
    await drop([...refused], "Accès retiré avant l'envoi.");
    const byDevice = new Map<string, (typeof D.$inferSelect)[]>();
    for (const { d, readAt } of rows)
      if (!readAt && !refused.has(d.id) && d.pushSubscriptionId)
        byDevice.set(d.pushSubscriptionId, [...(byDevice.get(d.pushSubscriptionId) ?? []), d]);
    for (const list of byDevice.values()) {
      if (list.length <= (day ? GROUP_OVER : NIGHT_SUMMARY_OVER)) continue;
      if (!list.some((d) => d.nextAttemptAt! <= now)) continue;
      const s = nightSummary(
        list.map((d) => ({ title: privatePushTitle(d.payload?.kind, d.title), href: d.payload?.href ?? null })),
        day ? "rappels à voir" : undefined,
      );
      // La ligne gardée porte le sujet le plus important : un résumé où tout est « discret » reste sans bruit.
      const keep = list.find((d) => pushLevel(d.category, d.payload?.kind) !== "discret") ?? list[0]!;
      await tx
        .update(D)
        .set({
          title: s.title,
          payload: { body: s.body, href: s.href, kind: day ? "resume_rappels" : "resume_nuit" },
          notificationId: null,
          nextAttemptAt: now,
        })
        .where(eq(D.id, keep.id));
      await drop(
        list.filter((d) => d !== keep).map((d) => d.id),
        day ? "Réunie avec les autres rappels du jour." : "Regroupée dans le résumé du matin.",
      );
    }
  });
}

/** Envoie les push en attente (toutes organisations). Ne lève jamais d'erreur. Réservation des lignes comme la file d'e-mails. */
export async function deliverPendingPush(
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<{ sent: number; failed: number }> {
  let sent = 0,
    failed = 0;
  try {
    // Trop vieilles : abandonnées.
    await dbx
      .update(D)
      .set({ status: "echec", error: "Non envoyée sous 24 h.", payload: null })
      .where(
        and(
          eq(D.channel, "push"),
          eq(D.status, "en_attente"),
          lt(D.createdAt, new Date(now.getTime() - PUSH_EXPIRY_MS)),
        ),
      );
    await groupPush(dbx, now, "night");
    await groupPush(dbx, now, "grouped");
    // Clés VAPID : seulement pour le Web Push (navigateurs) ; les applications des stores ont leurs propres clés (v0.414).
    const keys = await pushKeys(dbx);
    // Par paquets, 10 envois à la fois : l'un après l'autre, 200 envois dépassaient la réservation de 2 minutes, et la
    // passe suivante renvoyait les mêmes notifications (audit 360°, chantier 16).
    for (let round = 0; round < PUSH_ROUNDS; round++) {
      const lease = new Date(Date.now() + 2 * 60_000);
      const rows = await dbx.transaction(async (tx) => {
        const r = await tx
          .select({ d: D, s: S, readAt: N.readAt })
          .from(D)
          .leftJoin(S, eq(S.id, D.pushSubscriptionId))
          .leftJoin(N, eq(N.id, D.notificationId))
          .where(
            and(
              eq(D.channel, "push"),
              eq(D.status, "en_attente"),
              or(isNull(D.nextAttemptAt), lte(D.nextAttemptAt, now)),
            ),
          )
          .orderBy(asc(D.createdAt))
          .limit(PUSH_BATCH)
          .for("update", { of: D, skipLocked: true });
        if (r.length)
          await tx
            .update(D)
            .set({ nextAttemptAt: lease })
            .where(
              inArray(
                D.id,
                r.map((x) => x.d.id),
              ),
            );
        return r;
      });
      const queue = [...rows];
      const worker = async () => {
        for (let x = queue.shift(); x; x = queue.shift()) {
          const out = await deliverOnePush(dbx, x.d, x.s, x.readAt, keys, now);
          if (out === "envoye") sent++;
          else if (out === "echec") failed++;
        }
      };
      await Promise.all(Array.from({ length: Math.min(PUSH_PARALLEL, rows.length) }, worker));
      if (rows.length < PUSH_BATCH) break;
    }
  } catch (e) {
    console.error("[notifications push]", e);
  }
  return { sent, failed };
}

/** Prochain nouvel essai prévu dans la demi-heure (échec passager), en millisecondes ; null : aucun. */
async function nextPushRetryMs(dbx: DB = defaultDb): Promise<number | null> {
  const [r] = await dbx
    .select({ at: sql<string | null>`min(${D.nextAttemptAt})` })
    .from(D)
    .where(and(eq(D.channel, "push"), eq(D.status, "en_attente"), gte(D.nextAttemptAt, new Date())));
  return soon(r?.at);
}

/** Délai jusqu'à cette heure si elle tombe dans la demi-heure. */
function soon(at: string | null | undefined): number | null {
  const ms = at ? new Date(at).getTime() - Date.now() : null;
  return ms !== null && ms < 35 * 60_000 ? Math.max(1000, ms + 1000) : null;
}

const g = globalThis as { __altairPushFlush?: () => void; __altairMailFlush?: Map<string, () => void> };

/**
 * Envoi des push juste après la transaction qui les a créés, sans attendre la passe du planificateur (15 minutes) ; un échec
 * passager est retenté à son heure (1, 5 puis 30 minutes). Hors isolation de la requête (ADR-180) : la file est commune à
 * toutes les organisations.
 */
function schedulePushFlush() {
  if (process.env.ALTAIR_ENV === "test") return;
  g.__altairPushFlush ??= createFlusher({
    first: 2000,
    run: () => withoutTenant(() => deliverPendingPush()),
    next: () => withoutTenant(() => nextPushRetryMs()),
    onError: (e) => console.error("[notifications push]", e),
  });
  g.__altairPushFlush();
}

/**
 * Passe du planificateur : reprend les heures prévues (nouvel essai, 7 h au matin), perdues à chaque redémarrage du serveur.
 * Sans elle, elles attendaient le quart d'heure suivant (C16-140).
 */
export const resumePushFlush = schedulePushFlush;

/** Prochain nouvel essai d'un e-mail de cette société dans la demi-heure, en millisecondes ; null : aucun. */
export async function nextMailRetryMs(organizationId: string, dbx: DB = defaultDb): Promise<number | null> {
  const E = schema.emailOutbox;
  const [r] = await dbx
    .select({ at: sql<string | null>`min(${E.nextAttemptAt})` })
    .from(E)
    .where(and(eq(E.organizationId, organizationId), eq(E.status, "en_attente"), gte(E.nextAttemptAt, new Date())));
  return soon(r?.at);
}

/** E-mails de notification envoyés juste après, comme les push : une alerte de température attendait jusqu'à 15 minutes. */
function scheduleMailFlush(organizationId: string) {
  if (process.env.ALTAIR_ENV === "test") return;
  const all = (g.__altairMailFlush ??= new Map());
  let flush = all.get(organizationId);
  if (!flush) {
    flush = createFlusher({
      first: 3000,
      run: () =>
        withoutTenant(async () => {
          for (let i = 0; i < 10; i++) if ((await deliverOutbox(organizationId)).sent < 50) break;
        }),
      next: () => withoutTenant(() => nextMailRetryMs(organizationId)),
      onError: (e) => console.error("[notifications e-mail]", e),
    });
    all.set(organizationId, flush);
  }
  flush();
}

/**
 * AP2-11 (audit applis, v0.776) : alerte poussée aussi vers les tablettes et téléphones HACCP appairés de l'établissement
 * (sans compte : jeton rangé sous le compte technique de l'appareil, voir saveTabletPushAction). Seulement les jetons
 * enregistrés depuis le dernier appairage : un ancien téléphone ré-appairé ailleurs ne reçoit plus rien. Rien en
 * démonstration (comme les comptes).
 */
export async function pushToHaccpTablets(
  dbx: DB | Tx,
  organizationId: string,
  establishmentId: string,
  n: { title: string; body?: string | null; href?: string | null; category?: string; kind?: string },
): Promise<number> {
  const T = schema.tabletDevices;
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  if (!org || (org.isDemo && !pushLogTransport())) return 0;
  const rows = await dbx
    .select({ id: S.id, userId: S.userId })
    .from(S)
    .innerJoin(T, eq(T.serviceUserId, S.userId))
    .where(
      and(
        eq(S.organizationId, organizationId),
        eq(T.organizationId, organizationId),
        eq(T.establishmentId, establishmentId),
        eq(T.mode, "haccp"),
        isNotNull(T.pairedAt),
        isNull(T.revokedAt),
        gte(S.createdAt, T.pairedAt),
      ),
    );
  const title = n.title.slice(0, 200);
  for (const r of rows)
    await dbx.insert(D).values({
      organizationId,
      category: n.category ?? "hygiene",
      title,
      userId: r.userId,
      channel: "push",
      status: "en_attente",
      pushSubscriptionId: r.id,
      payload: { body: cutText(n.body ?? "", TEMPLATE_LIMITS.push.body), href: n.href ?? null, kind: n.kind },
    });
  if (rows.length) schedulePushFlush();
  return rows.length;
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

/* ──────────────── Préférences (chaque personne pour elle-même) ──────────────── */

/** Un appareil retiré est signalé deux semaines dans les réglages de la personne. */
const LOST_DEVICE_DAYS = 14;

export async function getPreferences(ctx: AccessContext, dbx: DB = defaultDb) {
  const [prefs, [me], subs, cfg, mailLimit, [lastMail], gone, [staffFile]] = await Promise.all([
    dbx
      .select()
      .from(P)
      .where(and(eq(P.organizationId, ctx.organizationId), eq(P.userId, ctx.userId))),
    dbx
      .select({ phone: schema.users.notificationPhone, email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, ctx.userId)),
    dbx
      .select({
        id: S.id,
        label: S.label,
        createdAt: S.createdAt,
        lastSuccessAt: S.lastSuccessAt,
        endpoint: S.endpoint,
      })
      .from(S)
      .where(and(eq(S.organizationId, ctx.organizationId), eq(S.userId, ctx.userId)))
      .orderBy(asc(S.createdAt)),
    // Même règle que l'envoi : boîte du restaurant, sinon boîte ALTAIR de secours. La page disait « aucune boîte connectée »
    // alors que les e-mails partaient par la boîte ALTAIR.
    teamMailConfig(ctx.organizationId, dbx),
    mailLimitReached(ctx.organizationId, dbx),
    // Dernier e-mail de notification parti ou refusé depuis 7 jours, pour cette personne : un refus suivi d'un envoi réussi
    // ne se montre plus. Une adresse mal écrite n'entre jamais dans la file : la ligne d'envoi le dit seule.
    dbx
      .select({
        title: D.title,
        at: D.createdAt,
        to: schema.emailOutbox.toEmail,
        failed: sql<boolean>`${schema.emailOutbox.status} IS DISTINCT FROM 'envoye'`,
        reason: sql<string | null>`coalesce(${schema.emailOutbox.lastError}, ${D.error})`,
      })
      .from(D)
      .leftJoin(schema.emailOutbox, eq(schema.emailOutbox.id, D.emailOutboxId))
      .where(
        and(
          eq(D.organizationId, ctx.organizationId),
          eq(D.userId, ctx.userId),
          eq(D.channel, "email"),
          or(inArray(schema.emailOutbox.status, ["echec", "envoye"]), eq(D.error, BAD_ADDRESS)),
          gte(D.createdAt, new Date(Date.now() - 7 * 86_400_000)),
        ),
      )
      .orderBy(desc(D.createdAt))
      .limit(1),
    // Appareils retirés parce qu'ils ne répondent plus (application désinstallée, notifications coupées).
    dbx
      .selectDistinctOn([D.target], { label: D.target, at: D.createdAt })
      .from(D)
      .where(
        and(
          eq(D.organizationId, ctx.organizationId),
          eq(D.userId, ctx.userId),
          eq(D.channel, "push"),
          eq(D.status, "echec"),
          isNotNull(D.target),
          gte(D.createdAt, new Date(Date.now() - LOST_DEVICE_DAYS * 86_400_000)),
        ),
      )
      .orderBy(D.target, desc(D.createdAt)),
    dbx
      .select({ id: schema.employees.id })
      .from(schema.employees)
      .where(
        and(
          eq(schema.employees.organizationId, ctx.organizationId),
          eq(schema.employees.userId, ctx.userId),
          isNull(schema.employees.archivedAt),
        ),
      )
      .limit(1),
  ]);
  const sms = activeSmsProvider();
  // Lot 3 de l'audit Achats (A-19) : pour chaque appareil, le dernier refus d'envoi plus récent que le dernier envoi réussi
  // (jeton périmé, clé absente…), pour voir d'un coup d'œil si le téléphone reçoit vraiment.
  const errors = subs.length
    ? await dbx
        .selectDistinctOn([D.pushSubscriptionId], { sub: D.pushSubscriptionId, error: D.error, at: D.createdAt })
        .from(D)
        .where(
          and(
            eq(D.organizationId, ctx.organizationId),
            eq(D.channel, "push"),
            inArray(
              D.pushSubscriptionId,
              subs.map((x) => x.id),
            ),
            isNotNull(D.error),
            // Retenue exprès (déjà lue, supprimée, résumée au matin) : ce n'est pas un refus de l'appareil.
            ne(D.status, "desactive"),
          ),
        )
        .orderBy(D.pushSubscriptionId, desc(D.createdAt))
    : [];
  // Refus d'une adresse changée depuis : réglé.
  const badAddress = lastMail?.reason === ADDRESS_REFUSED || lastMail?.reason === BAD_ADDRESS;
  const sameAddress = lastMail?.to
    ? lastMail.to.trim().toLowerCase() === me?.email.trim().toLowerCase()
    : !validEmail(me?.email ?? "");
  const mailFailure =
    lastMail?.failed && (!badAddress || sameAddress)
      ? { title: lastMail.title, at: lastMail.at, address: badAddress ? (me?.email ?? null) : null }
      : null;
  const ready = nativePushReady();
  const deviceIssue = (d: (typeof subs)[number]): string | null => {
    const target = isNativeEndpoint(d.endpoint) ? parseNativeEndpoint(d.endpoint) : null;
    if (target?.kind === "fcm" && !ready.android) return "Clé d'envoi Android (Firebase) absente du serveur.";
    if (target?.kind === "apns" && !ready.ios) return apnsKeyProblem() ?? "Clé d'envoi Apple absente du serveur.";
    const e = errors.find((x) => x.sub === d.id);
    if (e && (!d.lastSuccessAt || e.at > d.lastSuccessAt)) return `Dernier envoi refusé : ${e.error}`;
    return null;
  };
  return {
    categories: CATEGORIES.map((c) => ({
      code: c.code,
      label: c.label,
      description: c.description,
      modules: c.modules,
      needs: c.needs,
      retired: c.retired,
      channels: CHANNEL_CODES.map((ch) => {
        const rule = c.channels[ch];
        const s = prefs.find((p) => p.category === c.code && p.channel === ch)?.enabled;
        return {
          channel: ch,
          mode: rule.mode,
          enabled: resolveEnabled(c.code, ch, s),
          where: rule.mode === "elsewhere" ? rule.where : null,
          href: rule.mode === "elsewhere" ? rule.href : null,
        };
      }),
    })),
    phone: me?.phone ?? null,
    devices: subs.map(({ endpoint, ...d }) => ({
      ...d,
      issue: deviceIssue({ endpoint, ...d }),
      endpointHint: isNativeEndpoint(endpoint) ? "application des stores" : new URL(endpoint).hostname,
    })),
    mailActive: !!cfg,
    mailLimit,
    mailFailure,
    // Un appareil du même nom est en place : application réinstallée ou abonnement changé, l'ancien peut s'éteindre après.
    lostDevices: gone.filter((g) => !subs.some((d) => d.label === g.label)).map((g) => ({ label: g.label!, at: g.at })),
    quietNight: prefs.find((p) => p.category === NIGHT_PREF && p.channel === "push")?.enabled ?? true,
    /** null : pas de fiche salarié, donc aucun congé connu. */
    quietLeave: staffFile
      ? (prefs.find((p) => p.category === LEAVE_PREF && p.channel === "push")?.enabled ?? true)
      : null,
    pushAvailable: encryptionAvailable(),
    sms: { provider: sms.label, real: sms.real },
  };
}

const prefSchema = z.object({
  category: z.string().max(40),
  channel: z.enum(["in_app", "email", "push", "sms"]),
  enabled: z.boolean(),
});

export async function setPreference(ctx: AccessContext, input: z.input<typeof prefSchema>, dbx: DB = defaultDb) {
  const v = prefSchema.parse(input);
  const quiet = [NIGHT_PREF, LEAVE_PREF].includes(v.category) && v.channel === "push";
  const cat = CATEGORIES.find((c) => c.code === v.category);
  if (!cat && !quiet) throw new NotificationError("Sujet inconnu.");
  if (cat && cat.channels[v.channel].mode !== "choice")
    throw new NotificationError("Ce canal ne se règle pas ici pour ce sujet.");
  await dbx.transaction(async (tx) => {
    await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        category: v.category,
        channel: v.channel,
        enabled: v.enabled,
      })
      .onConflictDoUpdate({
        target: [P.organizationId, P.userId, P.category, P.channel],
        set: { enabled: v.enabled, updatedAt: new Date() },
      });
    // Sujet coupé pendant qu'un envoi attend le matin ou les autres rappels (C16-124) : il ne part plus.
    if (cat && !v.enabled && cat.code !== "securite" && (v.channel === "push" || v.channel === "email"))
      await dropWaiting(
        tx,
        ctx.organizationId,
        and(eq(D.userId, ctx.userId), eq(D.category, cat.code), eq(D.channel, v.channel)),
        "Sujet coupé avant l'envoi.",
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.preference",
      entityType: "user",
      entityId: ctx.userId,
      after: v,
    });
  });
}

export async function setNotificationPhone(ctx: AccessContext, raw: string, dbx: DB = defaultDb) {
  const trimmed = raw.trim();
  const phone = trimmed ? normalizePhone(trimmed) : null;
  if (trimmed && !phone)
    throw new NotificationError("Numéro invalide : écrivez-le au format 06 12 34 56 78 ou +33 6 12 34 56 78.");
  await dbx.transaction(async (tx) => {
    await tx.update(schema.users).set({ notificationPhone: phone }).where(eq(schema.users.id, ctx.userId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.phone",
      entityType: "user",
      entityId: ctx.userId,
      after: { set: !!phone },
    });
  });
  return phone;
}

/* ──────────────── Appareils (push) ──────────────── */

const b64url = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+=*$/);
export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: b64url(80, 100), auth: b64url(16, 32) }),
  label: z.string().trim().max(60).optional(),
});

/**
 * Appareil passé à une autre personne (audit ChatGPT SEC-08) : l'isolation empêche de toucher les lignes des autres sociétés ;
 * ce traitement de plateforme, limité à CETTE adresse, retire celles des autres comptes (trace dans leur société). Les
 * lignes de la même personne dans ses autres sociétés restent : son téléphone reçoit les alertes de toutes (K-901).
 */
async function releaseFromOthers(ctx: AccessContext, endpoint: string, dbx: DB) {
  await withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const gone = await tx
        .delete(S)
        .where(and(eq(S.endpoint, endpoint), ne(S.organizationId, ctx.organizationId), ne(S.userId, ctx.userId)))
        .returning({ id: S.id, organizationId: S.organizationId, userId: S.userId });
      for (const x of gone)
        await writeAudit(tx, {
          organizationId: x.organizationId,
          userId: x.userId,
          action: "notification.device_remove",
          entityType: "push_subscription",
          entityId: x.id,
          after: { reason: "appareil relié à un autre compte" },
        });
    }),
  );
}

/**
 * Même appareil dans les autres sociétés de la personne (K-901) : avant, seule la dernière société ouverte l'atteignait.
 * Seulement les sociétés dont elle est membre, relues en base ; une transaction par société, pour ne tenir qu'un journal.
 */
async function attachToMyCompanies(
  ctx: AccessContext,
  d: { endpoint: string; p256dh: string; auth: string; label: string },
  dbx: DB,
) {
  await withoutTenant(async () => {
    const orgs = (await listUserOrganizations(ctx.userId, dbx)).filter((o) => o.id !== ctx.organizationId);
    if (!orgs.length) return;
    const known = await dbx
      .select({ o: S.organizationId, p256dh: S.p256dh, auth: S.auth })
      .from(S)
      .where(and(eq(S.endpoint, d.endpoint), eq(S.userId, ctx.userId)));
    for (const o of orgs) {
      const k = known.find((x) => x.o === o.id);
      if (k && k.p256dh === d.p256dh && k.auth === d.auth) continue;
      await dbx.transaction(async (tx) => {
        const [row] = await tx
          .insert(S)
          .values({ organizationId: o.id, userId: ctx.userId, ...d })
          .onConflictDoUpdate({
            target: [S.organizationId, S.endpoint],
            set: { p256dh: d.p256dh, auth: d.auth, label: d.label },
            setWhere: eq(S.userId, ctx.userId),
          })
          .returning({ id: S.id });
        if (row && !k)
          await writeAudit(tx, {
            organizationId: o.id,
            userId: ctx.userId,
            action: "notification.device_add",
            entityType: "push_subscription",
            entityId: row.id,
            after: { label: d.label },
          });
      });
    }
  });
}

export async function savePushSubscription(
  ctx: AccessContext,
  input: z.input<typeof pushSubscriptionSchema>,
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new NotificationError(m));
  const v = pushSubscriptionSchema.parse(input);
  if (!safeEndpoint(v.endpoint)) throw new NotificationError("Adresse de notification refusée.");
  const label = v.label || "Appareil";
  await releaseFromOthers(ctx, v.endpoint, dbx);
  const id = await dbx.transaction(async (tx) => {
    // Même navigateur : l'abonnement passe à la personne connectée (un appareil partagé ne prévient que la dernière).
    const [row] = await tx
      .insert(S)
      .values({
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        endpoint: v.endpoint,
        p256dh: v.keys.p256dh,
        auth: v.keys.auth,
        label,
      })
      .onConflictDoUpdate({
        target: [S.organizationId, S.endpoint],
        set: {
          userId: ctx.userId,
          p256dh: v.keys.p256dh,
          auth: v.keys.auth,
          label,
        },
      })
      .returning({ id: S.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.device_add",
      entityType: "push_subscription",
      entityId: row!.id,
      after: { label },
    });
    return row!.id;
  });
  await attachToMyCompanies(ctx, { endpoint: v.endpoint, ...v.keys, label }, dbx);
  return id;
}

/** Empreinte d'un appareil au journal : son adresse d'envoi est un secret, elle n'y est jamais écrite. */
const deviceMark = (endpoint: string) => createHash("sha256").update(endpoint).digest("base64url").slice(0, 32);
const PASSWORD_MOTIF = "mot_de_passe";

/**
 * Mot de passe changé (téléphone perdu, compte deviné) : les sessions des autres appareils se ferment, leurs notifications
 * aussi (C13-064). Avant, un téléphone volé affichait encore les alertes du restaurant. `keepId` : appareil d'où part le
 * changement, gardé. Un appareil légitime retrouve ses alertes dès que la personne s'y reconnecte (`keepPushDevice`).
 */
export async function forgetPushAfterPassword(userId: string, keepId: string | null, tx: DB): Promise<number> {
  return withoutTenant(async () => {
    const rows = await tx
      .select({ id: S.id, endpoint: S.endpoint, organizationId: S.organizationId, label: S.label })
      .from(S)
      .where(eq(S.userId, userId));
    // Un appareil a une ligne par société de la personne : toutes reconnues par la même adresse.
    const here = rows.find((r) => r.id === keepId)?.endpoint;
    const gone = rows.filter((r) => r.endpoint !== here);
    if (!gone.length) return 0;
    await tx.delete(S).where(
      and(
        eq(S.userId, userId),
        inArray(
          S.id,
          gone.map((r) => r.id),
        ),
      ),
    );
    for (const r of gone)
      await writeAudit(tx, {
        organizationId: r.organizationId,
        userId,
        action: "notification.device_remove",
        entityType: "push_subscription",
        entityId: r.id,
        before: { label: r.label },
        after: { motif: PASSWORD_MOTIF, appareil: deviceMark(r.endpoint) },
      });
    return gone.length;
  });
}

/** Cet appareil était-il celui de la personne, retiré par un changement de mot de passe et par rien d'autre depuis ? */
async function mutedByPassword(ctx: AccessContext, endpoint: string, dbx: DB): Promise<boolean> {
  const A = schema.auditLog;
  const [row] = await dbx
    .select({ motif: sql<string | null>`${A.after}->>'motif'` })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.userId, ctx.userId),
        eq(A.entityType, "push_subscription"),
        eq(A.action, "notification.device_remove"),
        sql`${A.after}->>'appareil' = ${deviceMark(endpoint)}`,
        gte(A.createdAt, new Date(Date.now() - 90 * 86_400_000)),
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(1);
  return row?.motif === PASSWORD_MOTIF;
}

/**
 * Navigateur déjà abonné, à l'ouverture d'ALTAIR. Renvoie son identifiant s'il est enregistré pour cette personne ici ; sinon
 * le remet quand il est déjà le sien dans une autre de ses sociétés, ou quand `mine` (sa propre déconnexion l'a retiré, jamais
 * le bouton « Retirer ») et qu'il n'est rattaché nulle part : jamais pris à une autre personne par une simple visite.
 */
export async function keepPushDevice(
  ctx: AccessContext,
  input: z.input<typeof pushSubscriptionSchema>,
  mine: boolean,
  dbx: DB = defaultDb,
): Promise<string | null> {
  const v = pushSubscriptionSchema.parse(input);
  const rows = await withoutTenant(() =>
    dbx
      .select({ id: S.id, organizationId: S.organizationId, userId: S.userId })
      .from(S)
      .where(eq(S.endpoint, v.endpoint)),
  );
  if (!rows.length)
    return mine || (await mutedByPassword(ctx, v.endpoint, dbx)) ? savePushSubscription(ctx, input, dbx) : null;
  if (rows.some((r) => r.userId !== ctx.userId)) return null;
  // Déjà le sien dans une autre de ses sociétés (rejointe depuis, par exemple) : ajouté ici aussi.
  return rows.find((r) => r.organizationId === ctx.organizationId)?.id ?? savePushSubscription(ctx, input, dbx);
}

/**
 * Appareil d'une application des stores (v0.414, APP-003) : jeton Firebase (Android) ou APNs (iPhone) donné par l'application
 * native. Comme le Web Push : un appareil partagé ne prévient que la dernière personne connectée.
 */
export const nativePushSchema = z.object({
  platform: z.enum(["android", "ios"]),
  token: z.string().trim().min(64).max(4096),
  app: z.string().max(20),
  label: z.string().trim().max(60).optional(),
});

export async function saveNativePushSubscription(
  ctx: AccessContext,
  input: z.input<typeof nativePushSchema>,
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new NotificationError(m));
  const v = nativePushSchema.parse(input);
  const app = STORE_APPS.find((a) => a.code === v.app);
  if (!app) throw new NotificationError("Application inconnue.");
  const endpoint = nativeEndpoint(v.platform, v.token, app.bundleId);
  if (!endpoint) throw new NotificationError("Jeton de notification refusé.");
  const label = v.label || `${app.storeName} sur ${v.platform === "ios" ? "iPhone/iPad" : "Android"}`;
  await releaseFromOthers(ctx, endpoint, dbx);
  const id = await dbx.transaction(async (tx) => {
    const [prev] = await tx
      .select({ userId: S.userId })
      .from(S)
      .where(and(eq(S.organizationId, ctx.organizationId), eq(S.endpoint, endpoint)));
    const [row] = await tx
      .insert(S)
      .values({ organizationId: ctx.organizationId, userId: ctx.userId, endpoint, p256dh: "", auth: "", label })
      .onConflictDoUpdate({
        target: [S.organizationId, S.endpoint],
        set: {
          userId: ctx.userId,
          label,
          // Même tablette appairée à nouveau (C16-105) : le jeton est le même, la ligne gardait sa vieille date et
          // `pushToHaccpTablets`, qui ne sert que les jetons postérieurs à l'appairage, ne lui envoyait plus rien.
          createdAt: sql`CASE WHEN ${S.userId} <> excluded.user_id OR EXISTS (
            SELECT 1 FROM ${schema.tabletDevices} t
            WHERE t.service_user_id = excluded.user_id AND t.paired_at > ${S.createdAt}
          ) THEN now() ELSE ${S.createdAt} END`,
        },
      })
      .returning({ id: S.id });
    // Jeton renvoyé à chaque ouverture de l'application : une trace seulement quand l'appareil change de main.
    if (prev?.userId !== ctx.userId)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "notification.device_add",
        entityType: "push_subscription",
        entityId: row!.id,
        after: { label },
      });
    return row!.id;
  });
  await attachToMyCompanies(ctx, { endpoint, p256dh: "", auth: "", label }, dbx);
  return id;
}

/**
 * Retire un appareil de toutes les sociétés de la personne : « Retirer » veut dire que ce téléphone ne sonne plus. Le numéro
 * de ligne vient de la page ou du témoin de l'appareil ; seules les lignes de cette personne sont touchées.
 */
async function detachDevice(
  p: { id: string; userId: string; organizationId?: string; after?: Record<string, string> },
  dbx: DB,
): Promise<boolean> {
  return withoutTenant(async () => {
    const [d] = await dbx
      .select({ endpoint: S.endpoint })
      .from(S)
      .where(
        and(
          eq(S.id, p.id),
          eq(S.userId, p.userId),
          p.organizationId ? eq(S.organizationId, p.organizationId) : undefined,
        ),
      );
    if (!d) return false;
    const mine = and(eq(S.endpoint, d.endpoint), eq(S.userId, p.userId));
    const rows = await dbx.select({ id: S.id }).from(S).where(mine);
    for (const { id } of rows)
      await dbx.transaction(async (tx) => {
        const [r] = await tx
          .delete(S)
          .where(and(eq(S.id, id), eq(S.userId, p.userId)))
          .returning({ organizationId: S.organizationId, label: S.label });
        if (r)
          await writeAudit(tx, {
            organizationId: r.organizationId,
            userId: p.userId,
            action: "notification.device_remove",
            entityType: "push_subscription",
            entityId: id,
            before: { label: r.label },
            after: { ...p.after, appareil: deviceMark(d.endpoint) },
          });
      });
    return true;
  });
}

export async function removePushSubscription(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  const ok =
    /^[0-9a-f-]{36}$/i.test(id) &&
    (await detachDevice({ id, userId: ctx.userId, organizationId: ctx.organizationId }, dbx));
  if (!ok) throw new NotificationError("Appareil introuvable.", { code: "introuvable" });
}

/**
 * Jeton de notification d'une application des stores oublié à la déconnexion ou à l'appairage du téléphone en tablette
 * (APP-05, v0.539) : le téléphone ne doit plus recevoir les notifications du compte qui l'a quitté. Seule la ligne de ce
 * téléphone (témoin posé à l'enregistrement du jeton) et de cette personne est retirée ; aucune erreur si elle n'existe plus.
 */
export async function forgetNativeDevice(id: string, userId: string, dbx: DB = defaultDb): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f-]{36}$/i.test(userId)) return false;
  return detachDevice({ id, userId, after: { motif: "deconnexion" } }, dbx);
}

/**
 * Ce navigateur a perdu son abonnement sans que la personne le retire : il en a changé seul, ou Google ou Mozilla l'a
 * éteint. `previousId` : appareil enregistré ici la dernière fois (témoin) ; `endpoint` : adresse actuelle, ou null.
 * Jamais vrai après « Retirer » ou une déconnexion (la ligne n'existe plus et rien ne dit qu'elle s'est éteinte).
 */
export async function pushNeedsRenewal(
  ctx: AccessContext,
  previousId: string | null,
  endpoint: string | null,
  dbx: DB = defaultDb,
): Promise<boolean> {
  if (!previousId || !UUID.test(previousId)) return false;
  const [row] = await withoutTenant(() =>
    dbx.select({ userId: S.userId, endpoint: S.endpoint }).from(S).where(eq(S.id, previousId)),
  );
  if (row) return row.userId === ctx.userId && row.endpoint !== endpoint && !isNativeEndpoint(row.endpoint);
  const [lost] = await dbx
    .select({ id: D.id })
    .from(D)
    .where(
      and(
        eq(D.organizationId, ctx.organizationId),
        eq(D.userId, ctx.userId),
        eq(D.channel, "push"),
        eq(D.status, "echec"),
        sql`${D.payload} ->> 'device' = ${previousId}`,
      ),
    )
    .limit(1);
  return !!lost;
}

/** L'abonnement neuf remplace l'ancien de ce navigateur, dans toutes les sociétés de la personne. */
export async function replacePushSubscription(
  ctx: AccessContext,
  input: z.input<typeof pushSubscriptionSchema>,
  previousId: string | null,
  dbx: DB = defaultDb,
): Promise<string> {
  const v = pushSubscriptionSchema.parse(input);
  const replaced = await pushNeedsRenewal(ctx, previousId, v.endpoint, dbx);
  const id = await savePushSubscription(ctx, v, dbx);
  if (replaced)
    await detachDevice({ id: previousId!, userId: ctx.userId, after: { motif: "abonnement renouvelé" } }, dbx);
  return id;
}

/**
 * Notification d'essai envoyée à soi-même sur tous ses canaux activés. Les appareils sont joints tout de suite : l'essai dit
 * lequel a accepté l'envoi, au lieu d'annoncer « arrive dans la minute » à un téléphone qui ne reçoit plus rien.
 */
export async function sendTestNotification(ctx: AccessContext, dbx: DB = defaultDb) {
  const since = new Date();
  const r = await dbx.transaction(async (tx) => {
    const out = await dispatchNotification(tx, ctx.organizationId, [ctx.userId], {
      category: "systeme",
      kind: "test",
      title: TEST_TITLE,
      body: "Si vous lisez ceci, ce canal fonctionne.",
      href: "/notifications/preferences",
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.test",
      entityType: "user",
      entityId: ctx.userId,
      after: out,
    });
    return out;
  });
  const test = and(
    eq(D.organizationId, ctx.organizationId),
    eq(D.userId, ctx.userId),
    eq(D.title, TEST_TITLE),
    gte(D.createdAt, since),
  );
  const [mail] = await dbx
    .select({ error: D.error })
    .from(D)
    .where(and(test, eq(D.channel, "email"), inArray(D.status, ["echec", "indisponible"])))
    .limit(1);
  const devices = r.push ? await withoutTenant(() => deliverTestPush(test, dbx)) : [];
  return { ...r, mailError: mail?.error ?? null, devices };
}

/** Envoi immédiat des push de l'essai ; réservés comme dans la file, pour ne pas sonner deux fois. */
async function deliverTestPush(test: SQL | undefined, dbx: DB) {
  const now = new Date();
  const rows = await dbx
    .update(D)
    .set({ nextAttemptAt: new Date(now.getTime() + 2 * 60_000) })
    .where(and(test, eq(D.channel, "push"), eq(D.status, "en_attente"), isNull(D.nextAttemptAt)))
    .returning();
  const keys = await pushKeys(dbx);
  return Promise.all(
    rows.map(async (d) => {
      const [s] = d.pushSubscriptionId ? await dbx.select().from(S).where(eq(S.id, d.pushSubscriptionId)) : [];
      const out = await deliverOnePush(dbx, d, s ?? null, null, keys, now);
      const [after] = out === "envoye" ? [] : await dbx.select({ error: D.error }).from(D).where(eq(D.id, d.id));
      return { label: s?.label ?? "Appareil", ok: out === "envoye", error: after?.error ?? null };
    }),
  );
}

/* ──────────────── Modèles (organisation) ──────────────── */

const TEMPLATE_PERMISSION = "members.manage" as const;

export async function listTemplates(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, TEMPLATE_PERMISSION);
  const rows = await dbx.select().from(T).where(eq(T.organizationId, ctx.organizationId));
  return CATEGORIES.map((c) => ({
    code: c.code,
    label: c.label,
    channels: (["email", "push", "sms"] as const)
      .filter((ch) => c.channels[ch].mode === "choice" || c.channels[ch].mode === "always")
      .map((ch) => {
        const r = rows.find((x) => x.category === c.code && x.channel === ch);
        return {
          channel: ch,
          custom: !!r,
          subject: r?.subject ?? DEFAULT_TEMPLATES[ch].subject,
          body: r?.body ?? DEFAULT_TEMPLATES[ch].body,
          updatedAt: r?.updatedAt ?? null,
          limits: TEMPLATE_LIMITS[ch],
        };
      }),
  }));
}

const templateSchema = z.object({
  category: z.string().max(40),
  channel: z.enum(["email", "push", "sms"]),
  subject: z.string().max(200).default(""),
  body: z.string().trim().min(1, "Le texte est vide.").max(5000),
});

export async function saveTemplate(ctx: AccessContext, input: z.input<typeof templateSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, TEMPLATE_PERMISSION);
  const v = templateSchema.parse(input);
  await requireAllEstablishments(ctx, dbx);
  if (!CATEGORIES.some((c) => c.code === v.category)) throw new NotificationError("Sujet inconnu.");
  const lim = TEMPLATE_LIMITS[v.channel];
  const subject = lim.subject ? v.subject.trim() : "";
  if (subject.length > lim.subject || v.body.length > lim.body)
    throw new NotificationError(`Texte trop long pour ce canal (${lim.body} caractères au plus).`);
  if (v.channel === "email" && !subject) throw new NotificationError("L'objet de l'e-mail est vide.");
  const bad = unknownVars(`${subject} ${v.body}`);
  if (bad.length) throw new NotificationError(`Variable inconnue : {{${bad[0]}}}.`);
  await dbx.transaction(async (tx) => {
    await tx
      .insert(T)
      .values({
        organizationId: ctx.organizationId,
        category: v.category,
        channel: v.channel,
        subject,
        body: v.body,
        updatedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [T.organizationId, T.category, T.channel],
        set: { subject, body: v.body, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.template_save",
      entityType: "notification_template",
      after: { category: v.category, channel: v.channel },
    });
  });
}

export async function resetTemplate(
  ctx: AccessContext,
  category: string,
  channel: TemplateChannel,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, TEMPLATE_PERMISSION);
  await requireAllEstablishments(ctx, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .delete(T)
      .where(and(eq(T.organizationId, ctx.organizationId), eq(T.category, category), eq(T.channel, channel)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.template_reset",
      entityType: "notification_template",
      after: { category, channel },
    });
  });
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

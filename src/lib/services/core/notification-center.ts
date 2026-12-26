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
import { eq, and, inArray, isNull, sql, or, gte, ne, lt, desc } from "drizzle-orm";
import { serviceDayIs } from "@/lib/db/service-day";
import { serviceDay } from "@/lib/haccp/service-time";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { pathRemoved } from "@/lib/modules/removed";
import { viewOf, moduleVisible } from "@/lib/modules/packs";
import {
  type Channel,
  resolveEnabled,
  categoryOf,
  type TemplateChannel,
  type Template,
  type TemplateVars,
  renderFor,
  DEFAULT_TEMPLATES,
  CHANNEL_CODES,
} from "@/lib/notify/catalog";
import { activeSmsProvider } from "@/lib/notify/sms";
import { pushLogTransport } from "@/lib/notify/push";
import { ADDRESS_REFUSED } from "@/lib/mail/refus";
import { cutText } from "@/lib/format/couper";
import {
  untilMorning,
  NIGHT_PREF,
  ON_LEAVE,
  LEAVE_PREF,
  BODY_MAX,
  GROUPED,
  GROUP_WAIT_MS,
  NIGHT_OK,
  waitsForReturn,
  FULL_LIST,
  pushLevel,
} from "@/lib/notify/priority";
import { devicesForHref } from "@/lib/notify/devices";
import { linksToNotice, linksToCompany } from "@/lib/notify/company-link";
import { inSeveralCompanies } from "@/lib/services/core/company-mail";
import { dropWaiting, WITHOUT_NOTICE } from "@/lib/services/core/notification-waiting";
import { comptesActifs, organisationOuverte } from "@/lib/services/core/access";
import { enqueueMailId, mailLimitReached, teamMailConfig } from "@/lib/services/core/mail";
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
  refusedAddresses,
  appUrlFallback,
  firstName,
  validEmail,
  BAD_ADDRESS,
  MAIL_LIMIT,
  NO_BOX,
  maskPhone,
} from "@/lib/services/core/notification-commun";
import { schedulePushFlush, scheduleMailFlush } from "@/lib/services/core/notification-envois";
import { TEMPLATE_PERMISSION } from "@/lib/services/core/notification-modeles";

/**
 * La même notification (même personne, même texte, même lien) n'est pas renvoyée dans ce délai. Jamais quand l'e-mail porte un
 * contenu à lui (horaires d'un planning) : deux textes identiques dans la cloche peuvent annoncer deux changements.
 */
const REPEAT_MS = 10 * 60_000;
export { untilMorning };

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
  // Mot de passe, IBAN, compte visé : ces e-mails ont une réserve quand la boîte ALTAIR est à sa limite (C16-197).
  const security = cat.code === "securite";
  const cfg = needsMail ? await teamMailConfig(organizationId, dbx, security ? "securite" : "equipe") : null;
  const noBox = !needsMail || cfg ? null : (await mailLimitReached(organizationId, dbx)) ? MAIL_LIMIT : NO_BOX;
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
          error: noBox,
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
            alert: !n.email && !security,
            security,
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
                  ...(n.email ? { own: true } : {}),
                  ...(wait && noticeId ? { night: true } : {}),
                }
              : n.email
                ? { body: "", href, own: true }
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

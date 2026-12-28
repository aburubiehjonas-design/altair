/** Ce que chaque destinataire d'une alerte a choisi, et par où on peut le joindre : lu une fois pour tous. */
import { eq, and, inArray, isNull, sql, ne } from "drizzle-orm";
import { serviceDayIs } from "@/lib/db/service-day";
import { serviceDay } from "@/lib/haccp/service-time";
import { type DB, schema } from "@/lib/db/pool";
import { type Channel, resolveEnabled, categoryOf } from "@/lib/notify/catalog";
import { pushLogTransport } from "@/lib/notify/push";
import {
  untilMorning,
  NIGHT_PREF,
  ON_LEAVE,
  LEAVE_PREF,
  GROUPED,
  GROUP_OVER,
  GROUP_WAIT_MS,
  NIGHT_OK,
  waitsForReturn,
  FULL_LIST,
  PER_PLACE,
} from "@/lib/notify/priority";
import { inSeveralCompanies } from "@/lib/services/core/company-mail";
import { mailLimitReached, teamMailConfig } from "@/lib/services/core/mail";
import {
  type Tx,
  type NotificationInput,
  P,
  S,
  D,
  refusedAddresses,
  MAIL_LIMIT,
  NO_BOX,
} from "@/lib/services/core/notification-commun";

export type Destinataire = { id: string; email: string; name: string; phone: string | null };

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
 * Suite d'un geste (document non signé à temps, commande jamais reçue) : son auteur l'apprend seul, sinon toute l'équipe `team`. Un
 * auteur parti n'en fait plus partie ; en congé, il restait seul prévenu jusqu'à son retour (C16-269).
 */
export async function authorOrTeam(
  dbx: DB | Tx,
  organizationId: string,
  author: string | readonly string[] | null | undefined,
  team: readonly string[],
  now = new Date(),
): Promise<readonly string[]> {
  const authors = team.filter((u) => (typeof author === "string" ? u === author : author?.includes(u)));
  if (!authors.length || team.length === authors.length) return team;
  const away = await onLeave(
    dbx,
    organizationId,
    authors.map((id) => ({ id })),
    now,
  );
  return away.size === authors.length ? team : authors;
}

export async function reglagesDeLEnvoi(
  dbx: DB | Tx,
  organizationId: string,
  people: readonly Destinataire[],
  n: NotificationInput,
  {
    cat,
    kind,
    href,
    isDemo,
    now,
  }: { cat: ReturnType<typeof categoryOf>; kind: string; href: string | null; isDemo?: boolean; now: Date },
) {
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
  // Société de plus de deux restaurants : le même retard y tombe partout à la même heure. Une sonnerie et un e-mail pour tous
  // (C16-353), au lieu d'une par restaurant. Avec un ou deux, rien n'attend.
  const places = schema.establishments;
  const regular = GROUPED.has(kind) || PER_PLACE.has(kind);
  const group = regular && (await dbx.$count(places, eq(places.organizationId, organizationId))) > GROUP_OVER;
  const soon = new Date(now.getTime() + GROUP_WAIT_MS);
  const grouped = GROUPED.has(kind) || group ? soon : null;
  const mailGrouped = group && !n.email ? soon : null;
  // Attendra le matin si l'envoi, décidé le soir, glisse dans la nuit (nouvel essai, serveur redémarré).
  const quiet = (u: string) => !n.nightOk && !NIGHT_OK.has(kind) && quietNight(u);
  const want = (u: string, c: Channel) => resolveEnabled(cat.code, c, saved(u, c));
  const mail = cat.channels.email;
  const mailByCentre = mail.mode === "choice" && !mail.parModule && n.email !== false;
  // Démonstration : rien ne part vers un téléphone (cloche seulement).
  const pushUsers = isDemo && !pushLogTransport() ? [] : people.filter((p) => want(p.id, "push")).map((p) => p.id);
  const subs = pushUsers.length
    ? await dbx
        .select({ id: S.id, userId: S.userId, endpoint: S.endpoint, label: S.label })
        .from(S)
        .where(and(eq(S.organizationId, organizationId), inArray(S.userId, pushUsers)))
    : [];
  const wantMail = (u: string) => {
    if (n.emailToujours) return true;
    const chosen = saved(u, "email");
    if (!n.emailSansTelephone || chosen !== undefined) return want(u, "email");
    // Sonnerie coupée exprès : l'e-mail ne prend sa place que si le sujet en envoie d'origine (la case est cochée à l'écran).
    return !isDemo && (want(u, "push") || want(u, "email")) && !subs.some((s) => s.userId === u);
  };
  const needsMail = mailByCentre && people.some((p) => wantMail(p.id));
  // Mot de passe, IBAN, compte visé : ces e-mails ont une réserve quand la boîte ALTAIR est à sa limite (C16-197).
  const security = cat.code === "securite";
  const cfg = needsMail ? await teamMailConfig(organizationId, dbx, security ? "securite" : "equipe") : null;
  const noBox = !needsMail || cfg ? null : (await mailLimitReached(organizationId, dbx)) ? MAIL_LIMIT : NO_BOX;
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
  return {
    cfg,
    grouped,
    later,
    mailByCentre,
    mailGrouped,
    mailedToday,
    noBox,
    onceADay,
    quiet,
    quietNight,
    refused,
    resting,
    security,
    several,
    subs,
    want,
    wantMail,
  };
}
export type Reglages = Awaited<ReturnType<typeof reglagesDeLEnvoi>>;

import { unSeulGeste } from "@/lib/services/core/double-geste";
import { tropLong } from "@/lib/format/trop-long";
import { contientUnLien, surUneLigne } from "@/lib/format/saisie-publique";
import { normalizeEmailLikeDb, normalizePhoneLikeDb } from "@/lib/contact";
/**
 * Réservation en ligne : page publique /reserver/<jeton> (désactivée par défaut, ouverte par la direction).
 * Le client voit seulement les heures disponibles (jamais les capacités ni les autres réservations), choisit et laisse
 * ses coordonnées. La réservation suit exactement les règles de l'agenda (services, exceptions, capacités, tables libres)
 * et arrive « à confirmer » (ou confirmée si l'établissement l'a choisi). Aucune table n'est attribuée automatiquement.
 * Garde-fous : limite de couverts, délai minimal, horizon, limitation par adresse IP, champ piège anti-robots.
 */
import { reservationNoticeHref } from "@/lib/reservations/links";
import { guestsRange } from "@/lib/reservations/group-menu-hint";
import { publicGroupMenus } from "@/lib/services/purchasing/set-menus";
import { randomBytes } from "node:crypto";
import { and, eq, gt, inArray, isNotNull, isNull, like, sql } from "drizzle-orm";
import { z } from "zod";
import { isLinkPlacement, linkPlacementLabel, linkPlacementSource } from "@/lib/reservations/channels";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { moduleOuvert, organisationOuverte } from "@/lib/services/core/access";
import { assertPermission, hasPermission, memberSubject, type AccessContext } from "@/lib/auth/permissions";
import { addDays, normalizePhone, parisInstant, phoneProblem, toMinutes } from "@/lib/reservations/rules";
import { fusionner } from "@/lib/web/saisie-fusion";
import { groupRequestedMail, reservationRequestedMail } from "@/lib/mail/messages";
import { manageLink } from "@/lib/reservations/self-cancel";
import { eventKindLabel } from "@/lib/quotes/rules";
import { createLead } from "@/lib/services/marketing/commercial";
import { leadHref } from "@/lib/commercial/rules";
import { closureDate } from "@/lib/account/closure-date";
import { todayParis } from "@/lib/web/scope";
import { ReservationError } from "@/lib/services/reservations/reservations-commun";
import { availability } from "@/lib/services/reservations/reservations-agenda";
import { createReservation } from "@/lib/services/reservations/reservations";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { notify } from "@/lib/services/core/feedback";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach, rangLately } from "@/lib/services/core/notification-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { sousLimite } from "@/lib/services/core/auth";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export const ONLINE_IP_LIMIT = 5;
const ONLINE_IP_WINDOW_MINUTES = 60;
type Meta = { ip: string | null; userAgent: string | null };

/** Le restaurant doit pouvoir rappeler : le client apprend tout de suite qu'il manque un chiffre. */
const telephoneJoignable = (v: string | null | undefined, c: z.RefinementCtx) => {
  const message = v ? phoneProblem(v) : null;
  if (message) c.addIssue({ code: "custom", message });
};

export const onlineSettingsSchema = z.object({
  establishmentId: z.string().uuid(),
  enabled: z.boolean(),
  maxCovers: z.coerce.number().int().min(1, "Couverts en ligne : 1 à 50").max(50, "Couverts en ligne : 1 à 50"),
  autoConfirm: z.boolean(),
  leadMinutes: z.coerce.number().int().min(0, "Délai : 0 à 48 h").max(2880, "Délai : 0 à 48 h"),
  days: z.coerce.number().int().min(1, "Horizon : 1 à 365 jours").max(365, "Horizon : 1 à 365 jours"),
  message: z
    .string()
    .trim()
    .max(400, tropLong("Message affiché aux clients", 400))
    .optional()
    .nullable()
    .transform((v) => v || null),
  groups: z.boolean().optional().default(false),
});

export async function getOnlineSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx
    .select()
    .from(schema.reservationSettings)
    .where(
      and(
        eq(schema.reservationSettings.establishmentId, establishmentId),
        eq(schema.reservationSettings.organizationId, ctx.organizationId),
      ),
    );
  return {
    enabled: r?.onlineEnabled ?? false,
    token: r?.onlineToken ?? null,
    maxCovers: r?.onlineMaxCovers ?? 8,
    autoConfirm: r?.onlineAutoConfirm ?? false,
    leadMinutes: r?.onlineLeadMinutes ?? 120,
    days: r?.onlineDays ?? 60,
    message: r?.onlineMessage ?? null,
    groups: r?.onlineGroups ?? false,
  };
}

/** Enregistre les réglages ; à la première ouverture, crée le jeton de la page publique. `newLink` coupe l'ancien lien. */
export async function saveOnlineSettings(
  ctx: AccessContext,
  input: z.input<typeof onlineSettingsSchema>,
  /** `inchanges` : champs que la personne n'a pas touchés, laissés tels qu'enregistrés entre-temps (page fermée par un collègue). */
  opts: { newLink?: boolean; inchanges?: ReadonlySet<string> } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.settings");
  let d = onlineSettingsSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const t = schema.reservationSettings;
  return dbx.transaction(async (tx) => {
    const [cur] = await tx
      .select()
      .from(t)
      .where(and(eq(t.establishmentId, d.establishmentId), eq(t.organizationId, ctx.organizationId)))
      .for("update");
    if (cur && opts.inchanges?.size)
      d = fusionner(
        d,
        {
          enabled: cur.onlineEnabled,
          maxCovers: cur.onlineMaxCovers,
          autoConfirm: cur.onlineAutoConfirm,
          leadMinutes: cur.onlineLeadMinutes,
          days: cur.onlineDays,
          message: cur.onlineMessage,
          groups: cur.onlineGroups,
        },
        opts.inchanges,
      );
    // Audit Marketing MK-17 (v0.583) : une page ouverte sans capacité accepterait toutes les réservations du bouton Google.
    // Pour ouvrir la page, chaque service actif doit avoir une capacité (par créneau ou par service).
    if (d.enabled && !cur?.onlineEnabled) {
      const rs = schema.reservationServices;
      const active = await tx
        .select({ name: rs.name, slot: rs.slotCapacity, service: rs.serviceCapacity })
        .from(rs)
        .where(
          and(
            eq(rs.organizationId, ctx.organizationId),
            eq(rs.establishmentId, d.establishmentId),
            eq(rs.active, true),
          ),
        )
        .orderBy(rs.firstTime);
      if (!active.length) throw new ReservationError("Réglez au moins un service avant d'ouvrir la page.");
      const open = active.filter((x) => x.slot === null && x.service === null).map((x) => x.name);
      if (open.length)
        throw new ReservationError(
          `Indiquez le nombre de couverts possibles pour ${open.join(", ")} (Modifier les horaires) avant d'ouvrir la page : sinon toutes les réservations seraient acceptées.`,
        );
    }
    const token = !cur?.onlineToken || opts.newLink ? randomBytes(18).toString("base64url") : cur.onlineToken;
    const values = {
      onlineEnabled: d.enabled,
      onlineToken: token,
      // La page vit avec l'accès de cette personne : quelqu'un qui ne prend pas de réservations la couperait en l'enregistrant.
      onlineBy: d.enabled && hasPermission(ctx, "reservations.manage") ? ctx.userId : (cur?.onlineBy ?? ctx.userId),
      onlineMaxCovers: d.maxCovers,
      onlineAutoConfirm: d.autoConfirm,
      onlineLeadMinutes: d.leadMinutes,
      onlineDays: d.days,
      onlineMessage: d.message || null,
      onlineGroups: d.groups,
      updatedAt: new Date(),
    };
    const [row] = await tx
      .insert(t)
      .values({ establishmentId: d.establishmentId, organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({ target: t.establishmentId, set: values, where: eq(t.organizationId, ctx.organizationId) })
      .returning();
    if (!row) throw new ReservationError("Établissement introuvable.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "reservation.online_settings",
      entityType: "establishment",
      entityId: d.establishmentId,
      after: {
        enabled: d.enabled,
        maxCovers: d.maxCovers,
        autoConfirm: d.autoConfirm,
        leadMinutes: d.leadMinutes,
        days: d.days,
        groups: d.groups,
        newLink: !!opts.newLink || !cur?.onlineToken,
      },
    });
    return row;
  });
}

/** Page publique : établissement et réglages, ou null si le lien n'existe pas ou que la réservation en ligne est fermée. */
async function loadPublic(token: string, dbx: DB) {
  if (!token || token.length > 64 || !/^[\w-]+$/.test(token)) return null;
  const t = schema.reservationSettings;
  // Marketing masqué : la page se ferme, personne n'aurait plus d'écran pour suivre les tables prises (CA07-01).
  const [r] = await dbx
    .select({ s: t, e: schema.establishments, closing: schema.organizations.closureRequestedAt })
    .from(t)
    .innerJoin(schema.establishments, eq(schema.establishments.id, t.establishmentId))
    .innerJoin(schema.organizations, eq(schema.organizations.id, t.organizationId))
    .where(and(eq(t.onlineToken, token), moduleOuvert(t.organizationId, "marketing")))
    .limit(1);
  if (!r || !r.s.onlineEnabled || !r.s.onlineBy) return null;
  // Le compte qui a ouvert la page doit toujours pouvoir prendre des réservations, sinon la page se ferme d'elle-même.
  const [m] = await dbx
    .select({
      id: schema.memberships.id,
      role: schema.memberships.role,
      permissionsAdded: schema.memberships.permissionsAdded,
      permissionsRemoved: schema.memberships.permissionsRemoved,
      all: schema.memberships.allEstablishments,
    })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(
      and(
        eq(schema.memberships.userId, r.s.onlineBy),
        eq(schema.memberships.organizationId, r.s.organizationId),
        sql`${schema.users.disabledAt} is null`,
      ),
    );
  if (!m || !hasPermission(memberSubject(m), "reservations.manage")) return null;
  // …et avoir encore accès à cet établissement (périmètre restreint retiré ou modifié depuis : la page se ferme).
  if (!m.all) {
    const [scoped] = await dbx
      .select({ id: schema.membershipEstablishments.membershipId })
      .from(schema.membershipEstablishments)
      .where(
        and(
          eq(schema.membershipEstablishments.membershipId, m.id),
          eq(schema.membershipEstablishments.establishmentId, r.s.establishmentId),
        ),
      );
    if (!scoped) return null;
  }
  const ctx: AccessContext = {
    userId: r.s.onlineBy,
    organizationId: r.s.organizationId,
    ...memberSubject(m),
    establishmentIds: [r.s.establishmentId],
  };
  // Compte bientôt effacé : dernier jour où une réservation sera encore connue du restaurant (C16-331).
  const until = r.closing ? addDays(todayParis(closureDate(r.closing)), -1) : null;
  return { s: r.s, e: r.e, ctx, until };
}

/** Dernier jour proposé au public : l'horizon choisi, sans dépasser la fermeture du compte. */
const lastDayOf = (p: { until: string | null }, today: string, days: number) => {
  const last = addDays(today, days);
  return p.until && p.until < last ? p.until : last;
};

/** Vrai si la page publique de ce jeton accepte des réservations (ouverte, compte auteur toujours habilité). */
export async function isPublicBookingOpen(token: string, dbx: DB = defaultDb) {
  return !!(await loadPublic(token, dbx));
}

/**
 * Jeton de la page de réservation si elle prend vraiment des réservations, sinon null. À utiliser partout où l'on montre
 * « Réserver » : le seul réglage « ouverte » mène à une page fermée quand son auteur n'a plus accès (C21-131).
 */
export async function openBookingToken(organizationId: string, establishmentId: string, dbx: DB = defaultDb) {
  const t = schema.reservationSettings;
  const [r] = await dbx
    .select({ enabled: t.onlineEnabled, token: t.onlineToken })
    .from(t)
    .where(and(eq(t.organizationId, organizationId), eq(t.establishmentId, establishmentId)));
  return r?.enabled && r.token && (await isPublicBookingOpen(r.token, dbx)) ? r.token : null;
}

/**
 * Page restée « ouverte » dans les réglages, mais coupée pour les clients : la personne qui l'a ouverte a quitté l'équipe ou perdu
 * son accès (C21-129). Avant, rien ne le disait et le bouton Google menait à une page fermée. Passe du planificateur : un message
 * par coupure aux personnes qui peuvent la rouvrir, réarmé dès que les réglages sont enregistrés de nouveau, ou que la page est
 * revenue toute seule (accès rendu à cette personne, C16-278) : la coupure suivante passait en silence.
 */
export async function signalerPagesCoupees(dbx: DB = defaultDb): Promise<number> {
  const t = schema.reservationSettings,
    L = schema.auditLog;
  const lastOf = (action: string) =>
    sql`(select max(${L.createdAt}) from ${L} where ${L.organizationId} = ${t.organizationId} and ${L.action} = ${action} and ${L.entityId} = ${t.establishmentId}::text and ${L.createdAt} >= ${t.updatedAt})`;
  const rows = await dbx
    .select({
      org: t.organizationId,
      est: t.establishmentId,
      token: t.onlineToken,
      said: sql<boolean>`coalesce(${lastOf("reservation.page_cut")} > coalesce(${lastOf("reservation.page_back")}, '-infinity'), false)`,
    })
    .from(t)
    .where(and(eq(t.onlineEnabled, true), isNotNull(t.onlineToken), moduleOuvert(t.organizationId, "marketing")));
  let n = 0;
  for (const r of rows)
    try {
      const open = await isPublicBookingOpen(r.token!, dbx);
      if (open && r.said)
        await dbx.transaction(async (tx) => {
          await settleNotifications(tx, r.org, {
            kinds: ["page_reservation_coupee"],
            href: `/reservations-google?e=${r.est}`,
          });
          await writeAudit(tx, {
            organizationId: r.org,
            userId: null,
            action: "reservation.page_back",
            entityType: "establishment",
            entityId: r.est,
          });
        });
      if (open || r.said) continue;
      const told = await ifSomeoneTold(dbx, async (tx) => {
        const who = await membersWith(tx, r.org, "reservations.settings", r.est);
        const reached = await dispatchNotification(tx, r.org, who, {
          category: "reservations",
          kind: "page_reservation_coupee",
          establishmentId: r.est,
          title: "Page de réservation coupée",
          body: "La personne qui l'avait ouverte n'a plus l'accès nécessaire : vos clients ne peuvent plus réserver en ligne. Enregistrez de nouveau les réglages pour la rouvrir.",
          href: `/reservations-google?e=${r.est}`,
        });
        // Personne ne l'a reçue (C16-217) : elle repart à la passe suivante.
        mustReach(reached);
        await writeAudit(tx, {
          organizationId: r.org,
          userId: null,
          action: "reservation.page_cut",
          entityType: "establishment",
          entityId: r.est,
        });
        return true;
      });
      if (told) n++;
    } catch (e) {
      console.error("[page de réservation coupée]", r.est, e);
    }
  return n;
}

/**
 * Restaurant d'un lien connu dont la page est fermée ou coupée : elle dit « appelez le restaurant » sans dire lequel ni à quel
 * numéro, alors que le lien reste sur Google et Instagram (C04-287). Lien remplacé, inconnu ou compte fermé : null.
 */
export async function closedBookingRestaurant(token: string, dbx: DB = defaultDb) {
  if (!token || token.length > 64 || !/^[\w-]+$/.test(token)) return null;
  const t = schema.reservationSettings,
    e = schema.establishments;
  const [r] = await dbx
    .select({ restaurant: e.name, establishmentId: e.id, organizationId: t.organizationId })
    .from(t)
    .innerJoin(e, eq(e.id, t.establishmentId))
    .where(and(eq(t.onlineToken, token), organisationOuverte(t.organizationId)))
    .limit(1);
  return r ?? null;
}

export async function publicBookingPage(token: string, now = new Date(), dbx: DB = defaultDb) {
  const p = await loadPublic(token, dbx);
  if (!p) return null;
  const today = todayParis(now);
  const address =
    [p.e.addressLine, [p.e.postalCode, p.e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;
  const [wa] = await dbx
    .select({ phone: schema.whatsappSettings.contactPhone })
    .from(schema.whatsappSettings)
    .where(eq(schema.whatsappSettings.establishmentId, p.e.id));
  return {
    whatsapp: wa?.phone ?? null,
    /** Boîte d'envoi reliée : sinon la page ne promet aucune confirmation par e-mail. */
    mails: !!(await activeMailConfig(p.s.organizationId, dbx)),
    restaurant: p.e.name,
    address,
    maxCovers: p.s.onlineMaxCovers,
    firstDay: today,
    lastDay: lastDayOf(p, today, p.s.onlineDays - 1),
    message: p.s.onlineMessage,
    autoConfirm: p.s.onlineAutoConfirm,
    groups: p.s.onlineGroups && hasPermission(p.ctx, "quotes.manage"),
    establishmentId: p.e.id,
    organizationId: p.e.organizationId,
  };
}

type Public = NonNullable<Awaited<ReturnType<typeof loadPublic>>>;

/** Heures proposées au public : créneau ouvert, places suffisantes, une table (ou des tables à rapprocher) libre si un plan existe, délai respecté. */
async function openTimes(
  p: NonNullable<Awaited<ReturnType<typeof loadPublic>>>,
  day: string,
  covers: number,
  now: Date,
  dbx: DB,
) {
  const today = todayParis(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < today || day > lastDayOf(p, today, p.s.onlineDays - 1)) return [];
  if (!Number.isInteger(covers) || covers < 1 || covers > p.s.onlineMaxCovers) return [];
  const earliest = now.getTime() + p.s.onlineLeadMinutes * 60_000;
  const avail = await availability(p.ctx, p.e.id, day, covers, {}, dbx);
  return avail
    .filter((a) => !a.closed)
    .flatMap((a) =>
      a.slots
        .filter((s) => {
          if (s.full || s.tables === "aucune") return false;
          const nextDay =
            toMinutes(a.service.lastTime) < toMinutes(a.service.firstTime) &&
            toMinutes(s.time) < toMinutes(a.service.firstTime);
          return parisInstant(day, s.time, nextDay).getTime() >= earliest;
        })
        .map((s) => ({ time: s.time, service: a.service.name })),
    );
}

export async function publicTimes(token: string, day: string, covers: number, now = new Date(), dbx: DB = defaultDb) {
  const p = await loadPublic(token, dbx);
  return p ? openTimes(p, day, covers, now, dbx) : [];
}

/** Jours parcourus pour proposer la prochaine date libre. */
const NEXT_DAY_SEARCH = 31;

/** Première date après `day` où il reste une table pour ce nombre de personnes ; null si rien dans le mois qui suit. */
export async function publicNextDay(
  token: string,
  day: string,
  covers: number,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<string | null> {
  const p = await loadPublic(token, dbx);
  if (!p || !isCalendarDay(day)) return null;
  const last = lastDayOf(p, todayParis(now), p.s.onlineDays - 1);
  for (let i = 1; i <= NEXT_DAY_SEARCH; i++) {
    const d = addDays(day, i);
    if (d > last) return null;
    if ((await openTimes(p, d, covers, now, dbx)).length) return d;
  }
  return null;
}

/** Une recherche lit jusqu'à un mois d'agenda : bornée par connexion (audit 360°, chantier 13, tour 9). */
export const NEXT_DAY_IP_LIMIT = 20;
const NEXT_DAY_IP_WINDOW_MINUTES = 10;

/** `publicNextDay` pour la page publique, sous la limite par connexion. */
export async function publicNextDayFor(token: string, day: string, covers: number, meta: Meta, dbx: DB = defaultDb) {
  return sousLimite(
    {
      ip: meta.ip,
      kind: "booking_next_day",
      minutes: NEXT_DAY_IP_WINDOW_MINUTES,
      max: NEXT_DAY_IP_LIMIT,
      refus: () => new PublicBookingError("Trop de recherches : choisissez une date, ou appelez le restaurant."),
    },
    dbx,
    () => publicNextDay(token, day, covers, new Date(), dbx),
  );
}

export const publicBookingSchema = z.object({
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année."),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choisissez une heure"),
  covers: z.coerce.number().int().min(1, "Nombre de personnes invalide"),
  name: z
    .string()
    .trim()
    .min(2, "Votre nom")
    .max(80)
    .transform(surUneLigne)
    .refine((v) => !contientUnLien(v), "Écrivez votre nom sans adresse de site"),
  firstName: z
    .string()
    .trim()
    .max(60)
    .optional()
    .nullable()
    .transform((v) => (v ? surUneLigne(v) : null))
    .refine((v) => !v || !contientUnLien(v), "Écrivez votre prénom sans adresse de site"),
  phone: z.string().trim().min(1, "Indiquez votre téléphone").max(30).superRefine(telephoneJoignable),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(200)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine(
      (v) => v === null || z.string().email().safeParse(v).success,
      "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).",
    ),
  request: z
    .string()
    .trim()
    .max(300, tropLong("Texte de votre demande", 300))
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => !v || !contientUnLien(v), "Retirez le lien de votre demande"),
  /** Champ piège invisible : rempli seulement par les robots. */
  website: z.string().optional().nullable(),
  /** Accords cochés par le client (cases jamais cochées d'avance) : nouvelles du restaurant par e-mail et par WhatsApp. */
  consentEmail: z
    .union([z.boolean(), z.literal("1"), z.literal("")])
    .optional()
    .transform((v) => v === true || v === "1"),
  consentWhatsapp: z
    .union([z.boolean(), z.literal("1"), z.literal("")])
    .optional()
    .transform((v) => v === true || v === "1"),
  /** Accord séparé (CNIL) : mesurer l'ouverture et les clics des e-mails d'information. Ne vaut qu'avec l'accord e-mail. */
  consentEmailTracking: z
    .union([z.boolean(), z.literal("1"), z.literal("")])
    .optional()
    .transform((v) => v === true || v === "1"),
});

export class PublicBookingError extends DomainError {}

/** Même demande renvoyée dans ce délai (réseau coupé, page rechargée) : une seule réservation, un seul e-mail. */
const TWIN_MS = 15 * 60_000;

async function twinBooking(p: Public, d: z.output<typeof publicBookingSchema>, dbx: DB) {
  const R = schema.reservations;
  const [r] = await dbx
    .select({ status: R.status, manageToken: R.manageToken })
    .from(R)
    .where(
      and(
        eq(R.organizationId, p.s.organizationId),
        eq(R.establishmentId, p.e.id),
        eq(R.day, d.day),
        eq(R.time, d.time),
        eq(R.covers, d.covers),
        eq(R.name, d.firstName ? `${d.firstName} ${d.name}` : d.name),
        eq(R.phone, normalizePhone(d.phone) ?? ""),
        d.email ? eq(R.email, d.email) : isNull(R.email),
        inArray(R.status, ["en_attente", "confirmee"]),
        like(R.internalNote, "Réservation en ligne%"),
        gt(R.createdAt, new Date(Date.now() - TWIN_MS)),
      ),
    )
    .limit(1);
  return r
    ? { status: r.status as "en_attente" | "confirmee", organizationId: p.s.organizationId, manageToken: r.manageToken }
    : null;
}

/** Enregistre la demande du client. Renvoie le statut retenu (« en_attente » ou « confirmee »). */
export async function publicBook(
  token: string,
  input: z.input<typeof publicBookingSchema>,
  meta: Meta,
  now = new Date(),
  dbx: DB = defaultDb,
  via: string | null = null,
) {
  const p = await loadPublic(token, dbx);
  if (!p) throw new PublicBookingError("La réservation en ligne n'est pas disponible. Appelez le restaurant.");
  const d = publicBookingSchema.parse(input);
  if (d.website) throw new PublicBookingError("Demande refusée.");
  return sousLimite(limiteEnLigne(meta), dbx, (rendre) => enregistrerReservation(p, d, now, dbx, via, rendre));
}

async function enregistrerReservation(
  p: NonNullable<Awaited<ReturnType<typeof loadPublic>>>,
  d: z.output<typeof publicBookingSchema>,
  now: Date,
  dbx: DB,
  via: string | null,
  rendre: () => Promise<void>,
) {
  if (d.covers > p.s.onlineMaxCovers)
    throw new PublicBookingError(`Au-delà de ${p.s.onlineMaxCovers} personnes, appelez le restaurant.`);
  // Avant le contrôle des places : la première demande a pu prendre les dernières.
  const twin = await twinBooking(p, d, dbx);
  if (twin) {
    await rendre();
    return { ...twin, emailed: await mailPossible(p, d.email, dbx) };
  }
  const times = await openTimes(p, d.day, d.covers, now, dbx);
  if (!times.some((t) => t.time === d.time)) {
    // Deux envois presque en même temps : le premier a pu être enregistré depuis la vérification du haut, et c'est lui
    // qui occupe la dernière table. Le client apprenait alors que sa propre heure « vient d'être prise ».
    const first = await twinBooking(p, d, dbx);
    if (!first)
      throw new PublicBookingError(
        "Cette heure vient d'être prise ou n'est plus disponible : choisissez-en une autre.",
      );
    await rendre();
    return { ...first, emailed: await mailPossible(p, d.email, dbx) };
  }
  const status = p.s.onlineAutoConfirm ? ("confirmee" as const) : ("en_attente" as const);
  const made = await dbx.transaction(async (tx) => {
    // Deux envois au même instant : le second attend, puis retrouve la réservation du premier.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`booking:${p.e.id}:${d.day}:${normalizePhone(d.phone)}`}))`,
    );
    const again = await twinBooking(p, d, tx as unknown as DB);
    if (again) return { again };
    const made = await createReservation(
      p.ctx,
      {
        establishmentId: p.e.id,
        day: d.day,
        time: d.time,
        covers: d.covers,
        name: d.name,
        firstName: d.firstName,
        phone: d.phone,
        email: d.email,
        source: isLinkPlacement(via) ? linkPlacementSource(via) : "site",
        status,
        request: d.request,
        internalNote:
          isLinkPlacement(via) && via !== "site"
            ? `Réservation en ligne (${via === "google" ? "bouton Google" : via === "instagram" ? "bouton Instagram" : `lien ${linkPlacementLabel(via)}`})`
            : "Réservation en ligne",
        sendEmail: status === "confirmee" && !!d.email,
        publicBooking: true,
      },
      tx as unknown as DB,
    );
    // L'équipe est prévenue avec l'enregistrement (C16-213) : une coupure entre les deux gardait la réservation sans que personne
    // ne le sache, et le client qui recommençait retrouvait la sienne, toujours sans prévenir.
    const ids = await membersWith(tx, p.s.organizationId, "reservations.manage", p.e.id);
    const frDay = d.day.split("-").reverse().join("/");
    await notify(tx, p.s.organizationId, ids, {
      kind: "reservation_en_ligne",
      title: `Réservation en ligne${status === "en_attente" ? " à confirmer" : ""} : ${made.reservation.name}, ${d.covers} pers.`,
      // Le message lui-même reste dans la réservation : il peut parler de santé (C04-316).
      body: `${frDay} à ${d.time.replace(":", " h ")} · ${p.e.name}${d.request ? " · Message du client à lire" : ""}`,
      href: reservationNoticeHref(p.e.id, d.day),
      // Confirmée d'office, pour un autre jour et sans message : rien à faire, une sonnerie par heure suffit (C16-358).
      bellOnly:
        status === "confirmee" && d.day > todayParis(now) && !d.request
          ? await rangLately(tx, p.s.organizationId, ids, { kind: "reservation_en_ligne", establishmentId: p.e.id })
          : [],
    });
    // Accords du client et accusé de réception avec la réservation (C16-218) : après une coupure, le client qui recommençait
    // retrouvait sa réservation, la page annonçait un e-mail, et rien n'était parti.
    const { reservation } = made;
    let emailed = made.emailed;
    // Accords donnés par le client sur la page (RGPD) : ajoutés à sa fiche, jamais retirés ici (un retrait passe par le lien de désinscription ou l'équipe).
    // Fiche retrouvée par le téléphone OU l'e-mail : un visiteur qui tape le téléphone d'un vrai client ne doit pas inscrire
    // l'adresse de ce client. Chaque accord ne vaut que pour la coordonnée tapée ici (audit 17/12/2026, MKT-06).
    const [fiche] = reservation.customerId
      ? await tx
          .select({ email: schema.customers.email, phone: schema.customers.phone })
          .from(schema.customers)
          .where(
            and(
              eq(schema.customers.id, reservation.customerId),
              eq(schema.customers.organizationId, p.s.organizationId),
            ),
          )
      : [];
    const sameEmail = !!fiche?.email && normalizeEmailLikeDb(fiche.email) === normalizeEmailLikeDb(d.email);
    const samePhone = !!fiche?.phone && normalizePhoneLikeDb(fiche.phone) === normalizePhoneLikeDb(d.phone);
    const email = d.consentEmail && !!d.email && sameEmail,
      whatsapp = d.consentWhatsapp && samePhone,
      tracking = email && d.consentEmailTracking;
    const { customerId } = reservation;
    if ((email || whatsapp) && customerId) {
      await tx
        .update(schema.customers)
        .set({
          ...(email
            ? { consentEmail: true, consentEmailAt: now, consentEmailSource: "reservation_en_ligne" as const }
            : {}),
          ...(whatsapp
            ? { consentWhatsapp: true, consentWhatsappAt: now, consentWhatsappSource: "reservation_en_ligne" as const }
            : {}),
          ...(tracking ? { consentEmailTracking: true, consentTrackingAt: now } : {}),
          consentAt: now,
          consentSource: "reservation_en_ligne",
          updatedAt: now,
        })
        .where(and(eq(schema.customers.id, customerId), eq(schema.customers.organizationId, p.s.organizationId)));
      await writeAudit(tx, {
        organizationId: p.s.organizationId,
        userId: null,
        action: "customer.consent",
        entityType: "customer",
        entityId: customerId,
        after: {
          ...(email ? { consentEmail: true } : {}),
          ...(whatsapp ? { consentWhatsapp: true } : {}),
          ...(tracking ? { consentEmailTracking: true } : {}),
          source: "reservation_en_ligne",
        },
      });
    }
    // Accusé de réception au client quand la réservation attend la confirmation de l'équipe.
    if (status === "en_attente" && d.email) {
      const cfg = await activeMailConfig(p.s.organizationId, tx);
      if (cfg)
        emailed = await enqueueMail(
          tx,
          p.s.organizationId,
          {
            kind: "reservation_demande",
            to: d.email,
            ...reservationRequestedMail({
              name: reservation.name,
              restaurant: p.e.name,
              day: d.day,
              time: d.time,
              covers: d.covers,
              sender: cfg.senderName,
              manageLink: manageLink(reservation.manageToken),
            }),
          },
          cfg,
        );
    }
    return { reservation, emailed };
  });
  if (made.again) {
    await rendre();
    return { ...made.again, emailed: await mailPossible(p, d.email, dbx) };
  }
  const { reservation, emailed } = made;
  return { status, organizationId: p.s.organizationId, manageToken: reservation.manageToken, emailed };
}

/** Un e-mail part-il vraiment vers ce client ? Sans boîte d'envoi reliée, la page ne doit pas l'annoncer (C04-117). */
const mailPossible = async (p: Public, email: string | null, dbx: DB) =>
  !!email && !!(await activeMailConfig(p.s.organizationId, dbx));

// ——— Demandes de groupe, privatisation, séminaire (vers le module Commercial) ———

export const publicGroupSchema = z
  .object({
    eventKind: z.enum(["privatisation", "groupe", "seminaire", "mariage", "traiteur", "autre"], {
      message: "Type d'événement",
    }),
    eventDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
      .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.")
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => v || null),
    guests: z.coerce
      .number({ message: "Nombre de personnes" })
      .int("Nombre de personnes invalide")
      .min(1, "Nombre de personnes invalide")
      .max(5000, "Nombre de personnes invalide"),
    contactName: z
      .string()
      .trim()
      .min(2, "Votre nom")
      .max(120)
      .transform(surUneLigne)
      .refine((v) => !contientUnLien(v), "Écrivez votre nom sans adresse de site"),
    company: z
      .string()
      .trim()
      .max(120)
      .optional()
      .nullable()
      .transform((v) => v || null),
    phone: z
      .string()
      .trim()
      .max(30)
      .optional()
      .nullable()
      .superRefine(telephoneJoignable)
      .transform((v) => v || null),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(200)
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine(
        (v) => v === null || z.string().email().safeParse(v).success,
        "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).",
      ),
    message: z
      .string()
      .trim()
      .max(2000, tropLong("Texte de votre projet", 2000))
      .optional()
      .nullable()
      .transform((v) => v || null),
    menuId: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null),
    website: z.string().optional().nullable(),
  })
  .refine((v) => v.phone || v.email, {
    message: "Indiquez un téléphone ou un e-mail pour que le restaurant vous réponde",
    path: ["phone"],
  });

/** Ouverte si la page en ligne l'est, que l'établissement accepte les groupes et que le compte qui l'a ouverte peut gérer le commercial. */
async function loadGroups(token: string, dbx: DB) {
  const p = await loadPublic(token, dbx);
  if (!p || !p.s.onlineGroups || !hasPermission(p.ctx, "quotes.manage")) return null;
  return p;
}

export async function publicGroupPage(token: string, now = new Date(), dbx: DB = defaultDb) {
  const p = await loadGroups(token, dbx);
  if (!p) return null;
  const today = todayParis(now);
  const menus = await publicGroupMenus(p.s.organizationId, p.e.id, today, dbx);
  return {
    restaurant: p.e.name,
    firstDay: today,
    lastDay: lastDayOf(p, today, 730),
    message: p.s.onlineMessage,
    menus,
    establishmentId: p.e.id,
    organizationId: p.e.organizationId,
  };
}

/** Limite commune aux réservations et aux demandes de groupe : la place est prise avant le travail, rendue s'il échoue. */
const limiteEnLigne = (meta: Meta) => ({
  ip: meta.ip,
  kind: "booking",
  minutes: ONLINE_IP_WINDOW_MINUTES,
  max: ONLINE_IP_LIMIT,
  refus: () => new PublicBookingError("Trop de demandes depuis cette connexion. Appelez le restaurant."),
});

/** Crée la demande, lue dans Groupes (étape « Nouveau », source « Site internet », relance aujourd'hui) et prévient l'équipe. */
export async function publicGroupRequest(
  token: string,
  input: z.input<typeof publicGroupSchema>,
  meta: Meta,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  const p = await loadGroups(token, dbx);
  if (!p) throw new PublicBookingError("Les demandes en ligne ne sont pas disponibles. Appelez le restaurant.");
  const d = publicGroupSchema.parse(input);
  if (d.website) throw new PublicBookingError("Demande refusée.");
  return sousLimite(limiteEnLigne(meta), dbx, (rendre) => enregistrerDemandeGroupe(p, d, now, dbx, rendre));
}

async function enregistrerDemandeGroupe(
  p: NonNullable<Awaited<ReturnType<typeof loadGroups>>>,
  d: z.output<typeof publicGroupSchema>,
  now: Date,
  dbx: DB,
  rendre: () => Promise<void>,
) {
  const today = todayParis(now);
  if (d.eventDate && (d.eventDate < today || d.eventDate > addDays(today, 730)))
    throw new PublicBookingError("Choisissez une date à venir (jusqu'à deux ans).");
  if (d.eventDate && p.until && d.eventDate > p.until)
    throw new PublicBookingError("Pour cette date, appelez le restaurant.");
  const kind = eventKindLabel(d.eventKind);
  // Menu choisi sur la page : seulement un menu de groupe ou d'événement montré au public, disponible à la date demandée.
  const menu = d.menuId
    ? ((await publicGroupMenus(p.s.organizationId, p.e.id, today, dbx)).find((m) => m.id === d.menuId) ?? null)
    : null;
  if (d.menuId && !menu)
    throw new PublicBookingError("Ce menu n'est plus proposé : choisissez-en un autre ou laissez « Sans préférence ».");
  if (
    menu &&
    d.eventDate &&
    ((menu.availableFrom && d.eventDate < menu.availableFrom) || (menu.availableTo && d.eventDate > menu.availableTo))
  )
    throw new PublicBookingError(`Le menu « ${menu.name} » n'est pas servi à cette date.`);
  if (menu && ((menu.minGuests && d.guests < menu.minGuests) || (menu.maxGuests && d.guests > menu.maxGuests)))
    throw new PublicBookingError(`Le menu « ${menu.name} » est prévu ${guestsRange(menu.minGuests, menu.maxGuests)}.`);
  const menuNote = menu
    ? `Menu choisi en ligne : ${menu.name} (${menu.perPerson.replace(".", ",")} € TTC par personne).`
    : null;
  // Même demande renvoyée (réseau coupé) : la première suffit.
  const L = schema.leads;
  const title = `${kind} : ${d.guests} pers.${d.company ? ` (${d.company})` : ""}`;
  const notes = [
    menuNote,
    d.message ? `Message du client (demande en ligne) :\n${d.message}` : "Demande en ligne, sans message.",
  ]
    .filter(Boolean)
    .join("\n\n");
  const findTwin = async (on: Pick<DB, "select">) =>
    (
      await on
        .select({ id: L.id })
        .from(L)
        .where(
          and(
            eq(L.organizationId, p.s.organizationId),
            eq(L.establishmentId, p.e.id),
            eq(L.title, title),
            eq(L.contactName, d.contactName),
            d.eventDate ? eq(L.eventDate, d.eventDate) : isNull(L.eventDate),
            d.email ? eq(L.email, d.email) : isNull(L.email),
            eq(L.notes, notes),
            gt(L.createdAt, new Date(Date.now() - TWIN_MS)),
          ),
        )
        .limit(1)
    )[0];
  const twin = await findTwin(dbx);
  if (twin) {
    await rendre();
    return { leadId: twin.id, organizationId: p.s.organizationId, emailed: await mailPossible(p, d.email, dbx) };
  }
  // Demande et alerte d'un seul tenant (C16-213).
  let emailed = false;
  const made = await dbx.transaction(async (tx) => {
    // Deux envois au même instant (double appui) : le second attend, puis retrouve la demande du premier (C16-324).
    await unSeulGeste(tx, `groupe-en-ligne:${p.e.id}`);
    const again = await findTwin(tx);
    if (again) return { again };
    const lead = await createLead(
      p.ctx,
      {
        establishmentId: p.e.id,
        title,
        eventKind: d.eventKind,
        eventDate: d.eventDate,
        guests: d.guests,
        contactName: d.contactName,
        company: d.company,
        email: d.email,
        phone: d.phone,
        source: "site",
        nextActionOn: today,
        nextAction: menu ? "Envoyer le devis du menu choisi" : "Répondre à la demande en ligne",
        notes,
      },
      tx as unknown as DB,
    );
    if (menu) await tx.update(schema.leads).set({ setMenuId: menu.id }).where(eq(schema.leads.id, lead.id));
    const ids = await membersWith(tx, p.s.organizationId, ["quotes.manage", "reservations.view"], p.e.id);
    await notify(tx, p.s.organizationId, ids, {
      kind: "groupe_en_ligne",
      title: `Demande en ligne : ${kind.toLowerCase()}, ${d.guests} pers.`,
      body: `${d.contactName}${d.company ? ` · ${d.company}` : ""}${d.eventDate ? ` · ${d.eventDate.split("-").reverse().join("/")}` : ""} · ${p.e.name}`,
      href: leadHref(p.e.id, lead.id),
    });
    if (d.email) {
      const cfg = await activeMailConfig(p.s.organizationId, tx);
      if (cfg)
        emailed = await enqueueMail(
          tx,
          p.s.organizationId,
          {
            kind: "groupe_demande",
            to: d.email,
            ...groupRequestedMail({
              name: d.contactName,
              restaurant: p.e.name,
              kind,
              guests: d.guests,
              day: d.eventDate,
              sender: cfg.senderName,
            }),
          },
          cfg,
        );
    }
    return { lead };
  });
  if (made.again) {
    await rendre();
    return { leadId: made.again.id, organizationId: p.s.organizationId, emailed: await mailPossible(p, d.email, dbx) };
  }
  return { leadId: made.lead.id, organizationId: p.s.organizationId, emailed };
}

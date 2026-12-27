/**
 * Bouton « Réserver » au choix (Instagram, Google, site) : réglage du canal par emplacement, liens des pages du restaurant
 * chez TheFork, OpenTable et Zenchef, redirection publique depuis le lien ALTAIR et statistiques (clics, réservations par origine).
 * Aucune réservation n'est lue chez une plateforme : tant qu'aucun accès partenaire n'est vérifié (registre des intégrations),
 * seules les réservations prises par la page ALTAIR arrivent d'elles-mêmes dans l'agenda.
 */
import { and, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  BOOKING_PLACEMENTS,
  PARTNER_TARGETS,
  isLinkPlacement,
  EXTRA_PLACEMENTS,
  withUtm,
  isBookingTarget,
  normalizePartnerUrl,
  resolveTarget,
  type BookingPlacement,
  type BookingTarget,
  type ChannelChoice,
  type LinkPlacement,
  type PartnerTarget,
} from "@/lib/reservations/channels";
import { addDays } from "@/lib/reservations/rules";
import { siteBase } from "@/lib/reservations/self-cancel";
import { todayParis } from "@/lib/web/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isPublicBookingOpen, openBookingToken } from "@/lib/services/reservations/online-booking";
import { DomainError } from "@/lib/errors";
import { logged } from "@/lib/fallback";

export class BookingChannelError extends DomainError {}

const BC = schema.bookingChannels;
const CLICKS = schema.bookingButtonClicks;

export function choiceOf(row: typeof BC.$inferSelect | undefined, altairOpen: boolean): ChannelChoice {
  return {
    targets: {
      instagram: (row?.instagramTarget ?? "altair") as BookingTarget,
      google: (row?.googleTarget ?? "altair") as BookingTarget,
      site: (row?.siteTarget ?? "altair") as BookingTarget,
    },
    urls: { thefork: row?.theforkUrl ?? null, opentable: row?.opentableUrl ?? null, zenchef: row?.zenchefUrl ?? null },
    altairOpen,
  };
}

/**
 * Lien « Réserver » suivi d'un emplacement, ou null s'il ne mène nulle part : ni page ALTAIR qui prend vraiment des
 * réservations, ni plateforme choisie (C21-131). Ne vérifie aucun droit : appelé par des services qui l'ont déjà fait.
 */
export async function trackedBookingLink(
  organizationId: string,
  establishmentId: string,
  placement: LinkPlacement,
  origin: string | null,
  dbx: DB = defaultDb,
): Promise<string | null> {
  const RS = schema.reservationSettings;
  const [b] = await dbx
    .select({ token: RS.onlineToken, ch: BC })
    .from(RS)
    .leftJoin(BC, eq(BC.establishmentId, RS.establishmentId))
    .where(and(eq(RS.organizationId, organizationId), eq(RS.establishmentId, establishmentId)));
  if (!b?.token || !origin) return null;
  const open = !!(await openBookingToken(organizationId, establishmentId, dbx));
  return resolveTarget(choiceOf(b.ch ?? undefined, open), placement)
    ? `${origin.replace(/\/+$/, "")}/reserver/${b.token}/bouton/${placement}`
    : null;
}

/** Jeton d'une page de réservation dans un lien : 18 octets tirés au sort. */
const BOOKING_LINK = /^\/reserver\/([\w-]{24})(?![\w-])/;

/**
 * Texte prêt depuis un moment (newsletter gardée en brouillon ou dupliquée, publication programmée, lien d'un e-mail reçu) : un lien « Réserver » d'avant le renouvellement
 * ne mène plus nulle part, il prend le jeton du moment (C04-345). `closed` : le lien mène à une page fermée, sans autre canal.
 * Ne vérifie aucun droit : appelé par des services qui l'ont déjà fait.
 */
export async function liveBookingText(
  text: string,
  organizationId: string,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<{ text: string; closed: boolean }> {
  const base = siteBase();
  if (!base || !text.includes(`${base}/reserver/`)) return { text, closed: false };
  const RS = schema.reservationSettings;
  const links = await dbx
    .select({ establishmentId: RS.establishmentId, token: RS.onlineToken })
    .from(RS)
    .where(eq(RS.organizationId, organizationId));
  const token = links.find((l) => l.establishmentId === establishmentId)?.token;
  const known = new Set(links.map((l) => l.token));
  const fresh = token
    ? text
        .split(base)
        .map((part, i) =>
          i ? part.replace(BOOKING_LINK, (m, used: string) => (known.has(used) ? m : `/reserver/${token}`)) : part,
        )
        .join(base)
    : text;
  return {
    text: fresh,
    closed: !(await trackedBookingLink(organizationId, establishmentId, "newsletter", base, dbx)),
  };
}

/** Lien « Réserver » à mettre dans les e-mails aux clients, par établissement (ceux qui n'en ont pas sont absents). */
export async function newsletterBookingLinks(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  origin: string,
  dbx: DB = defaultDb,
): Promise<Record<string, string>> {
  assertPermission(ctx, "marketing.view");
  if (!hasPermission(ctx, "reservations.view")) return {};
  const out: Record<string, string> = {};
  for (const id of establishmentIds) {
    await requireEstablishment(ctx, id, dbx);
    const url = await trackedBookingLink(ctx.organizationId, id, "newsletter", origin, dbx);
    if (url) out[id] = url;
  }
  return out;
}

/**
 * Où réserver depuis une page publique du restaurant : le canal choisi pour le site, sinon le premier qui prend vraiment des
 * réservations (C04-340, C04-351). Null s'il n'y en a aucun, ou si l'adresse du site n'est pas configurée (`origin` null). Ne vérifie aucun droit : pages publiques, ou appelant qui l'a fait.
 */
export async function siteBookingUrl(
  organizationId: string,
  establishmentId: string,
  origin: string | null,
  dbx: DB = defaultDb,
): Promise<string | null> {
  const [ch] = await dbx
    .select()
    .from(BC)
    .where(and(eq(BC.establishmentId, establishmentId), eq(BC.organizationId, organizationId)));
  const token = await openBookingToken(organizationId, establishmentId, dbx);
  const choice = choiceOf(ch, !!token);
  const to = resolveTarget(choice, "site");
  if (!to) return null;
  if (to.target !== "altair") return choice.urls[to.target] ?? null;
  return origin === null ? null : `${origin.replace(/\/+$/, "")}/reserver/${token}`;
}

/** Lien « Réserver » d'une annonce WhatsApp, pour qui voit les réservations. */
export async function announcementBookingLink(
  ctx: AccessContext,
  establishmentId: string,
  origin: string,
  dbx: DB = defaultDb,
): Promise<string | null> {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return hasPermission(ctx, "reservations.view")
    ? siteBookingUrl(ctx.organizationId, establishmentId, origin, dbx)
    : null;
}

/** Réglages, destination actuelle de chaque bouton et statistiques des 30 derniers jours. */
export async function getBookingChannels(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [row] = await dbx
    .select()
    .from(BC)
    .where(and(eq(BC.establishmentId, establishmentId), eq(BC.organizationId, ctx.organizationId)));
  const [rs] = await dbx
    .select({ token: schema.reservationSettings.onlineToken })
    .from(schema.reservationSettings)
    .where(
      and(
        eq(schema.reservationSettings.establishmentId, establishmentId),
        eq(schema.reservationSettings.organizationId, ctx.organizationId),
      ),
    );
  const token = rs?.token ?? null;
  const altairOpen = token ? await isPublicBookingOpen(token, dbx) : false;
  const choice = choiceOf(row, altairOpen);
  const since = addDays(todayParis(now), -29);
  const clicks = await dbx
    .select({ placement: CLICKS.placement, target: CLICKS.target, n: sql<number>`sum(${CLICKS.clicks})::int` })
    .from(CLICKS)
    .where(
      and(
        eq(CLICKS.organizationId, ctx.organizationId),
        eq(CLICKS.establishmentId, establishmentId),
        gte(CLICKS.day, since),
      ),
    )
    .groupBy(CLICKS.placement, CLICKS.target);
  const R = schema.reservations;
  const bySource = await dbx
    .select({ source: R.source, n: sql<number>`count(*)::int` })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.establishmentId, establishmentId),
        gte(R.day, since),
        isNull(R.cancelledAt),
        inArray(R.source, ["site", "reseaux", "google", "email", "thefork", "opentable"]),
      ),
    )
    .groupBy(R.source);
  return {
    token,
    altairOpen,
    choice,
    placements: BOOKING_PLACEMENTS.map((p) => ({
      ...p,
      chosen: choice.targets[p.code],
      resolved: resolveTarget(choice, p.code),
    })),
    extraPlacements: EXTRA_PLACEMENTS.map((p) => ({ ...p, resolved: resolveTarget(choice, p.code) })),
    clicks: clicks.map((c) => ({ placement: c.placement, target: c.target, clicks: c.n })),
    reservationsBySource: Object.fromEntries(bySource.map((b) => [b.source, b.n])) as Record<string, number>,
    since,
  };
}

export const bookingChannelsSchema = z.object({
  establishmentId: z.string().uuid(),
  instagram: z.string(),
  google: z.string(),
  site: z.string(),
  theforkUrl: z.string().optional().default(""),
  opentableUrl: z.string().optional().default(""),
  zenchefUrl: z.string().optional().default(""),
});

/** Enregistre les choix. Un canal de plateforme exige son lien ; un lien hors du domaine de la plateforme est refusé. */
export async function saveBookingChannels(
  ctx: AccessContext,
  input: z.input<typeof bookingChannelsSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.settings");
  const d = bookingChannelsSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const urls: Record<PartnerTarget, string | null> = { thefork: null, opentable: null, zenchef: null };
  for (const t of PARTNER_TARGETS) {
    const raw = d[`${t}Url` as const].trim();
    if (!raw) continue;
    const ok = normalizePartnerUrl(t, raw);
    if (!ok)
      throw new BookingChannelError(
        `Lien ${t === "thefork" ? "TheFork" : t === "opentable" ? "OpenTable" : "Zenchef"} refusé : collez l'adresse https de la page de votre restaurant sur ce site.`,
      );
    urls[t] = ok;
  }
  const targets = {} as Record<BookingPlacement, BookingTarget>;
  for (const p of BOOKING_PLACEMENTS) {
    const v = d[p.code];
    if (!isBookingTarget(v)) throw new BookingChannelError("Canal inconnu.");
    if (v !== "altair" && !urls[v])
      throw new BookingChannelError(
        `${p.label} : renseignez d'abord le lien de votre page ${v === "thefork" ? "TheFork" : v === "opentable" ? "OpenTable" : "Zenchef"}.`,
      );
    targets[p.code] = v;
  }
  const values = {
    instagramTarget: targets.instagram,
    googleTarget: targets.google,
    siteTarget: targets.site,
    theforkUrl: urls.thefork,
    opentableUrl: urls.opentable,
    zenchefUrl: urls.zenchef,
    updatedBy: ctx.userId,
    updatedAt: new Date(),
  };
  await dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(BC)
      .where(and(eq(BC.establishmentId, d.establishmentId), eq(BC.organizationId, ctx.organizationId)));
    await tx
      .insert(BC)
      .values({ establishmentId: d.establishmentId, organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({
        target: BC.establishmentId,
        set: values,
        where: eq(BC.organizationId, ctx.organizationId),
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "reservation.booking_channels",
      entityType: "establishment",
      entityId: d.establishmentId,
      before: before
        ? { instagram: before.instagramTarget, google: before.googleTarget, site: before.siteTarget }
        : null,
      after: { ...targets, links: PARTNER_TARGETS.filter((t) => !!urls[t]) },
    });
  });
  return targets;
}

/**
 * Lien public du bouton : établissement retrouvé par le jeton de sa page de réservation, destination résolue, clic compté.
 * Renvoie l'adresse vers laquelle rediriger, ou null (lien inconnu, aucun canal disponible).
 */
export async function resolveBookingButton(
  token: string,
  placement: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  /** Faux pour un robot ou un aperçu de lien : il est redirigé, sans compter comme un client. */
  count = true,
): Promise<{ url: string; target: BookingTarget } | null> {
  if (!isLinkPlacement(placement) || !token || token.length > 64 || !/^[\w-]+$/.test(token)) return null;
  const RS = schema.reservationSettings;
  const [r] = await dbx
    .select({ est: RS.establishmentId, org: RS.organizationId, ch: BC })
    .from(RS)
    .leftJoin(BC, eq(BC.establishmentId, RS.establishmentId))
    .where(eq(RS.onlineToken, token))
    .limit(1);
  if (!r) return null;
  const choice = choiceOf(r.ch ?? undefined, await isPublicBookingOpen(token, dbx));
  const res = resolveTarget(choice, placement);
  if (!res) return null;
  const url =
    res.target === "altair"
      ? `/reserver/${token}?via=${placement}`
      : withUtm(choice.urls[res.target as PartnerTarget]!, placement);
  if (!count) return { url, target: res.target };
  // Compter le clic ne doit jamais empêcher le client d'arriver chez la plateforme choisie (C04-120).
  await dbx
    .insert(CLICKS)
    .values({
      establishmentId: r.est,
      organizationId: r.org,
      day: todayParis(now),
      placement,
      target: res.target,
      clicks: 1,
    })
    .onConflictDoUpdate({
      target: [CLICKS.establishmentId, CLICKS.day, CLICKS.placement, CLICKS.target],
      set: { clicks: sql`${CLICKS.clicks} + 1` },
    })
    .catch(logged("clic du bouton Réserver", undefined));
  return { url, target: res.target };
}

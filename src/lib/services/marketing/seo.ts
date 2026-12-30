/**
 * Référencement (v0.112) : fiche unique par établissement, reprise automatiquement des données d'ALTAIR
 * (établissement, services de réservation, réservation en ligne, avis), balisage schema.org, fiche texte pour les annuaires
 * et les assistants IA, contrôle de visibilité et suivi des annuaires (signalés « à corriger » quand une information change).
 * Aucune API d'annuaire ni de moteur n'est reliée : rien n'est publié, aucun classement n'est inventé.
 */
import { parAffichage } from "@/lib/cache/par-affichage";
import { and, eq, gte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { percentFigure } from "@/lib/reports/closing";
import {
  DESCRIPTION_MAX,
  LINK_KEYS,
  PRICE_RANGES,
  auditChecks,
  auditScore,
  draftDescription,
  isDirectory,
  napHash,
  openingHours,
  plainProfile,
  restaurantJsonLd,
  suggestKeywords,
  type SeoInput,
} from "@/lib/seo/rules";
import { closedStatus, upcomingSpecialDays } from "@/lib/seo/opening-ld";
import { todayParis } from "@/lib/web/scope";
import { DIRECTORY_CATALOG, detectListings, listingState } from "@/lib/seo/directories";
import { normalizePhone } from "@/lib/reservations/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { siteBookingUrl } from "@/lib/services/reservations/booking-channels";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { GOOGLE_LISTING_PROVIDER as GOOGLE_PROVIDER } from "@/lib/services/marketing/google-review-cleanup";

/** Fournisseur de la connexion Meta (Réseaux sociaux, social.ts). */
const META_PROVIDER = "meta";
import { requireEstablishment } from "@/lib/services/core/scope";
import { hasHours, hoursHash, shownHours, weekFromServices } from "@/lib/seo/consistency";
import type { GoogleInsights } from "@/lib/google/insights";
import { DomainError } from "@/lib/errors";
import { googleReviewUri } from "@/lib/services/marketing/google-connection";

export class SeoError extends DomainError {}

const url = z
  .string()
  .trim()
  .max(300, "Lien trop long")
  .refine(
    (v) => v === "" || (v.length <= 300 && /^https:\/\/[^\s]+\.[^\s]+$/i.test(v)),
    "Lien invalide (il doit commencer par https://)",
  );
const list = (max: number, each: number, label: string) =>
  z
    .string()
    .max(2000, `${label} : 2 000 caractères au plus en tout.`)
    .transform((v) => [
      ...new Set(
        v
          .split(/[,;\n]/)
          .map((x) => x.trim())
          .filter(Boolean),
      ),
    ])
    .refine((a) => a.length <= max, `${label} : ${max} au plus`)
    .refine((a) => a.every((x) => x.length <= each), `${label} : ${each} caractères au plus chacun`);

export const seoProfileSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  description: z.string().trim().max(DESCRIPTION_MAX, `Description : ${DESCRIPTION_MAX} caractères au plus`),
  cuisines: list(5, 40, "Cuisines"),
  priceRange: z
    .string()
    .refine((v) => v === "" || (PRICE_RANGES as readonly string[]).includes(v), "Gamme de prix invalide"),
  phone: z.string().trim().max(30, "Un seul numéro de téléphone dans cette case (ex. 06 12 34 56 78)."),
  email: z
    .string()
    .trim()
    .max(200, "Adresse e-mail trop longue : 200 caractères au plus.")
    .refine(
      (v) => v === "" || z.string().email().safeParse(v).success,
      "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).",
    ),
  website: url,
  menuUrl: url,
  links: z
    .record(z.string(), url)
    .refine((o) => Object.keys(o).every((k) => LINK_KEYS.some((l) => l.code === k)), "Réseau inconnu"),
  keywords: list(15, 60, "Mots-clés"),
});
export type SeoProfileInput = z.input<typeof seoProfileSchema>;

const nul = (v: string) => (v === "" ? null : v);

/** Champs repris de la fiche Google : quand elle est reliée, ils s'enregistrent partie par partie (v0.629.1), pas ici. */
export type GoogleOwnedField = "description" | "phone" | "website";

export async function saveSeoProfile(
  ctx: AccessContext,
  input: SeoProfileInput,
  dbx: DB = defaultDb,
  keep: readonly GoogleOwnedField[] = [],
  /** Champs que la personne n'a pas touchés (`link_<réseau>` pour un lien) : un collègue a pu les changer entre-temps. */
  inchanges: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "marketing.manage");
  // Le site repris de Google peut commencer par http:// : non touché, il ne bloque pas l'enregistrement du reste.
  const v = seoProfileSchema.parse(inchanges.has("website") ? { ...input, website: "" } : input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  let phone: string | null = null;
  if (v.phone) {
    phone = normalizePhone(v.phone);
    if (!phone) throw new SeoError("Numéro de téléphone mal écrit (ex. 06 12 34 56 78).");
  }
  const sp = schema.seoProfiles;
  const all = {
    description: nul(v.description),
    cuisines: v.cuisines,
    priceRange: nul(v.priceRange),
    phone,
    email: nul(v.email),
    website: nul(v.website),
    menuUrl: nul(v.menuUrl),
    links: Object.fromEntries(Object.entries(v.links).filter(([, u]) => u)),
    keywords: v.keywords,
    updatedBy: ctx.userId,
    updatedAt: new Date(),
  };
  // Champs gardés tels quels (fiche Google reliée : ils ont leur propre bouton « Enregistrer »).
  const values = Object.fromEntries(
    Object.entries(all).filter(([k]) => !(keep as readonly string[]).includes(k) && !inchanges.has(k)),
  ) as typeof all;
  return dbx.transaction(async (tx) => {
    // Deux personnes sur la même fiche : la seconde repart de ce que la première a enregistré (C12-018).
    await unSeulGeste(tx, `fiche-seo:${v.establishmentId}`);
    const [cur] = await tx
      .select({ id: sp.id, links: sp.links })
      .from(sp)
      .where(and(eq(sp.organizationId, ctx.organizationId), eq(sp.establishmentId, v.establishmentId)));
    if (cur) {
      const links: Record<string, string> = {};
      for (const { code } of LINK_KEYS) {
        const u = inchanges.has(`link_${code}`) ? cur.links[code] : v.links[code];
        if (u) links[code] = u;
      }
      values.links = links;
    }
    const [row] = cur
      ? await tx.update(sp).set(values).where(eq(sp.id, cur.id)).returning()
      : await tx
          .insert(sp)
          .values({ organizationId: ctx.organizationId, establishmentId: v.establishmentId, ...values })
          .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "seo.profile.save",
      entityType: "seo_profile",
      entityId: row!.id,
      after: { establishmentId: v.establishmentId },
    });
    return row!;
  });
}

/**
 * Une seule partie reprise de la fiche Google (v0.629.1, demande de Jonas : « modifier ce que je veux et enregistrer
 * qu'une catégorie ») : la copie ALTAIR de ce champ seulement, les autres ne bougent pas.
 */
export async function saveSeoProfileField(
  ctx: AccessContext,
  establishmentId: string,
  field: GoogleOwnedField,
  raw: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = raw.trim();
  let value: string | null = t || null;
  if (field === "description" && t.length > DESCRIPTION_MAX)
    throw new SeoError(`Description : ${DESCRIPTION_MAX} caractères au plus`);
  if (field === "phone" && t) {
    value = normalizePhone(t);
    if (!value) throw new SeoError("Numéro de téléphone mal écrit (ex. 06 12 34 56 78).");
  }
  if (field === "website" && t && !/^https?:\/\/\S+$/.test(t))
    throw new SeoError("Site internet : adresse commençant par https://.");
  const sp = schema.seoProfiles;
  return dbx.transaction(async (tx) => {
    // Deux personnes sur la même fiche : la seconde repart de ce que la première a enregistré (C12-018).
    await unSeulGeste(tx, `fiche-seo:${establishmentId}`);
    const [cur] = await tx
      .select({ id: sp.id })
      .from(sp)
      .where(and(eq(sp.organizationId, ctx.organizationId), eq(sp.establishmentId, establishmentId)));
    const set = { [field]: value, updatedBy: ctx.userId, updatedAt: new Date() };
    const [row] = cur
      ? await tx.update(sp).set(set).where(eq(sp.id, cur.id)).returning({ id: sp.id })
      : await tx
          .insert(sp)
          .values({ organizationId: ctx.organizationId, establishmentId, ...set })
          .returning({ id: sp.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "seo.profile.field",
      entityType: "seo_profile",
      entityId: row!.id,
      after: { establishmentId, field },
    });
  });
}

/** Fiche de référence : la fiche ALTAIR, complétée par la fiche Google reliée. */
function seoInput(
  own: Pick<SeoInput, "name" | "addressLine" | "postalCode" | "city" | "phone" | "website">,
  profile: typeof schema.seoProfiles.$inferSelect | undefined,
  services: (typeof schema.reservationServices.$inferSelect)[],
  insights: GoogleInsights | null,
  bookingUrl: SeoInput["bookingUrl"],
): SeoInput {
  const googleWeek = insights?.info?.week ?? null;
  return {
    ...own,
    ...contactShown(profile, insights?.info),
    email: profile?.email ?? null,
    cuisines: profile?.cuisines ?? [],
    priceRange: profile?.priceRange ?? null,
    menuUrl: profile?.menuUrl ?? null,
    links: profile?.links ?? {},
    keywords: profile?.keywords ?? [],
    hours: shownHours(googleWeek, openingHours(services)),
    // Fermeture et jours particuliers de la fiche Google : le balisage et le texte à copier les disent aussi.
    specialDays: upcomingSpecialDays(insights?.info?.specialDays, todayParis()),
    closed: closedStatus(insights?.info?.openStatus),
    bookingUrl,
  };
}

/** Données réunies automatiquement depuis les autres modules. */
async function collect(ctx: AccessContext, establishmentId: string, today: string, origin: string | null, dbx: DB) {
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const sp = schema.seoProfiles,
    rs = schema.reservationServices,
    rep = schema.reputationSettings,
    rv = schema.reviews;
  const since = new Date(new Date(`${today}T00:00:00Z`).getTime() - 89 * 86_400_000).toISOString().slice(0, 10);
  const [[profile], services, bookingUrl, [repS], [reviews], listings] = await Promise.all([
    dbx
      .select()
      .from(sp)
      .where(and(eq(sp.organizationId, ctx.organizationId), eq(sp.establishmentId, establishmentId))),
    dbx
      .select()
      .from(rs)
      .where(
        and(eq(rs.organizationId, ctx.organizationId), eq(rs.establishmentId, establishmentId), eq(rs.active, true)),
      ),
    // Même destination que le bouton du site : page ALTAIR ou plateforme choisie (C04-351).
    siteBookingUrl(ctx.organizationId, establishmentId, origin, dbx),
    dbx
      .select({ reviewUrl: rep.reviewUrl })
      .from(rep)
      .where(and(eq(rep.organizationId, ctx.organizationId), eq(rep.establishmentId, establishmentId))),
    dbx
      .select({
        n: sql<number>`count(*)::int`,
        replied: sql<number>`count(*) filter (where ${rv.repliedAt} is not null)::int`,
      })
      .from(rv)
      .where(
        and(
          eq(rv.organizationId, ctx.organizationId),
          eq(rv.establishmentId, establishmentId),
          gte(rv.reviewedOn, since),
        ),
      ),
    dbx
      .select()
      .from(schema.seoListings)
      .where(
        and(
          eq(schema.seoListings.organizationId, ctx.organizationId),
          eq(schema.seoListings.establishmentId, establishmentId),
        ),
      ),
  ]);
  const IC = schema.integrationConnections,
    bc = schema.bookingChannels;
  const [[channels], sources, conns] = await Promise.all([
    dbx
      .select()
      .from(bc)
      .where(and(eq(bc.organizationId, ctx.organizationId), eq(bc.establishmentId, establishmentId))),
    dbx
      .selectDistinct({ source: rv.source })
      .from(rv)
      .where(and(eq(rv.organizationId, ctx.organizationId), eq(rv.establishmentId, establishmentId))),
    dbx
      .select({ provider: IC.provider, status: IC.status, publicConfig: IC.publicConfig })
      .from(IC)
      .where(and(eq(IC.organizationId, ctx.organizationId), eq(IC.establishmentId, establishmentId))),
  ]);
  const google = conns.find((c) => c.provider === GOOGLE_PROVIDER && c.status !== "disabled");
  const detected = detectListings({
    links: profile?.links ?? {},
    booking: {
      thefork: channels?.theforkUrl ?? null,
      opentable: channels?.opentableUrl ?? null,
      zenchef: channels?.zenchefUrl ?? null,
    },
    reviewSources: sources.map((x) => x.source),
    googleLocation: ((google?.publicConfig ?? {}) as { locationName?: string | null }).locationName ?? null,
    metaConnected: conns.some((c) => c.provider === META_PROVIDER && c.status === "connected"),
  });
  // Horaires de référence : ceux de la fiche Google reliée (relevés par la synchronisation), sinon les services de réservation.
  const insights = ((google?.publicConfig ?? {}) as { insights?: GoogleInsights | null }).insights ?? null;
  const own = {
    name: est.name,
    addressLine: est.addressLine,
    postalCode: est.postalCode,
    city: est.city,
    phone: profile?.phone ?? null,
    website: profile?.website ?? null,
  };
  const input = seoInput(own, profile, services, insights, bookingUrl);
  const hash = napHash(input);
  // Empreinte des vérifications faites avant que la fiche Google complète la fiche ALTAIR : elles restent valables.
  const hashes = [hash, napHash(own)];
  const shown = weekFromServices(input.hours);
  const refWeek = hasHours(shown) ? shown : null;
  return {
    est,
    profile: profile ?? null,
    input,
    hash,
    hashes,
    services,
    hoursFromGoogle: hasHours(insights?.info?.week ?? null),
    refWeek,
    hoursHash: hoursHash(refWeek),
    insights,
    google: google ?? null,
    listings,
    detected,
    // Fiche Google reliée : son lien « laisser un avis » sert déjà partout ailleurs (C04-085), il compte donc ici aussi.
    reviewUrl: googleReviewUri(google ?? null) ?? repS?.reviewUrl ?? null,
    recentReviews: reviews?.n ?? 0,
    repliedRecentReviews: reviews?.replied ?? 0,
    since,
  };
}

export async function getSeo(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  origin: string | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  const d = await collect(ctx, establishmentId, today, origin, dbx);
  const listings = d.listings.map((l) => ({
    ...l,
    stale: l.status === "en_ligne" && (!d.hashes.includes(l.napHash ?? "") || l.mismatches.length > 0),
  }));
  const directories = DIRECTORY_CATALOG.map((def) => {
    const row = listings.find((l) => l.directory === def.code);
    const det = d.detected[def.code] ?? null;
    return {
      def,
      row: row ?? null,
      detection: det,
      state: listingState(row, !!det),
      url: row?.url ?? det?.url ?? null,
    };
  });
  /** Présences confirmées ou détectées automatiquement (comptent pour le score). */
  const presence = directories
    .filter((x) => x.state === "inscrit" || x.state === "a_jour_detecte" || x.state === "a_mettre_a_jour")
    .map((x) => ({ directory: x.def.code, status: "en_ligne", stale: x.state === "a_mettre_a_jour" }));
  const checks = auditChecks({
    input: d.input,
    establishmentId,
    listings: presence,
    reviewUrl: d.reviewUrl,
    recentReviews: d.recentReviews,
    repliedRecentReviews: d.repliedRecentReviews,
    googleLinked: !!(d.google?.publicConfig as { locationName?: string | null } | null)?.locationName,
    google: d.insights?.info
      ? {
          phone: d.insights.info.phone,
          website: d.insights.info.website,
          description: d.insights.info.description,
          hasHours: hasHours(d.insights.info.week ?? null),
        }
      : null,
  });
  const sc = auditScore(checks);
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const score = percentFigure("seo.score", "Fiche complète", sc.earned, sc.total, {
    period: { from: today, to: today },
    formula: "points des critères remplis ÷ points de tous les critères × 100 (critères pondérés de 1 à 3)",
    status: "estimated",
    reliability: "medium",
    sources: [
      "Fiche Référencement",
      "Établissement",
      "Services de réservation",
      "Réputation (avis saisis ou importés)",
      "Annuaires cochés par l'équipe",
      "Fiche Google reliée (dernière lecture)",
    ],
    isDemo: !!org?.isDemo,
    warnings: [
      "Contrôle de complétude de la fiche : ce n'est pas une position dans Google. Elle compte pour 40 points du score SEO local (page Mots-clés).",
    ],
  });
  return {
    establishment: d.est,
    profile: d.profile,
    input: d.input,
    napHash: d.hash,
    /** Le site a-t-il été vérifié avec les informations d'aujourd'hui ? */
    sameNap: (h: string | null) => !!h && d.hashes.includes(h),
    services: d.services,
    hoursFromGoogle: d.hoursFromGoogle,
    refWeek: d.refWeek,
    hoursHash: d.hoursHash,
    insights: d.insights,
    google: d.google,
    listings,
    directories,
    checks,
    score,
    jsonLd: restaurantJsonLd(d.input),
    plain: plainProfile(d.input),
    suggestions: {
      keywords: suggestKeywords(
        d.input.city,
        d.input.cuisines,
        d.input.hours.length > 0 && !d.input.hours.some((h) => h.day === 7),
      ).filter((k) => !d.input.keywords.includes(k)),
      description: d.input.description ? null : draftDescription(d.input),
    },
  };
}

/** Une personne a vérifié le site : inscrit (avec les informations actuelles), absent (à faire) ou non concerné. */
export async function markListing(
  ctx: AccessContext,
  input: { establishmentId: string; directory: string; status: string; url?: string | null },
  today: string,
  origin: string | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  const v = z
    .object({
      establishmentId: z.string().uuid("Établissement obligatoire"),
      directory: z.string().refine(isDirectory, "Annuaire inconnu"),
      status: z.enum(["en_ligne", "absent", "non_concerne"], { message: "État invalide" }),
      url: url.optional().nullable(),
    })
    .parse(input);
  const d = await collect(ctx, v.establishmentId, today, origin, dbx);
  const sl = schema.seoListings;
  const values = {
    status: v.status,
    url: v.url ? v.url : null,
    napHash: v.status === "en_ligne" ? d.hash : null,
    hoursHash: v.status === "en_ligne" ? d.hoursHash : null,
    mismatches: [] as string[],
    checkedBy: ctx.userId,
    checkedAt: new Date(),
  };
  const row = await dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(sl)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: v.establishmentId,
        directory: v.directory,
        ...values,
      })
      .onConflictDoUpdate({ target: [sl.establishmentId, sl.directory], set: values })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "seo.listing.check",
      entityType: "seo_listing",
      entityId: row!.id,
      after: { directory: v.directory, status: v.status },
    });
    return row;
  });
  return row!;
}

/**
 * Téléphone, site et description montrés aux clients : ceux de la fiche ALTAIR, sinon ceux de la fiche Google reliée (le
 * restaurant les a déjà publiés là-bas : rien à ressaisir). Ne remplace jamais une information saisie dans ALTAIR.
 */
export function contactShown(
  profile: { phone: string | null; website: string | null; description: string | null } | null | undefined,
  info: Partial<Pick<NonNullable<GoogleInsights["info"]>, "phone" | "website" | "description">> | null | undefined,
) {
  return {
    phone: profile?.phone ?? (info?.phone ? (normalizePhone(info.phone) ?? info.phone) : null),
    website: profile?.website ?? (/^https?:\/\//i.test(info?.website ?? "") ? info!.website! : null),
    description: profile?.description ?? info?.description ?? null,
  };
}

/** Horaires de la fiche Google reliée (dernière lecture), null sinon. */
export async function googleListingWeek(organizationId: string, establishmentId: string, dbx: DB = defaultDb) {
  return (await googleListingInfo(organizationId, establishmentId, dbx))?.week ?? null;
}

/** Informations de la fiche Google reliée (dernière lecture), null sinon. */
export function googleListingInfo(
  organizationId: string,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<GoogleInsights["info"] | null> {
  const IC = schema.integrationConnections;
  return parAffichage(dbx, ["fiche Google", organizationId, establishmentId], async () => {
    const [c] = await dbx
      .select({ publicConfig: IC.publicConfig })
      .from(IC)
      .where(
        and(
          eq(IC.organizationId, organizationId),
          eq(IC.establishmentId, establishmentId),
          eq(IC.provider, GOOGLE_PROVIDER),
          ne(IC.status, "disabled"),
        ),
      );
    return ((c?.publicConfig ?? {}) as { insights?: GoogleInsights | null }).insights?.info ?? null;
  });
}

/** Numéro public du restaurant (fiche ALTAIR, sinon fiche Google reliée), pour les pages sans balisage. */
export async function publicPhone(establishmentId: string, organizationId: string, dbx: DB = defaultDb) {
  const sp = schema.seoProfiles;
  const [[p], info] = await Promise.all([
    dbx
      .select()
      .from(sp)
      .where(and(eq(sp.establishmentId, establishmentId), eq(sp.organizationId, organizationId))),
    googleListingInfo(organizationId, establishmentId, dbx),
  ]);
  return contactShown(p, info).phone;
}

/** Balisage JSON-LD pour la page publique de réservation (aucune donnée privée : seulement la fiche publique). */
export async function publicJsonLd(
  establishmentId: string,
  organizationId: string,
  bookingUrl: string,
  dbx: DB = defaultDb,
) {
  const [est] = await dbx
    .select()
    .from(schema.establishments)
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, organizationId)),
    );
  if (!est) return null;
  const sp = schema.seoProfiles,
    rs = schema.reservationServices;
  const [[p], info, services] = await Promise.all([
    dbx.select().from(sp).where(eq(sp.establishmentId, establishmentId)),
    googleListingInfo(organizationId, establishmentId, dbx),
    dbx
      .select()
      .from(rs)
      .where(and(eq(rs.establishmentId, establishmentId), eq(rs.active, true))),
  ]);
  return restaurantJsonLd({
    name: est.name,
    addressLine: est.addressLine,
    postalCode: est.postalCode,
    city: est.city,
    ...contactShown(p, info),
    email: p?.email ?? null,
    cuisines: p?.cuisines ?? [],
    priceRange: p?.priceRange ?? null,
    menuUrl: p?.menuUrl ?? null,
    links: p?.links ?? {},
    keywords: [],
    hours: shownHours(info?.week, openingHours(services)),
    specialDays: upcomingSpecialDays(info?.specialDays, todayParis()),
    closed: closedStatus(info?.openStatus),
    bookingUrl,
  });
}

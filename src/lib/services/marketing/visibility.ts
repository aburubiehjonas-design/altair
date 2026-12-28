/**
 * Visible partout (v0.398, Marketing › Google › Partout) :
 * 1. Cohérence : fiche de référence (établissement + fiche Référencement + horaires) comparée toute seule à la fiche Google
 *    (API Business Profile, relue en direct) ; autres sites vérifiés d'un geste (« Identique » ou ce qui diffère).
 * 2. Page publique du restaurant /restaurant/[adresse], indexée par Google une fois mise en ligne.
 * Rien n'est lu sur les autres sites (pas d'aspiration) ; rien n'est publié sans geste de l'équipe.
 */
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  bookingConflicts,
  compareNap,
  hasHours,
  hoursLine,
  isNapField,
  NAP_FIELDS,
  shownHours,
  weekFromServices,
  type FieldCompare,
  type NapRecord,
} from "@/lib/seo/consistency";
import { closedStatus, upcomingSpecialDays } from "@/lib/seo/opening-ld";
import { todayParis } from "@/lib/web/scope";
import { restaurantSlug, SLUG_RE } from "@/lib/seo/public-page";
import { isDirectory, openingHours } from "@/lib/seo/rules";
import type { WeekHours } from "@/lib/google/fiche-edit";
import { siteUrl } from "@/lib/site/url";
import { withoutTenant } from "@/lib/db/tenant";
import { contactShown, getSeo, googleListingInfo } from "@/lib/services/marketing/seo";
import { getGoogleFicheEdit } from "@/lib/services/marketing/google-fiche-edit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { siteBookingUrl } from "@/lib/services/reservations/booking-channels";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { DomainError } from "@/lib/errors";

export class VisibilityError extends DomainError {}

export const publicRestaurantUrl = (slug: string) => `${siteUrl()}/restaurant/${slug}`;

export type SiteCheck = "ok" | "a_corriger" | "a_verifier";

export async function getVisibility(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  origin: string | null,
  dbx: DB = defaultDb,
) {
  const seo = await getSeo(ctx, establishmentId, today, origin, dbx);
  const i = seo.input;
  const address = [i.addressLine, [i.postalCode, i.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;

  // Google : fiche relue en direct, comparée champ par champ.
  const gg = await getGoogleFicheEdit(ctx, establishmentId, dbx);
  const gf = gg.linked ? gg.fiche : null;
  const reference: NapRecord = {
    name: i.name,
    address,
    phone: seo.profile?.phone ?? seo.establishment.contactPhone ?? i.phone,
    website: i.website,
    hours: gf?.hasHours ? gf.hours : seo.refWeek,
  };
  const google: { linked: boolean; error: string | null; fields: FieldCompare[] | null } = {
    linked: gg.linked,
    error: gg.linked ? gg.error : null,
    fields: gf
      ? compareNap(
          // Une information reprise de Google ne se compare pas à elle-même : elle ne donne pas de point.
          {
            ...reference,
            phone: seo.profile?.phone ?? seo.establishment.contactPhone ?? null,
            website: seo.profile?.website ?? null,
          },
          {
            name: gf.title,
            address: gf.address,
            phone: gf.phone || null,
            website: gf.website || null,
            hours: gf.hasHours ? gf.hours : null,
          },
        )
      : null,
  };

  // Horaires Google contre services de réservation : seulement une vraie contradiction (fermé, ou arrivée hors ouverture).
  const days = gf?.hasHours && seo.services.length ? bookingConflicts(seo.services, gf.hours) : [];
  if (days.length)
    google.fields = google.fields!.map((x) =>
      x.field === "hours"
        ? {
            ...x,
            state: "different",
            reference: hoursLine(weekFromServices(openingHours(seo.services))),
            days,
            booking: true,
          }
        : x,
    );

  // Autres sites où le restaurant est présent (coché ou détecté), Google à part.
  const sites = seo.directories
    .filter(
      (x) =>
        x.def.code !== "google" &&
        (x.state === "inscrit" || x.state === "a_jour_detecte" || x.state === "a_mettre_a_jour"),
    )
    .map((x) => {
      const r = x.row;
      const check: SiteCheck =
        r?.status === "en_ligne" && r.mismatches.length
          ? "a_corriger"
          : r?.status === "en_ligne" && seo.sameNap(r.napHash) && r.hoursHash === seo.hoursHash
            ? "ok"
            : "a_verifier";
      return {
        code: x.def.code,
        label: x.def.label,
        url: x.url ?? x.def.url,
        fixUrl: x.def.url,
        check,
        mismatches: r?.status === "en_ligne" ? r.mismatches.filter(isNapField) : [],
        checkedAt: r?.status === "en_ligne" ? r.checkedAt : null,
      };
    })
    .sort(
      (a, b) =>
        ["a_corriger", "a_verifier", "ok"].indexOf(a.check) - ["a_corriger", "a_verifier", "ok"].indexOf(b.check),
    );

  // Page publique.
  const pub = { slug: seo.profile?.publicSlug ?? null, enabled: !!seo.profile?.publicEnabled };

  return {
    establishment: seo.establishment,
    reference,
    /** Aucun horaire lu sur Google : ceux de la fiche ne sont que l'estimation tirée des services de réservation. */
    bookingOnly: !gf?.hasHours && !seo.hoursFromGoogle ? seo.services : null,
    google,
    sites,
    publicPage: { ...pub, url: pub.slug ? publicRestaurantUrl(pub.slug) : null },
    /** Description et nombre de catégories de la fiche Google lue en direct (v0.697, page Présence). */
    googleFiche: gf ? { description: gf.description || null, categories: gf.categories.length } : null,
  };
}

/** Vérification d'un site d'un geste : aucune case = identique ; sinon les informations trouvées différentes. */
export async function checkListing(
  ctx: AccessContext,
  input: { establishmentId: string; directory: string; mismatches: string[] },
  today: string,
  origin: string | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  const v = z
    .object({
      establishmentId: z.string().uuid("Établissement obligatoire"),
      directory: z.string().refine(isDirectory, "Site inconnu"),
      mismatches: z.array(z.enum(NAP_FIELDS)).max(NAP_FIELDS.length),
    })
    .parse(input);
  const seo = await getSeo(ctx, v.establishmentId, today, origin, dbx);
  const det = seo.directories.find((x) => x.def.code === v.directory);
  const sl = schema.seoListings;
  const values = {
    status: "en_ligne",
    url: det?.url ?? null,
    napHash: seo.napHash,
    hoursHash: seo.hoursHash,
    mismatches: [...new Set(v.mismatches)],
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
      action: "seo.listing.nap_check",
      entityType: "seo_listing",
      entityId: row!.id,
      after: { directory: v.directory, mismatches: values.mismatches },
    });
    return row;
  });
  return row!;
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

async function profileRow(ctx: AccessContext, establishmentId: string, dbx: DB | Tx) {
  const sp = schema.seoProfiles;
  const [cur] = await dbx
    .select()
    .from(sp)
    .where(and(eq(sp.organizationId, ctx.organizationId), eq(sp.establishmentId, establishmentId)));
  if (cur) return cur;
  const [row] = await dbx
    .insert(sp)
    .values({ organizationId: ctx.organizationId, establishmentId, updatedBy: ctx.userId })
    .returning();
  return row!;
}

/** Met en ligne (ou retire) la page publique ; l'adresse est créée une fois à partir du nom et de la ville. */
export async function setPublicPage(
  ctx: AccessContext,
  input: { establishmentId: string; enabled: boolean },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  const v = z
    .object({ establishmentId: z.string().uuid("Établissement obligatoire"), enabled: z.boolean() })
    .parse(input);
  const est = await requireEstablishment(ctx, v.establishmentId, dbx);
  // Sans isolation dès l'ouverture : l'adresse publique doit être libre dans TOUT ALTAIR, et une transaction garde
  // l'isolation avec laquelle elle s'ouvre (C13-219). Seule la fiche de ce restaurant est écrite.
  return withoutTenant(() => dbx.transaction((tx) => writePublicPage(ctx, est, v.enabled, tx)));
}

async function writePublicPage(
  ctx: AccessContext,
  est: { id: string; name: string; city: string | null },
  enabled: boolean,
  tx: Tx,
) {
  const sp = schema.seoProfiles;
  await unSeulGeste(tx, `fiche-seo:${est.id}`);
  const cur = await profileRow(ctx, est.id, tx);
  let slug = cur.publicSlug;
  if (!slug && enabled) {
    const base = restaurantSlug(est.name, est.city);
    // Deux restaurants du même nom mis en ligne au même instant : chacun son adresse.
    await unSeulGeste(tx, `page-publique:${base}`);
    // Adresse publique unique entre tous les restaurants : lecture hors organisation limitée à la colonne d'adresse.
    const taken = new Set(
      (
        await tx
          .select({ s: sp.publicSlug })
          .from(sp)
          .where(sql`${sp.publicSlug} LIKE ${`${base}%`}`)
      ).map((r) => r.s),
    );
    slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    if (!SLUG_RE.test(slug)) throw new VisibilityError("Adresse de page invalide.");
  }
  const [row] = await tx
    .update(sp)
    .set({ publicEnabled: enabled, publicSlug: slug, updatedBy: ctx.userId, updatedAt: new Date() })
    .where(eq(sp.id, cur.id))
    .returning();
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: enabled ? "seo.public_page.online" : "seo.public_page.offline",
    entityType: "seo_profile",
    entityId: cur.id,
    after: { slug },
  });
  return row!;
}

/** Organisation visible du public : ni démonstration, ni test, ni suspendue, ni supprimée. */
const liveOrg = () =>
  and(
    eq(schema.organizations.isDemo, false),
    eq(schema.organizations.isTest, false),
    isNull(schema.organizations.suspendedAt),
    isNull(schema.organizations.deletedAt),
  );

/** Page publique d'un restaurant (sans session) : seulement ce que le restaurant publie. */
export async function publicRestaurantPage(slug: string, dbx: DB = defaultDb) {
  if (!SLUG_RE.test(slug) || slug.length > 80) return null;
  const sp = schema.seoProfiles,
    E = schema.establishments,
    O = schema.organizations;
  const [r] = await dbx
    .select({ p: sp, e: E })
    .from(sp)
    .innerJoin(E, eq(E.id, sp.establishmentId))
    .innerJoin(O, eq(O.id, sp.organizationId))
    .where(
      and(eq(sp.publicSlug, slug), eq(sp.publicEnabled, true), eq(E.organizationId, sp.organizationId), liveOrg()),
    );
  if (!r) return null;
  const org = r.p.organizationId,
    est = r.e.id;
  const RS = schema.reservationServices,
    AP = schema.allergenPages;
  const [services, bookingUrl, [allergen], info] = await Promise.all([
    dbx
      .select()
      .from(RS)
      .where(and(eq(RS.organizationId, org), eq(RS.establishmentId, est), eq(RS.active, true))),
    siteBookingUrl(org, est, siteUrl(), dbx),
    dbx
      .select({ token: AP.token })
      .from(AP)
      .where(and(eq(AP.organizationId, org), eq(AP.establishmentId, est), eq(AP.enabled, true))),
    googleListingInfo(org, est, dbx),
  ]);
  const shown = weekFromServices(shownHours(info?.week, openingHours(services)));
  const hours: WeekHours | null = hasHours(shown) ? shown : null;
  const p = r.p;
  const shownContact = contactShown(p, info);
  return {
    slug,
    name: r.e.name,
    description: shownContact.description,
    addressLine: r.e.addressLine,
    postalCode: r.e.postalCode,
    city: r.e.city,
    phone: shownContact.phone,
    // Fiche Google qui renvoie vers cette page même : pas de lien vers soi.
    website: shownContact.website?.includes(`/restaurant/${slug}`) ? null : shownContact.website,
    cuisines: p.cuisines,
    priceRange: p.priceRange,
    hours,
    specialDays: upcomingSpecialDays(info?.specialDays, todayParis()),
    closed: closedStatus(info?.openStatus),
    // Fermé définitivement sur Google : plus de bouton « Réserver ».
    bookingUrl: closedStatus(info?.openStatus) === "definitif" ? null : bookingUrl,
    menuUrl: p.menuUrl,
    allergenToken: allergen?.token ?? null,
    links: Object.entries(p.links).filter(
      (e): e is [string, string] => typeof e[1] === "string" && /^https:\/\//.test(e[1]),
    ),
    updatedAt: p.updatedAt,
  };
}

/** Pages publiques en ligne, pour le plan du site. */
export async function publishedRestaurantSlugs(dbx: DB = defaultDb) {
  const sp = schema.seoProfiles,
    O = schema.organizations;
  return dbx
    .select({ slug: sp.publicSlug, updatedAt: sp.updatedAt })
    .from(sp)
    .innerJoin(O, eq(O.id, sp.organizationId))
    .where(and(eq(sp.publicEnabled, true), isNotNull(sp.publicSlug), liveOrg()))
    .limit(5000);
}

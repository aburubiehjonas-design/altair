/**
 * Page publique du restaurant (v0.398) : /restaurant/[adresse], ouverte aux moteurs de recherche quand le restaurant la met
 * en ligne. Contenu = la fiche du restaurant (ses propres données), jamais de note ni d'avis (Google interdit de
 * s'attribuer ses propres avis dans le balisage).
 */
import { DAYS, type WeekHours } from "@/lib/google/fiche-edit";
import { slotLd, specialDaysLd, type ClosedStatus, type PublicSpecialDay } from "./opening-ld";

/** Adresse lisible : « le-bistrot-de-paul-lyon ». */
export function restaurantSlug(name: string, city: string | null): string {
  const base = [name, city]
    .filter(Boolean)
    .join(" ")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return base || "restaurant";
}
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const SCHEMA_DAY: Record<(typeof DAYS)[number], string> = {
  MONDAY: "Monday",
  TUESDAY: "Tuesday",
  WEDNESDAY: "Wednesday",
  THURSDAY: "Thursday",
  FRIDAY: "Friday",
  SATURDAY: "Saturday",
  SUNDAY: "Sunday",
};

export interface PublicRestaurant {
  name: string;
  description: string | null;
  addressLine: string | null;
  postalCode: string | null;
  city: string | null;
  phone: string | null;
  website: string | null;
  cuisines: readonly string[];
  priceRange: string | null;
  hours: WeekHours | null;
  /** Jours particuliers et fermeture de la fiche Google reliée. */
  specialDays?: readonly PublicSpecialDay[];
  closed?: ClosedStatus;
  bookingUrl: string | null;
  menuUrl: string | null;
  links: readonly string[];
}

/** Balisage schema.org « Restaurant » de la page publique (aucune note, aucun avis). */
export function publicRestaurantLd(r: PublicRestaurant, pageUrl: string): Record<string, unknown> {
  const ld: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    "@id": `${pageUrl}#restaurant`,
    name: r.name,
    url: pageUrl,
  };
  if (r.description) ld.description = r.description;
  if (r.addressLine || r.city)
    ld.address = {
      "@type": "PostalAddress",
      ...(r.addressLine ? { streetAddress: r.addressLine } : {}),
      ...(r.postalCode ? { postalCode: r.postalCode } : {}),
      ...(r.city ? { addressLocality: r.city } : {}),
      addressCountry: "FR",
    };
  if (r.phone) ld.telephone = r.phone;
  if (r.cuisines.length) ld.servesCuisine = [...r.cuisines];
  if (r.priceRange) ld.priceRange = r.priceRange;
  if (r.menuUrl) ld.hasMenu = r.menuUrl;
  if (r.bookingUrl && r.closed !== "definitif") {
    ld.acceptsReservations = true;
    ld.potentialAction = { "@type": "ReserveAction", target: r.bookingUrl };
  }
  // Fiche marquée fermée : annoncer les horaires habituels ferait venir des clients devant une porte close.
  if (r.hours && !r.closed) {
    const spec = DAYS.flatMap((d) =>
      r.hours![d].map((s) => ({
        ...slotLd(s),
        dayOfWeek: `https://schema.org/${SCHEMA_DAY[d]}`,
      })),
    );
    if (spec.length) ld.openingHoursSpecification = spec;
    if (r.specialDays?.length) ld.specialOpeningHoursSpecification = specialDaysLd(r.specialDays);
  }
  const sameAs = [...(r.website ? [r.website] : []), ...r.links];
  if (sameAs.length) ld.sameAs = [...new Set(sameAs)];
  return ld;
}

/** Lien d'itinéraire (Google Maps, adresse seule, URL officielle « Maps URLs »). */
export const directionsUrl = (address: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

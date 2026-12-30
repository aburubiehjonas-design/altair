import { hoursText, type SeoInput } from "@/lib/seo/rules";
import { type CopyField } from "@/lib/seo/directories";

export const btn =
  "inline-flex h-11 items-center justify-center rounded-btn px-3 text-sm font-semibold disabled:opacity-50 lg:h-9";
export const area =
  "w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm field-sizing-content";
export const FIELD_LABELS: Record<CopyField, string> = {
  name: "Nom",
  address: "Adresse",
  phone: "Téléphone",
  website: "Site internet",
  email: "E-mail",
  description: "Description",
  cuisines: "Cuisine",
  price: "Gamme de prix",
  hours: "Horaires",
  booking: "Lien de réservation",
  menu: "Lien de la carte",
};
export function fieldValue(f: CopyField, i: SeoInput): string | null {
  switch (f) {
    case "name":
      return i.name;
    case "address":
      return [i.addressLine, [i.postalCode, i.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;
    case "phone":
      return i.phone;
    case "website":
      return i.website;
    case "email":
      return i.email;
    case "description":
      return i.description;
    case "cuisines":
      return i.cuisines.length ? i.cuisines.join(", ") : null;
    case "price":
      return i.priceRange;
    case "hours":
      return i.hours.length ? hoursText(i.hours).join("\n") : null;
    case "booking":
      return i.bookingUrl;
    case "menu":
      return i.menuUrl;
  }
}
export const STATUS_FILTERS = [
  { code: "", label: "Tous" },
  { code: "a_faire", label: "À faire" },
  { code: "a_mettre_a_jour", label: "À mettre à jour" },
  { code: "inscrit", label: "Inscrits" },
] as const;
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
export const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric" });

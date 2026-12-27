/** Photos de la fiche Google (v0.916) : règles sans base ni réseau. */
export const LISTING_CATEGORIES = [
  { code: "FOOD_AND_DRINK", label: "Plats et boissons" },
  { code: "MENU", label: "Carte" },
  { code: "INTERIOR", label: "Salle" },
  { code: "EXTERIOR", label: "Façade et terrasse" },
  { code: "TEAMS", label: "Équipe" },
  { code: "AT_WORK", label: "En cuisine" },
  { code: "ADDITIONAL", label: "Autre" },
] as const;
export type ListingCategory = (typeof LISTING_CATEGORIES)[number]["code"];
export const isListingCategory = (v: string): v is ListingCategory => LISTING_CATEGORIES.some((c) => c.code === v);
export const listingCategoryLabel = (v: string) => LISTING_CATEGORIES.find((c) => c.code === v)?.label ?? "Autre";

/** Coupure pendant la dernière étape : Google a peut-être ajouté la photo. */
export const LISTING_PHOTO_UNSURE =
  "Google n'a pas confirmé l'ajout : regardez d'abord si la photo est sur votre fiche avant de la renvoyer.";
/** Relue après l'envoi (tour 101) : refusée par le contrôle de Google, ou retirée à la main sur la fiche. */
export const LISTING_PHOTO_GONE =
  "Cette photo n'est plus sur votre fiche Google (retirée ou refusée par Google). Vous pouvez en choisir une autre ou la renvoyer.";
/** Relecture : chaque jour la première semaine, puis chaque semaine. */
export const LISTING_RECHECK_DAYS = 7;
export const LISTING_RECHECK_MAX = 10;
/** Au-delà, un envoi resté « en cours » a été interrompu. */
export const LISTING_SENDING_MINUTES = 10;

export type ListingPhotoState = "envoi" | "envoyee" | "echec";
/** État montré à l'écran : un envoi interrompu n'est jamais présenté comme en cours ni comme réussi. */
export function listingPhotoState(
  row: { status: string; lastError: string | null; updatedAt: Date },
  now: Date,
): { state: ListingPhotoState; error: string | null } {
  if (row.status === "envoyee") return { state: "envoyee", error: row.lastError };
  if (row.status === "envoi" && now.getTime() - row.updatedAt.getTime() < LISTING_SENDING_MINUTES * 60_000)
    return { state: "envoi", error: null };
  return { state: "echec", error: row.status === "envoi" ? LISTING_PHOTO_UNSURE : row.lastError };
}

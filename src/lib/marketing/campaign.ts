import { Money } from "@/lib/finance/money";
import { placerNom } from "@/lib/format/lieu";
import { leftoverMarkers } from "@/lib/reputation/reply-safety";

/**
 * Campagnes de groupe (v0.638, audit Marketing lot 5, MKX-18) : règles sans base de données.
 * Un texte écrit une fois par le siège, adapté à chaque établissement par des marqueurs, puis validé sur place
 * (les publications créées attendent la validation de l'établissement, comme toute publication « à valider »).
 */
export const CAMPAIGN_MARKERS = ["{etablissement}", "{ville}"] as const;
export const CAMPAIGN_TITLE_MAX = 80;

export class CampaignError extends Error {}

/** Vérifie un texte de campagne : marqueurs connus seulement, aucune accolade isolée ni « [Nom] » qui resterait tel quel. */
export function checkCampaignText(text: string, label: string): string {
  const t = text.trim();
  for (const m of t.match(/\{[^{}]*\}/g) ?? [])
    if (!(CAMPAIGN_MARKERS as readonly string[]).includes(m))
      throw new CampaignError(`${label} : marqueur inconnu ${m} (possibles : ${CAMPAIGN_MARKERS.join(", ")}).`);
  const rest = CAMPAIGN_MARKERS.reduce((s, p) => s.split(p).join(""), t);
  if (/[{}]/.test(rest)) throw new CampaignError(`${label} : accolade isolée.`);
  const odd = leftoverMarkers(rest);
  if (odd.length) throw new CampaignError(`${label} : « ${odd[0]} » ne sera pas remplacé.`);
  return t;
}

/** Texte d'un établissement. Une ville inconnue n'est jamais inventée : le texte est refusé pour cet établissement. */
export function adaptCampaignText(text: string, site: { name: string; city: string | null }): string {
  if (text.includes("{ville}") && !site.city?.trim())
    throw new CampaignError(`Ville inconnue pour ${site.name} : renseignez-la ou retirez {ville}.`);
  // « Ce week-end chez {etablissement} à {ville} » : « au Bistrot », « au Mans », jamais « chez Le Bistrot à Le Mans ».
  return placerNom(placerNom(text, "{etablissement}", site.name), "{ville}", site.city ?? "");
}

export type SitePostStatus = string | null;
export type CampaignSiteState =
  "a_valider" | "valide" | "publie" | "partiel" | "echec" | "expire" | "retire" | "annule";

export const CAMPAIGN_SITE_STATES: Record<CampaignSiteState, { label: string; tone: string }> = {
  a_valider: { label: "À valider sur place", tone: "warning" },
  valide: { label: "Validée, programmée", tone: "info" },
  publie: { label: "Publiée", tone: "success" },
  partiel: { label: "Publiée en partie", tone: "warning" },
  echec: { label: "Échec", tone: "danger" },
  expire: { label: "Pas validée à temps", tone: "danger" },
  retire: { label: "Retirée depuis", tone: "neutral" },
  annule: { label: "Refusée ou annulée", tone: "neutral" },
};

/** État d'une publication de la campagne ; une publication absente ou supprimée n'en a pas. */
export function campaignPostState(s: SitePostStatus): CampaignSiteState | null {
  if (!s) return null;
  if (s === "brouillon" || s === "bloque" || s === "a_valider") return "a_valider";
  if (s === "planifie" || s === "publishing") return "valide";
  // Parties sur un seul des deux réseaux, ou restées sans validation : ce n'est ni « publiée » ni « refusée » (C04-264).
  if (s === "publie" || s === "partiel" || s === "echec" || s === "expire" || s === "retire") return s;
  return "annule";
}

/** État d'un établissement d'après ses publications (actualité Google et/ou publication Instagram/Facebook). */
export function campaignSiteState(google: SitePostStatus, social: SitePostStatus): CampaignSiteState {
  const states = [google, social].map(campaignPostState);
  for (const s of ["echec", "a_valider", "partiel", "expire", "valide", "publie", "retire"] as const)
    if (states.includes(s)) return s;
  return "annule";
}

/** Budget prévu consolidé (montants saisis par établissement, jamais dépensés par ALTAIR) ; null si aucun n'est saisi. */
export function campaignBudget(amounts: readonly (string | null)[]): Money | null {
  const known = amounts.filter((a): a is string => a !== null);
  return known.length ? Money.sum(known.map((a) => Money.of(a))) : null;
}

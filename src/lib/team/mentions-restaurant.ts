/**
 * Mentions employeur propres à un restaurant (audit 360° C07-110). Elles étaient rangées sur la société : avec un restaurant à
 * Paris et un autre à Lyon, les contrats et les DPAE de Lyon citaient l'URSSAF, le service de santé au travail, le secteur de
 * mobilité et les caméras de Paris. Rangées par restaurant dans `companies.hr_settings.restaurants` ; ce qui n'a pas encore été
 * saisi pour un restaurant garde la valeur de la société. Module pur.
 */
import { URSSAF_REGIONALES, departmentOf, urssafForDepartment } from "@/lib/structure/company-facts";

export const CHAMPS_RESTAURANT = [
  "urssaf",
  "urssafNumber",
  "urssafCode",
  "occupationalHealth",
  "occupationalHealthCode",
  "videoSurveillance",
  "mobilityArea",
] as const;
export type ChampRestaurant = (typeof CHAMPS_RESTAURANT)[number];
/** Une case vidée pour ce restaurant est gardée vide (""), sinon la valeur de la société reviendrait. */
export type MentionsRestaurant = Partial<Record<ChampRestaurant, string>>;
type Mentions = MentionsRestaurant & { restaurants?: Record<string, MentionsRestaurant> };

export const estChampRestaurant = (k: string): k is ChampRestaurant =>
  (CHAMPS_RESTAURANT as readonly string[]).includes(k);

/** Mentions à écrire dans les documents de ce restaurant : les siennes, sinon celles de la société. */
export function mentionsRestaurant(
  h: Mentions | null | undefined,
  e: { id: string; postalCode: string | null },
): Record<ChampRestaurant, string | null> {
  const own = h?.restaurants?.[e.id] ?? {};
  const pick = (k: ChampRestaurant) => (k in own ? own[k] : h?.[k]) || null;
  const region = urssafForDepartment(departmentOf(e.postalCode));
  // L'URSSAF de la société, souvent remplie toute seule avec le premier restaurant, ne vaut pas dans une autre région.
  const urssaf =
    own.urssaf || (region && URSSAF_REGIONALES.has(h?.urssaf?.trim() ?? "") ? region : h?.urssaf) || region;
  return {
    urssaf,
    urssafNumber: pick("urssafNumber"),
    urssafCode: pick("urssafCode"),
    occupationalHealth: pick("occupationalHealth"),
    occupationalHealthCode: pick("occupationalHealthCode"),
    videoSurveillance: pick("videoSurveillance"),
    mobilityArea: pick("mobilityArea"),
  };
}

/** Mentions du restaurant après l'enregistrement : seules les cases qui changent deviennent les siennes. */
export function changerMentionsRestaurant(
  h: Mentions | null | undefined,
  e: { id: string; postalCode: string | null },
  saisie: Record<ChampRestaurant, string | null>,
): MentionsRestaurant {
  const own: MentionsRestaurant = { ...h?.restaurants?.[e.id] };
  const seen = mentionsRestaurant(h, e);
  for (const k of CHAMPS_RESTAURANT) if ((saisie[k] ?? "") !== (seen[k] ?? "")) own[k] = saisie[k] ?? "";
  return own;
}

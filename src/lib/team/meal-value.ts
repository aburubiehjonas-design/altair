/**
 * Valeur d'un repas fourni au salarié en HCR (avantage en nature nourriture) : 1 minimum garanti (MG) par repas
 * (convention HCR, IDCC 1979). Le MG est fixé par l'État en même temps que le SMIC ; chaque valeur est datée et sourcée
 * (vérifiées le 20/12/2026). Une date antérieure à la première valeur connue renvoie null (« Donnée manquante »).
 *
 * Une valeur saisie par l'établissement (Paramètres de masse salariale) reste utilisée si elle est au moins égale au MG
 * du jour ; en dessous, c'est le MG qui s'applique (une valeur oubliée après une hausse ne sous-évalue plus les repas).
 */
import { D } from "@/lib/finance";

export const MINIMUM_GARANTI = [
  {
    from: "2026-01-01",
    value: "4.25",
    source: "info.gouv.fr, « Le SMIC revalorisé au 1er janvier 2026 » (décret n° 2025-1228 du 17/12/2025)",
  },
  {
    from: "2026-06-01",
    value: "4.35",
    source: "Arrêté du 22/05/2026 relatif au relèvement du salaire minimum de croissance (JO du 24/05/2026)",
  },
  {
    from: "2026-12-01",
    value: "4.39",
    source: "Décret n° 2026-1082 du 25/11/2026 (JO du 26/11/2026), code.travail.gouv.fr",
  },
] as const;

/** MG en vigueur le jour donné (AAAA-MM-JJ), ou null avant la première valeur connue. */
export function minimumGaranti(day: string): { value: string; from: string; source: string } | null {
  let out: (typeof MINIMUM_GARANTI)[number] | null = null;
  for (const r of MINIMUM_GARANTI) if (r.from <= day) out = r;
  return out ? { value: out.value, from: out.from, source: out.source } : null;
}

/**
 * Valeur d'un repas ce jour-là : la valeur de l'établissement si elle est au moins égale au MG, sinon le MG.
 * Sans MG connu pour cette date, la valeur de l'établissement (ou null).
 */
export function mealValueFor(day: string, establishmentValue: string | null): string | null {
  const mg = minimumGaranti(day);
  if (!mg) return establishmentValue;
  if (establishmentValue === null) return mg.value;
  return new D(establishmentValue).gte(mg.value) ? establishmentValue : mg.value;
}

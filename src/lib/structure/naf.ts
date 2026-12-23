/**
 * Passage des codes APE à la NAF 2025 (décret n° 2025-736 du 31/07/2025) : le 1er janvier 2027, l'INSEE attribue un nouveau
 * code à chaque établissement, même sans changement d'activité ; l'ancien (NAF rév. 2) n'est plus valable à partir de ce jour.
 *
 * Les deux nomenclatures se distinguent à leur dernière lettre : A à F ou Z avant 2027, G à L ou Y ensuite (« Structure de la
 * NAF 2025 », Cnis). ALTAIR ne traduit jamais un code lui-même : un ancien code peut en donner plusieurs (56.10C devient
 * 56.11J ou 56.12Y). Le nouveau vient toujours de l'annuaire public, pour le SIRET exact.
 */
export const NAF_2025_START = "2027-01-01";

/** Jour à Paris (AAAA-MM-JJ). Écrit ici plutôt que repris de `web/scope`, qui chargerait le moteur financier dans les formulaires. */
export const parisDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

const APE = /^\d{2}\.\d{2}[A-Z]$/;
export const isNaf2025 = (ape: string | null | undefined) => !!ape && /^\d{2}\.\d{2}[G-Y]$/.test(ape);

/** Ancien code encore enregistré alors que la NAF 2025 est en vigueur. */
export const isOutdatedApe = (ape: string | null | undefined, today = parisDay()) =>
  !!ape && today >= NAF_2025_START && !isNaf2025(ape);

/** Code APE valable au jour donné, parmi les deux que publie l'annuaire pour un établissement. */
export function apeInForce(rev2: string | null, naf25: string | null, today = parisDay()): string | null {
  const a = rev2 && APE.test(rev2) ? rev2 : null;
  if (today < NAF_2025_START) return a;
  return naf25 && isNaf2025(naf25) ? naf25 : a;
}

/** Exemple montré dans les champs « Code APE » : restauration traditionnelle. */
export const apeExample = (today = parisDay()) => (today >= NAF_2025_START ? "56.11G" : "56.10A");

/** Codes fréquents en restauration, proposés à la saisie seulement (libellés INSEE). */
export const commonApe = (today = parisDay()): readonly { code: string; label: string }[] =>
  today >= NAF_2025_START
    ? [
        { code: "56.11G", label: "Restauration traditionnelle" },
        { code: "56.11H", label: "Cafétérias et autres libres-services" },
        { code: "56.11J", label: "Restauration de type rapide" },
        { code: "56.12Y", label: "Restauration mobile" },
        { code: "56.21Y", label: "Traiteur événementiel" },
        { code: "56.30Y", label: "Débits de boissons" },
      ]
    : [
        { code: "56.10A", label: "Restauration traditionnelle" },
        { code: "56.10B", label: "Cafétérias et autres libres-services" },
        { code: "56.10C", label: "Restauration de type rapide" },
        { code: "56.21Z", label: "Services des traiteurs" },
        { code: "56.30Z", label: "Débits de boissons" },
      ];

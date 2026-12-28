/** « Mon loyer est payé ? » : la charge demandée. */
import { MOIS, A_PAYER } from "./mots";

const PAYEE = "(?:payee?s?|reglee?s?|passee?s?|prelevee?s?|viree?s?|versee?s?|en retard|a jour)";

/** La charge dont on demande si elle est payée, ou rien. « J'ai payé combien d'électricité » demande un montant. */
export function chargePayee(texte: string): string | null {
  // « Mon assurance est à jour ? » parle du document, et non du paiement.
  if (/(?<= |^)assurances?(?= ).* a jour$/.test(texte)) return null;
  if (/(?<= |^)(?:(?<!le )combien|montant|prix|qui)(?= |$)/.test(texte)) return null;
  return (
    new RegExp(
      `^(?:est ce que )?(?:le |la |les |l |mon |ma |mes )?(${A_PAYER})(?: (?:de |d |du mois de )?(?:${MOIS}))? (?:est|sont|a|ont)(?: t il| t elle)? (?:bien |deja |ete )*${PAYEE}(?= |$)`,
    ).exec(texte)?.[1] ??
    // « Quand est payé le loyer »
    new RegExp(
      `^quand (?:est|sont|a ete|ont ete)(?: ce que)? (?:${PAYEE} )?(?:le |la |les |l |mon |ma |mes )?(${A_PAYER})(?: (?:est|sont) ${PAYEE})?$`,
    ).exec(texte)?.[1] ??
    new RegExp(
      `^(?:est ce que |est ce qu )?(?:j ai|on a|ai je|a t on|nous avons) (?:bien |deja )*(?:paye|regle|verse|vire) (?:le |la |les |l |mon |ma |mes )?(${A_PAYER})(?= |$)`,
    ).exec(texte)?.[1] ??
    null
  );
}

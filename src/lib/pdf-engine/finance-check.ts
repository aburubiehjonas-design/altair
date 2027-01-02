/**
 * ALTAÏR PDF : vérification mathématique d'un document financier lu (facture, ticket, bon de livraison), v0.664.
 * Règle pure, sans base ni moteur : calcul exact en décimal (`toDecimal`, jamais de flottant JavaScript).
 *
 * Contrôles : quantité × prix unitaire = montant de ligne (remise en % comprise), somme des lignes = total HT, HT + TVA =
 * TTC, TVA = HT × taux pour chaque taux lu, dates réelles et dans l'ordre (échéance après émission), une seule devise,
 * caractères confondus par la lecture (O/0, I/l/1, S/5, B/8) dans les nombres.
 *
 * Rien n'est jamais corrigé : la valeur lue reste affichée, une correction possible est seulement proposée et l'écart
 * demande une vérification humaine. Partagé par tous les modules (Achats › contrôle des factures, Finance, Marketing).
 */
import { type FinanceStatus, type FinanceReport, financeTries } from "./finance-check-commun";
import { lireDocument } from "./finance-check-lecture";
import {
  signalerNonLu,
  totauxLus,
  verifierNetAPayer,
  verifierSansTva,
  verifierSomme,
  verifierTotalSeul,
  verifierTtc,
  verifierTva,
} from "./finance-check-totaux";
import { verifierDates, verifierDevises } from "./finance-check-dates";

export {
  type FinanceReport,
  confusableNumber,
  explainGap,
  INVOICE_MAX_TEXT,
  financeTries,
} from "./finance-check-commun";

export function checkFinancialText(text: string, left = financeTries()): FinanceReport {
  const lu = lireDocument(text, left);
  const { findings, lines, vat } = lu;
  const t = totauxLus(lu);
  const { htV, ttcV } = t;
  verifierSomme(lu, t);
  const vatSum = verifierTva(lu, t);
  const inTtc = verifierTtc(lu, t, vatSum);
  verifierSansTva(lu, t, vatSum, text);
  verifierNetAPayer(lu, t, inTtc);
  verifierTotalSeul(lu, t, vatSum);
  signalerNonLu(lu, t);
  verifierDates(lu);
  const currencies = verifierDevises(lu, text);

  const verdict: FinanceStatus = findings.some((f) => f.status === "incoherent")
    ? "incoherent"
    : findings.some((f) => f.status === "a_verifier")
      ? "a_verifier"
      : "ok";
  return {
    findings,
    lines,
    totals: {
      ht: htV ? htV.toFixed(2) : null,
      tva: vatSum ? vatSum.toFixed(2) : null,
      ttc: ttcV ? ttcV.toFixed(2) : null,
      vatByRate: vat.map((v) => ({ rate: v.rate.toString(), amount: v.amount.toFixed(2) })),
    },
    currencies,
    verdict,
  };
}

/**
 * Texte signé par le membre : mandat de prélèvement SEPA et conditions de l'abonnement. Le texte affiché avant la signature,
 * celui qui est enregistré et celui du PDF sont le même ; seuls l'IBAN et la référence du mandat s'y ajoutent à la signature.
 *
 * Mandat : mentions du modèle CFONB « SEPA Core Direct Debit » (titre, référence, créancier et son identifiant, débiteur,
 * IBAN, type de paiement, autorisation, droit au remboursement).
 */
import { EDITOR } from "@/lib/site/legal";
import { ADDED_PLACE_DAYS, COLLECT_DAY, ISSUE_DAY, NOTICE_DAYS, dayFr, stopLimit } from "./calendar";
import {
  COMMITMENT_MONTHS,
  GROUP_DISCOUNT_PERCENT,
  GROUP_MIN_ESTABLISHMENTS,
  VAT_PERCENT,
  centsLabel,
  monthQuote,
  priceLabel,
  quoteCents,
} from "./pricing";

/** À changer à chaque modification du texte : écrite dans le document signé. */
export const CONTRACT_VERSION = "2026-12-26";

export type Section = { title: string; items: string[] };
export type ContractInput = {
  debtor: { name: string; siren: string; address: string; postalCode: string; city: string };
  /** IBAN en clair au moment de la signature ; quatre derniers caractères ailleurs. */
  iban: string;
  rum: string;
  creditorId: string;
  places: { name: string; from: string; to: string; firstTtcCents: number; engagedUntil: string }[];
  priceCents: number;
  group: boolean;
};

export function mandateSection(c: Pick<ContractInput, "debtor" | "iban" | "rum" | "creditorId">): Section {
  return {
    title: "Mandat de prélèvement SEPA",
    items: [
      `Référence unique du mandat : ${c.rum}`,
      `Créancier : ${EDITOR.name}, ${EDITOR.address}, France. Identifiant créancier SEPA : ${c.creditorId}`,
      `Débiteur : ${c.debtor.name}, SIREN ${c.debtor.siren}, ${c.debtor.address}, ${c.debtor.postalCode} ${c.debtor.city}, France`,
      `Compte à débiter (IBAN) : ${c.iban}`,
      "Type de paiement : récurrent.",
      `En signant ce mandat, vous autorisez ${EDITOR.name} à envoyer des instructions à votre banque pour débiter votre compte, et votre banque à débiter votre compte selon les instructions de ${EDITOR.name}.`,
      "Vous bénéficiez du droit d'être remboursé par votre banque selon les conditions décrites dans la convention que vous avez passée avec elle. Une demande de remboursement doit être présentée dans les huit semaines suivant la date de débit de votre compte pour un prélèvement autorisé.",
      "Vos droits concernant ce mandat sont expliqués dans un document que vous pouvez obtenir auprès de votre banque.",
      `Vous êtes prévenu de chaque prélèvement par e-mail, avec la facture, au moins ${NOTICE_DAYS} jours avant. Ce délai remplace celui de 14 jours.`,
    ],
  };
}

export function conditionsSection(c: Pick<ContractInput, "places" | "priceCents" | "group">): Section {
  const q = quoteCents(monthQuote(false, c.priceCents));
  return {
    title: "Conditions de l'abonnement",
    items: [
      `Abonnement souscrit auprès de ${EDITOR.name} pour les besoins de votre activité professionnelle : accès à tous les modules d'ALTAIR pour ${c.places.map((p) => p.name).join(", ")}.`,
      `Prix : ${centsLabel(q.ht)} hors taxes par mois et par restaurant, soit ${centsLabel(q.ttc)} TTC avec la TVA de ${VAT_PERCENT} %. Dès ${GROUP_MIN_ESTABLISHMENTS} restaurants abonnés dans le même compte, ${GROUP_DISCOUNT_PERCENT} % de remise sur chaque facture émise ensuite.${c.group ? ` Vous en profitez : ${priceLabel(monthQuote(true, c.priceCents).ht)} hors taxes par restaurant.` : ""}`,
      ...c.places.map(
        (p) =>
          `${p.name} : premier paiement de ${centsLabel(p.firstTtcCents)} TTC, du ${dayFr(p.from)} au ${dayFr(p.to)}. Engagement d'un an, jusqu'au ${dayFr(p.engagedUntil)}.`,
      ),
      `Chaque mois se paie d'avance. La facture part le ${ISSUE_DAY}, le prélèvement a lieu le ${COLLECT_DAY} ou le premier jour ouvré suivant, pour le mois d'après. Un premier mois demandé trop tard pour le prélèvement se règle par virement.`,
      `Sans paiement, l'accès du compte à ALTAIR se ferme le premier jour du mois impayé, ou tout de suite si ce mois a commencé (${ADDED_PLACE_DAYS} jours après la signature pour un restaurant ajouté à un compte déjà abonné et à jour). Vous êtes prévenu par e-mail. Rien n'est effacé, vos données restent téléchargeables, et l'accès rouvre dès que le paiement est reçu.`,
      `Fin et reprise : l'engagement dure ${COMMITMENT_MONTHS} mois et reprend pour ${COMMITMENT_MONTHS} mois à chaque échéance. Un e-mail vous le rappelle environ deux mois avant. Vous pouvez demander l'arrêt en ligne, sans motif ni frais, jusqu'à un mois avant l'échéance${c.places[0] ? ` (pour ${c.places[0].name}, jusqu'au ${dayFr(stopLimit(c.places[0].engagedUntil))})` : ""}. Si ce rappel n'est pas parti à temps, l'abonnement continue seulement de mois en mois.`,
      "Arrêt demandé avant l'échéance : l'accès et les paiements continuent jusqu'à la fin de l'engagement en cours. Les mois de cet engagement restent dus, même si l'accès est fermé faute de paiement.",
      `L'abonnement s'arrête sans rien devoir de plus si ${EDITOR.name} arrête le service, manque gravement à ses obligations, ou augmente le prix et que vous le refusez. Un nouveau prix ne s'applique qu'à la reprise suivante, annoncé avec le rappel.`,
      "Facture en retard : pénalités à trois fois le taux d'intérêt légal et indemnité forfaitaire de 40 € pour frais de recouvrement (Code de commerce, art. L441-10 et D441-5). Pas d'escompte pour paiement anticipé.",
      "Vous acceptez de recevoir vos factures sous forme électronique, à l'adresse e-mail indiquée puis par une plateforme agréée par l'État.",
      "Signature : cocher la case et appuyer sur le bouton de signature vaut signature électronique. La date, le nom du signataire, l'adresse de connexion et une empreinte de ce texte sont conservés comme preuve. Vous recevez ce document par e-mail.",
      "Les conditions d'utilisation d'ALTAIR (altair.paris/cgu) complètent ce document. En cas de différence sur le prix, la durée ou le paiement, ce document s'applique.",
    ],
  };
}

/** Sans restaurant : simple changement de compte bancaire, le mandat seul. */
export const contractSections = (c: ContractInput): Section[] =>
  c.places.length ? [mandateSection(c), conditionsSection(c)] : [mandateSection(c)];
/** Texte enregistré avec la signature, un paragraphe par ligne. */
export const contractText = (c: ContractInput): string =>
  [...contractSections(c).flatMap((s) => [`# ${s.title}`, ...s.items]), `Version du texte : ${CONTRACT_VERSION}`].join(
    "\n",
  );
export const parseContract = (text: string): Section[] =>
  text
    .split(/^# /m)
    .filter(Boolean)
    .map((block) => {
      const [title = "", ...items] = block.trim().split("\n");
      return { title, items };
    });

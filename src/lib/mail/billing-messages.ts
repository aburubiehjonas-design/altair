/** E-mails de l'offre payante (texte brut) : fin de la période gratuite, premier paiement, impayé, établissement sans abonnement. */
import {
  ALL_MODULES_PRICE_CENTS,
  GROUP_DISCOUNT_PERCENT,
  LAUNCH_MONTHS,
  MODULE_PRICE_CENTS,
  OFFER_LABEL,
  priceCents,
  priceLabel,
  type BillingOffer,
  type Quote,
} from "@/lib/billing/pricing";

const day = (d: Date) =>
  d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });

const SIGN = "\n\nL'équipe ALTAIR\nPour toute question, répondez simplement à cet e-mail.";
const PRICES = `${priceCents(MODULE_PRICE_CENTS)} HT par module et par mois, ou ${priceCents(ALL_MODULES_PRICE_CENTS)} HT par mois pour tous les modules, par établissement, sans engagement. Dès deux établissements, ${GROUP_DISCOUNT_PERCENT} % de remise automatique`;

type Base = { name: string; organization: string; link: string };
const total = (q: Quote | null) => (q ? `${priceLabel(q.ht)} HT, soit ${priceLabel(q.ttc)} TTC par mois` : null);

/** Membres inscrits avant l'offre payante : annonce de l'offre et de leur période gratuite. */
export function offerNoticeMail(o: Base & { until: Date }) {
  return {
    subject: "ALTAIR : votre offre de lancement gratuite",
    text: `Bonjour ${o.name},\n\nALTAIR devient payant pour les nouveaux restaurants. Vous faites partie des premiers membres : ${o.organization} garde un accès gratuit et complet pendant ${LAUNCH_MONTHS} mois, jusqu'au ${day(o.until)}.\n\nEnsuite, le prix est de ${PRICES}. Rien n'est prélevé sans que vous vous abonniez vous-même : si vous ne faites rien, l'accès s'arrête à cette date et vos données restent récupérables.\n\nNos conditions d'utilisation ont été mises à jour. Le détail de votre offre se trouve dans Réglages, Abonnement :\n${o.link}${SIGN}`,
  };
}

export function freeEndingMail(o: Base & { offer: BillingOffer; until: Date; reused: boolean }) {
  return {
    subject: `ALTAIR : votre période gratuite se termine le ${day(o.until)}`,
    text: `Bonjour ${o.name},\n\n${OFFER_LABEL[o.offer]} de ${o.organization} : votre accès gratuit à ALTAIR se termine le ${day(o.until)}.${o.reused ? ` ${REUSED}` : ""}\n\nPour continuer sans interruption, choisissez vos modules et votre moyen de paiement (carte bancaire ou prélèvement) dans Réglages, Abonnement. Le premier paiement n'a lieu qu'à la fin de la période gratuite.\n${o.link}\n\nPrix : ${PRICES}.\n\nSi vous ne faites rien, aucun paiement n'est demandé : l'accès s'arrête à cette date. Vos données sont conservées et vous pouvez les télécharger.${SIGN}`,
  };
}

const REUSED =
  "Cette société ou ce restaurant a déjà profité d'une période gratuite avec un autre compte, et elle ne se donne qu'une fois. Si c'est une erreur (changement de propriétaire par exemple), répondez à cet e-mail.";

export function freeEndedMail(o: Base & { reused: boolean }) {
  return {
    subject: "ALTAIR : votre période gratuite est terminée",
    text: `Bonjour ${o.name},\n\nLa période gratuite de ${o.organization} est terminée et l'accès à ALTAIR est arrêté pour votre équipe. Aucun paiement n'a été demandé et rien n'est effacé.${o.reused ? `\n\n${REUSED}` : ""}\n\nPour rouvrir l'accès tout de suite, abonnez-vous dans Réglages, Abonnement. Au même endroit, vous pouvez télécharger toutes vos données :\n${o.link}${SIGN}`,
  };
}

export function firstPaymentMail(o: Base & { until: Date; amount: Quote | null }) {
  return {
    subject: `ALTAIR : premier paiement le ${day(o.until)}`,
    text: `Bonjour ${o.name},\n\nLa période gratuite de ${o.organization} se termine le ${day(o.until)}. Votre abonnement prend la suite ce jour-là, avec le moyen de paiement que vous avez choisi. Un prélèvement SEPA apparaît sur votre compte quelques jours plus tard.${total(o.amount) ? ` Montant : ${total(o.amount)}.` : ""}\n\nPour changer de modules ou résilier avant cette date :\n${o.link}${SIGN}`,
  };
}

export function paymentFailedMail(o: Base & { until: Date; dispute: boolean }) {
  return {
    subject: o.dispute ? "ALTAIR : un paiement a été contesté" : "ALTAIR : votre paiement n'est pas passé",
    text: `Bonjour ${o.name},\n\n${
      o.dispute
        ? `Un paiement de l'abonnement ALTAIR de ${o.organization} a été contesté auprès de votre banque, qui nous a repris la somme.`
        : `Le dernier paiement de l'abonnement ALTAIR de ${o.organization} a été refusé.`
    } Votre accès reste ouvert jusqu'au ${day(o.until)}.\n\n${
      o.dispute
        ? "Si c'est une erreur, répondez à cet e-mail : nous réglerons cela ensemble."
        : `Réglez la facture avec le bouton « Régler la facture » dans Réglages, Abonnement. Si votre carte ou votre IBAN a changé, mettez-le aussi à jour au même endroit :\n${o.link}`
    }${SIGN}`,
  };
}

export function paymentCutMail(o: Base & { dispute: boolean }) {
  return {
    subject: "ALTAIR : votre accès est arrêté",
    text: `Bonjour ${o.name},\n\n${
      o.dispute ? "Un paiement contesté" : "Une facture"
    } de ${o.organization} reste à régler : l'accès à ALTAIR est arrêté pour votre équipe. Rien n'est effacé, et vous pouvez toujours télécharger vos données.\n\n${
      o.dispute
        ? "Répondez à cet e-mail pour régler la situation et rouvrir l'accès."
        : `L'accès rouvre dès que la facture est réglée, dans Réglages, Abonnement :\n${o.link}`
    }${SIGN}`,
  };
}

/** Le nombre d'établissements a changé : le membre connaît son nouveau prix avant la facture suivante. */
export function establishmentsMail(o: Base & { establishments: number; amount: Quote | null; free: boolean }) {
  return {
    subject: "ALTAIR : votre abonnement suit vos établissements",
    text: `Bonjour ${o.name},\n\nLe nombre d'établissements de ${o.organization} a changé. Votre abonnement compte maintenant ${o.establishments} établissement${o.establishments > 1 ? "s" : ""}${o.amount?.group ? `, avec la remise de ${GROUP_DISCOUNT_PERCENT} %` : ""}${total(o.amount) ? ` : ${total(o.amount)}` : ""}.\n\n${o.free ? "Vous êtes encore en période gratuite : rien n'est facturé avant sa fin." : "Chaque établissement a sa facture. Un établissement ajouté est facturé tout de suite, seulement pour les jours restants du mois. Un établissement supprimé n'est plus facturé à partir du prochain mois."}\n\nLe détail :\n${o.link}${SIGN}`,
  };
}

/** Au fondateur : une anomalie rare demande un regard dans Stripe. */
export const billingAlertMail = (o: { organization: string; text: string; link: string }) => ({
  subject: `ALTAIR, abonnement à vérifier : ${o.organization}`,
  text: `Compte : ${o.organization}\n\n${o.text}\n\n${o.link}`,
});

/** Un restaurant ajouté dont la société n'a pas encore donné de moyen de paiement. */
export function missingEstablishmentMail(o: Base & { until: Date; cut: boolean }) {
  return {
    subject: o.cut ? "ALTAIR : votre accès est arrêté" : "ALTAIR : un établissement n'a pas encore d'abonnement",
    text: `Bonjour ${o.name},\n\nUn établissement de ${o.organization} n'a pas d'abonnement ALTAIR. ${
      o.cut
        ? "L'accès est arrêté pour votre équipe. Rien n'est effacé."
        : `Votre accès reste ouvert jusqu'au ${day(o.until)}.`
    }\n\nAjoutez le moyen de paiement de sa société dans Réglages, Abonnement${o.cut ? " : l'accès rouvre tout de suite" : ""}. Si vous n'utilisez plus cet établissement, supprimez-le.\n${o.link}${SIGN}`,
  };
}

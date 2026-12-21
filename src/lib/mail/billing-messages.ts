/** E-mails de l'offre payante (texte brut) : fin de la période gratuite, premier paiement, impayé, date anniversaire. */
import {
  ALL_MODULES_PRICE_CENTS,
  LAUNCH_MONTHS,
  MODULE_PRICE_CENTS,
  OFFER_LABEL,
  priceCents,
  type BillingOffer,
} from "@/lib/billing/pricing";
import { GRACE_DAYS } from "@/lib/billing/state";

const day = (d: Date) =>
  d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });

const SIGN = "\n\nL'équipe ALTAIR\nPour toute question, répondez simplement à cet e-mail.";
const PRICES = `${priceCents(MODULE_PRICE_CENTS)} HT par module et par mois, ou ${priceCents(ALL_MODULES_PRICE_CENTS)} HT par mois pour tous les modules, par établissement, sans engagement`;

type Base = { name: string; organization: string; link: string };

/** Membres inscrits avant l'offre payante : annonce de l'offre et de leur période gratuite. */
export function offerNoticeMail(o: Base & { until: Date }) {
  return {
    subject: "ALTAIR : votre offre de lancement gratuite",
    text: `Bonjour ${o.name},\n\nALTAIR devient payant pour les nouveaux restaurants. Vous faites partie des premiers membres : ${o.organization} garde un accès gratuit et complet pendant ${LAUNCH_MONTHS} mois, jusqu'au ${day(o.until)}.\n\nEnsuite, le prix est de ${PRICES}. Rien n'est prélevé sans que vous vous abonniez vous-même : si vous ne faites rien, l'accès s'arrête à cette date et vos données restent récupérables.\n\nNos conditions d'utilisation ont été mises à jour. Le détail de votre offre se trouve dans Réglages, Abonnement :\n${o.link}${SIGN}`,
  };
}

export function freeEndingMail(o: Base & { offer: BillingOffer; until: Date }) {
  return {
    subject: `ALTAIR : votre période gratuite se termine le ${day(o.until)}`,
    text: `Bonjour ${o.name},\n\n${OFFER_LABEL[o.offer]} de ${o.organization} : votre accès gratuit à ALTAIR se termine le ${day(o.until)}.\n\nPour continuer sans interruption, choisissez vos modules et votre moyen de paiement (carte bancaire ou prélèvement) dans Réglages, Abonnement. Le premier paiement n'a lieu qu'à la fin de la période gratuite.\n${o.link}\n\nPrix : ${PRICES}.\n\nSi vous ne faites rien, aucun paiement n'est demandé : l'accès s'arrête à cette date. Vos données sont conservées et vous pouvez les télécharger.${SIGN}`,
  };
}

export function freeEndedMail(o: Base) {
  return {
    subject: "ALTAIR : votre période gratuite est terminée",
    text: `Bonjour ${o.name},\n\nLa période gratuite de ${o.organization} est terminée et l'accès à ALTAIR est arrêté pour votre équipe. Aucun paiement n'a été demandé et rien n'est effacé.\n\nPour rouvrir l'accès tout de suite, abonnez-vous dans Réglages, Abonnement. Au même endroit, vous pouvez télécharger toutes vos données :\n${o.link}${SIGN}`,
  };
}

export function firstPaymentMail(o: Base & { until: Date }) {
  return {
    subject: `ALTAIR : premier paiement le ${day(o.until)}`,
    text: `Bonjour ${o.name},\n\nLa période gratuite de ${o.organization} se termine le ${day(o.until)}. Votre abonnement prend la suite ce jour-là, avec le moyen de paiement que vous avez choisi.\n\nPour voir le montant, changer de modules ou résilier avant cette date :\n${o.link}${SIGN}`,
  };
}

export function paymentFailedMail(o: Base & { until: Date }) {
  return {
    subject: "ALTAIR : votre paiement n'est pas passé",
    text: `Bonjour ${o.name},\n\nLe dernier paiement de l'abonnement ALTAIR de ${o.organization} a été refusé. Votre accès reste ouvert pendant ${GRACE_DAYS} jours, jusqu'au ${day(o.until)}.\n\nMettez à jour votre carte ou votre IBAN dans Réglages, Abonnement :\n${o.link}${SIGN}`,
  };
}

export function anniversaryMail(o: Base & { on: Date }) {
  return {
    subject: `ALTAIR : votre engagement se renouvelle le ${day(o.on)}`,
    text: `Bonjour ${o.name},\n\nL'engagement d'un an de ${o.organization} arrive à sa date anniversaire le ${day(o.on)}. Sans action de votre part, il se renouvelle pour un an et vous gardez le tarif groupe.\n\nPour ne pas le renouveler, résiliez avant cette date dans Réglages, Abonnement :\n${o.link}${SIGN}`,
  };
}

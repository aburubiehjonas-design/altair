/** E-mails de l'abonnement (texte brut) : période gratuite, factures, paiements, reprise de l'engagement, et suivi du fondateur. */
import { deLieu } from "@/lib/format/lieu";
import {
  COMMITMENT_MONTHS,
  GROUP_DISCOUNT_PERCENT,
  LAUNCH_MONTHS,
  OFFER_LABEL,
  centsLabel,
  monthQuote,
  priceLabel,
  type BillingOffer,
} from "@/lib/billing/pricing";
import { dayFr, parisDay } from "@/lib/billing/calendar";

const day = (d: Date) => dayFr(parisDay(d));
const SIGN = "\n\nL'équipe ALTAIR\nPour toute question, répondez simplement à cet e-mail.";
const PRICE = `${priceLabel(monthQuote().ht)} HT par mois et par restaurant, tous les modules compris, avec un engagement d'un an. Dès deux restaurants, ${GROUP_DISCOUNT_PERCENT} % de remise automatique`;

type Base = { name: string; organization: string; link: string };
type Mail = { subject: string; text: string };

/** Membres inscrits avant l'offre payante : annonce de l'offre et de leur période gratuite. */
export const offerNoticeMail = (o: Base & { until: Date }): Mail => ({
  subject: "ALTAIR : votre offre de lancement gratuite",
  text: `Bonjour ${o.name},\n\nALTAIR devient payant. Vous faites partie des premiers membres : ${o.organization} garde un accès gratuit et complet pendant ${LAUNCH_MONTHS} mois au moins, jusqu'au ${day(new Date(o.until.getTime() - 1))} compris.\n\nEnsuite, le prix est de ${PRICE}. Rien n'est prélevé sans que vous vous abonniez vous-même : si vous ne faites rien, l'accès s'arrête à cette date et vos données restent récupérables.\n\nNos conditions d'utilisation ont été mises à jour. Le détail se trouve dans Réglages, Abonnement :\n${o.link}${SIGN}`,
});

const REUSED =
  "Cette société ou ce restaurant a déjà profité d'une période gratuite avec un autre compte, et elle ne se donne qu'une fois. Si c'est une erreur (changement de propriétaire par exemple), répondez à cet e-mail.";

export const freeEndingMail = (o: Base & { offer: BillingOffer; until: Date; reused: boolean }): Mail => ({
  subject: `ALTAIR : votre accès devient payant le ${day(o.until)}`,
  text: `Bonjour ${o.name},\n\n${OFFER_LABEL[o.offer]} ${deLieu(o.organization)} : votre accès est gratuit jusqu'au ${day(new Date(o.until.getTime() - 1))} compris.${o.reused ? ` ${REUSED}` : ""}\n\nPour continuer sans interruption, abonnez-vous dans Réglages, Abonnement. Il suffit de votre IBAN, et rien n'est prélevé pour la période gratuite. Chaque mois se paie d'avance.\n${o.link}\n\nPrix : ${PRICE}.\n\nSi vous ne faites rien, aucun paiement n'est demandé : l'accès s'arrête à cette date. Vos données sont conservées et vous pouvez les télécharger.${SIGN}`,
});

export const freeEndedMail = (o: Base & { reused: boolean }): Mail => ({
  subject: "ALTAIR : votre période gratuite est terminée",
  text: `Bonjour ${o.name},\n\nLa période gratuite ${deLieu(o.organization)} est terminée et l'accès à ALTAIR est fermé pour votre équipe. Aucun paiement n'a été demandé et rien n'est effacé.${o.reused ? `\n\n${REUSED}` : ""}\n\nPour rouvrir l'accès, abonnez-vous dans Réglages, Abonnement. Au même endroit, vous pouvez télécharger toutes vos données :\n${o.link}${SIGN}`,
});

export type InvoiceMail = {
  number: string;
  kind: "facture" | "avoir";
  place: string;
  ttcCents: number;
  periodStart: string;
  periodEnd: string;
  dueOn: string;
  /** Compte débité et mandat ; null : à régler par virement. */
  debit: { last4: string; rum: string; creditorId: string } | null;
  /** Compte de l'éditeur, pour un virement. */
  iban: string | null;
};
const period = (i: Pick<InvoiceMail, "periodStart" | "periodEnd">) =>
  `du ${dayFr(i.periodStart)} au ${dayFr(i.periodEnd)}`;
const transfer = (i: Pick<InvoiceMail, "iban" | "number">) =>
  `${i.iban ? `IBAN : ${i.iban.replace(/(.{4})/g, "$1 ").trim()}\n` : ""}Bénéficiaire : AJM\nRéférence à écrire dans le virement : ${i.number}`;

/**
 * Facture jointe. Pour un prélèvement, c'est aussi l'avis préalable : montant, date, mandat, identifiant créancier.
 * Sans `link` : compte supprimé, plus de page à ouvrir.
 */
export function invoiceMail(o: Base & { invoice: InvoiceMail }): Mail {
  const i = o.invoice;
  const amount = `${centsLabel(i.ttcCents).replace(/[-−]/, "")} TTC`;
  const all = o.link ? `\n\nVos factures :\n${o.link}` : "";
  if (i.kind === "avoir")
    return {
      subject: `ALTAIR : avoir ${i.number}`,
      text: `Bonjour,\n\nVoici l'avoir ${i.number} de ${amount} pour ${i.place}, ${period(i)}. Il annule la facture correspondante.${all}${SIGN}`,
    };
  return i.debit
    ? {
        subject: `ALTAIR : facture ${i.number}, prélèvement le ${dayFr(i.dueOn)}`,
        text: `Bonjour,\n\nVoici la facture ${i.number} de ${amount} pour ${i.place}, ${period(i)}.\n\nElle sera prélevée le ${dayFr(i.dueOn)}, ou dans les jours ouvrés qui suivent, sur le compte qui se termine par ${i.debit.last4}. Vous n'avez rien à faire, à part garder la somme sur ce compte.\n\nRéférence du mandat : ${i.debit.rum}\nIdentifiant créancier : ${i.debit.creditorId}${all}${SIGN}`,
      }
    : {
        subject: `ALTAIR : facture ${i.number} à régler par virement`,
        text: `Bonjour,\n\nVoici la facture ${i.number} de ${amount} pour ${i.place}, ${period(i)}.\n\nElle se règle par virement, de préférence instantané :\n${transfer(i)}${o.link ? `\n\nL'accès est ouvert pour cette période dès que le virement est reçu.\n${o.link}` : ""}${SIGN}`,
      };
}

export const contractMail = (o: Base & { rum: string; last4: string; iban: boolean }): Mail => ({
  subject: o.iban ? "ALTAIR : votre nouveau compte bancaire est enregistré" : "ALTAIR : votre abonnement est signé",
  text: `Bonjour ${o.name},\n\n${
    o.iban
      ? `Les prochains prélèvements ${deLieu(o.organization)} se feront sur le compte qui se termine par ${o.last4}.`
      : `Merci ! L'abonnement ${deLieu(o.organization)} est signé, avec un prélèvement sur le compte qui se termine par ${o.last4}.`
  }\n\nLe document signé est joint : gardez-le. Référence du mandat : ${o.rum}.\n\nSi vous n'êtes pas à l'origine de cette signature, répondez tout de suite à cet e-mail.\n${o.link}${SIGN}`,
});

type Owed = Base & { number: string; place: string; ttcCents: number; iban: string | null };

export const refusedMail = (o: Owed & { reason: string; until: Date | null }): Mail => ({
  subject: "ALTAIR : votre prélèvement a été refusé",
  text: `Bonjour ${o.name},\n\nVotre banque a refusé le prélèvement de ${centsLabel(o.ttcCents)} pour ${o.place} (${o.reason}).\n\nRéglez la facture ${o.number} par virement, de préférence instantané :\n${transfer(o)}\n\n${
    o.until
      ? `Sans paiement, l'accès à ALTAIR se ferme le ${day(o.until)}.`
      : "Le mois concerné a commencé : l'accès à ALTAIR est fermé et rouvre dès que le virement est reçu. Rien n'est effacé."
  }\n\nVotre compte bancaire a changé ? Mettez-le à jour ici :\n${o.link}${SIGN}`,
});

export const dueSoonMail = (o: Owed & { until: Date }): Mail => ({
  subject: `ALTAIR : facture à régler avant le ${day(o.until)}`,
  text: `Bonjour ${o.name},\n\nLa facture ${o.number} de ${centsLabel(o.ttcCents)} pour ${o.place} n'est pas encore réglée. Sans paiement, l'accès à ALTAIR se ferme le ${day(o.until)}.\n\nPar virement, de préférence instantané :\n${transfer(o)}\n\nSi vous venez de payer, ne tenez pas compte de ce message.\n${o.link}${SIGN}`,
});

export const paymentCutMail = (o: Owed): Mail => ({
  subject: "ALTAIR : votre accès est fermé",
  text: `Bonjour ${o.name},\n\nLa facture ${o.number} de ${centsLabel(o.ttcCents)} pour ${o.place} n'est pas réglée : l'accès ${deLieu(o.organization)} à ALTAIR est fermé pour votre équipe. Rien n'est effacé, et vous pouvez toujours télécharger vos données.\n\nL'accès rouvre dès que le virement est reçu :\n${transfer(o)}\n${o.link}${SIGN}`,
});

export const receivedMail = (o: Base & { number: string; ttcCents: number; open: boolean }): Mail => ({
  subject: "ALTAIR : votre virement est reçu, merci",
  text: `Bonjour ${o.name},\n\nVotre virement de ${centsLabel(o.ttcCents)} pour la facture ${o.number} est bien reçu.${o.open ? " L'accès de votre équipe à ALTAIR est ouvert." : " L'accès reste fermé : la page Abonnement dit ce qui manque encore."}\n${o.link}${SIGN}`,
});

/** Un restaurant ajouté n'a pas encore d'abonnement. */
export const missingPlaceMail = (o: Base & { until: Date; cut: boolean }): Mail => ({
  subject: o.cut ? "ALTAIR : votre accès est fermé" : "ALTAIR : un restaurant n'a pas encore d'abonnement",
  text: `Bonjour ${o.name},\n\nUn restaurant ${deLieu(o.organization)} n'a pas d'abonnement ALTAIR. ${
    o.cut
      ? "L'accès est fermé pour votre équipe. Rien n'est effacé."
      : `Votre accès reste ouvert jusqu'au ${day(o.until)}.`
  }\n\nAbonnez-le dans Réglages, Abonnement. Si vous ne l'utilisez plus, supprimez-le.\n${o.link}${SIGN}`,
});

/** Deux mois avant la reprise pour un an. */
export const renewalMail = (
  o: Base & { place: string; engagedUntil: string; limit: string; priceCents: number },
): Mail => ({
  subject: `ALTAIR : votre abonnement reprend pour un an après le ${dayFr(o.engagedUntil)}`,
  text: `Bonjour ${o.name},\n\nL'engagement ${deLieu(o.place)} se termine le ${dayFr(o.engagedUntil)}. Il reprend ensuite pour ${COMMITMENT_MONTHS} mois, au même prix : ${centsLabel(o.priceCents)} HT par mois avant remise.\n\nVous voulez continuer ? Vous n'avez rien à faire.\n\nVous voulez arrêter ? Demandez-le en un bouton, sans motif ni frais, au plus tard le ${dayFr(o.limit)}, dans Réglages, Abonnement :\n${o.link}${SIGN}`,
});

export const stopMail = (o: Base & { place: string; endsOn: string }): Mail => ({
  subject: `ALTAIR : votre abonnement s'arrête le ${dayFr(o.endsOn)}`,
  text: `Bonjour ${o.name},\n\nVotre demande d'arrêt pour ${o.place} est enregistrée. L'accès et les paiements continuent jusqu'au ${dayFr(o.endsOn)}, puis l'abonnement s'arrête.\n\nPensez à télécharger vos données avant cette date. Vous pouvez aussi annuler cette demande :\n${o.link}${SIGN}`,
});

/** Au fondateur : une anomalie rare demande un regard. */
export const billingAlertMail = (o: { organization: string; text: string; link: string }): Mail => ({
  subject: `ALTAIR, abonnement à vérifier : ${o.organization}`,
  text: `Compte : ${o.organization}\n\n${o.text}\n\n${o.link}`,
});
/** Au fondateur : ce qu'il y a à faire aujourd'hui avec sa banque. */
export const billingTodoMail = (o: { items: string[]; day: string; link: string }): Mail => ({
  subject: `ALTAIR, prélèvements : à faire le ${dayFr(o.day)}`,
  text: `Bonjour,\n\n${o.items.map((i) => `- ${i}`).join("\n")}\n\n${o.link}`,
});

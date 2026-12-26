import {
  GROUP_DISCOUNT_PERCENT,
  LAUNCH_MONTHS,
  LAUNCH_PLACES,
  TRIAL_MONTHS,
  VAT_PERCENT,
  monthQuote,
  priceLabel,
} from "@/lib/billing/pricing";

/** Questions sur le prix : page Tarifs, reprises dans la FAQ. Chaque réponse décrit ce que fait réellement ALTAIR. */
export const PRICING_FAQ: { q: string; a: string }[] = [
  {
    q: "Combien coûte ALTAIR ?",
    a: `${priceLabel(monthQuote().ht)} HT par mois et par restaurant, soit ${priceLabel(monthQuote().ttc)} avec la TVA de ${VAT_PERCENT} %. Tous les modules sont compris, pour toute l'équipe, avec un engagement d'un an.`,
  },
  {
    q: "Qui profite de l'offre de lancement ?",
    a: `Les ${LAUNCH_PLACES} premiers membres inscrits : ${LAUNCH_MONTHS} mois gratuits avec tous les modules. Le nombre de places affiché est le vrai : il baisse à chaque compte confirmé. Quand il n'en reste plus, chaque nouveau membre a ${TRIAL_MONTHS} mois d'essai gratuit. Une seule période gratuite par entreprise.`,
  },
  {
    q: "Faut-il donner son compte bancaire pour essayer ?",
    a: "Non. Vous donnez votre IBAN seulement si vous décidez de continuer. Des e-mails vous préviennent avant la fin de la période gratuite.",
  },
  {
    q: "Que se passe-t-il à la fin de la période gratuite ?",
    a: "Si vous vous abonnez, rien ne change pour votre équipe. Sinon, l'accès se ferme et aucun paiement n'est demandé. Vos données sont gardées au moins 90 jours et vous pouvez les télécharger.",
  },
  {
    q: "Comment s'abonner et payer ?",
    a: "Dans ALTAIR, avec votre IBAN et une signature en ligne : aucun papier à renvoyer. Chaque mois se paie d'avance, par prélèvement. La facture arrive par e-mail au moins cinq jours avant, avec la TVA et le SIREN de votre société.",
  },
  {
    q: "Comment marche l'engagement d'un an ?",
    a: "Il commence le premier jour payant, jamais pendant la période gratuite. Il reprend pour un an à chaque échéance. Un e-mail vous le rappelle environ deux mois avant, et vous arrêtez en un bouton jusqu'à un mois avant la fin.",
  },
  {
    q: "Que se passe-t-il si un paiement est refusé ?",
    a: "Vous êtes prévenu par e-mail et vous réglez par virement. Sans paiement, l'accès se ferme au début du mois impayé. Rien n'est effacé, et tout rouvre dès que le paiement est reçu. Les mois de l'engagement en cours restent dus.",
  },
  {
    q: "J'ai plusieurs restaurants, y a-t-il une remise ?",
    a: `Oui. Dès que deux restaurants de votre compte sont abonnés, chaque facture a ${GROUP_DISCOUNT_PERCENT} % de remise, automatiquement. Chaque restaurant a sa facture, au nom de sa société.`,
  },
];

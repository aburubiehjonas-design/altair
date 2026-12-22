import {
  ALL_MODULES_PRICE_CENTS,
  GROUP_DISCOUNT_PERCENT,
  LAUNCH_MONTHS,
  LAUNCH_PLACES,
  MODULE_PRICE_CENTS,
  TRIAL_MONTHS,
  priceCents,
} from "@/lib/billing/pricing";

/** Questions sur le prix : page Tarifs, reprises dans la FAQ. Chaque réponse décrit ce que fait réellement ALTAIR. */
export const PRICING_FAQ: { q: string; a: string }[] = [
  {
    q: "Combien coûte ALTAIR ?",
    a: `${priceCents(MODULE_PRICE_CENTS)} HT par module et par mois, ou ${priceCents(ALL_MODULES_PRICE_CENTS)} HT par mois pour tous les modules. Le prix est par établissement, TVA de 20 % en plus, sans engagement.`,
  },
  {
    q: "Qui profite de l'offre de lancement ?",
    a: `Les ${LAUNCH_PLACES} premiers membres inscrits : ${LAUNCH_MONTHS} mois gratuits avec tous les modules. Le nombre de places affiché est le vrai : il baisse à chaque compte confirmé. Quand il n'en reste plus, chaque nouveau membre a ${TRIAL_MONTHS} mois d'essai gratuit. Une seule période gratuite par entreprise.`,
  },
  {
    q: "Faut-il donner une carte bancaire pour essayer ?",
    a: "Non. Vous choisissez vos modules et votre moyen de paiement seulement si vous décidez de continuer. Vous êtes prévenu par e-mail 30 jours, 7 jours et la veille de la fin de la période gratuite.",
  },
  {
    q: "Que se passe-t-il à la fin de la période gratuite ?",
    a: "Si vous vous abonnez, rien ne change pour votre équipe. Sinon, l'accès s'arrête et aucun paiement n'est demandé. Vos données restent conservées et vous pouvez les télécharger.",
  },
  {
    q: "Comment payer, et ai-je une facture ?",
    a: "Par prélèvement SEPA ou par carte bancaire. Vous donnez votre IBAN ou votre carte une seule fois, sur la page sécurisée de Stripe, puis tout est automatique. Chaque mois, une facture avec la TVA est créée pour chaque établissement, et le SIREN de votre société y figure. ALTAIR ne voit jamais votre numéro de carte ni votre IBAN.",
  },
  {
    q: "Puis-je changer de modules ?",
    a: "Oui, à tout moment. Un module ajouté est facturé tout de suite, seulement pour les jours qui restent dans le mois. Un module retiré reste ouvert jusqu'à la fin du mois payé, puis n'est plus facturé.",
  },
  {
    q: "Puis-je arrêter quand je veux ?",
    a: "Oui, depuis Réglages, Abonnement. L'accès reste ouvert jusqu'à la fin du mois payé.",
  },
  {
    q: "Comment marche le tarif groupe ?",
    a: `Dès que deux établissements de votre compte sont abonnés, chacun a ${GROUP_DISCOUNT_PERCENT} % de remise. Elle s'applique toute seule, sans engagement. Chaque établissement a sa facture, au nom de sa société. S'il n'en reste qu'un, il revient au prix normal.`,
  },
];

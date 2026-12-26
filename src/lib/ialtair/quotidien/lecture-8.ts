import { avec, APPAREIL_DE_CUISINE } from "./mots";

/** Les avances sur salaire, les bons de livraison, les horaires de pointe et les dates dépassées. La première règle reconnue répond. */
export function lecture8(texte: string): string | null {
  // « Mon chef veut une avance de 300 euros » : la règle ; « un salarié veut un acompte » garde son guide.
  if (
    /(?<= |^)(?:veu[tx]|demande\w*|voudrait|reclame|besoin d)(?= ).*(?<= )avance(?= |$)/.test(texte) &&
    /(?<= |^)(?:chef|cuisini\w*|serveu\w*|commis|plongeu\w*|salariee?|employee?|equipier|quelqu un|apprentie?)(?= |$)/.test(
      texte,
    ) &&
    !/(?<= |^)(?:fournisseur|client|clients)(?= |$)/.test(texte)
  )
    return "regle de l acompte sur salaire";
  // « Je fais quoi du bon de livraison ? » : la réserve à écrire, et non les livraisons attendues.
  if (
    /^(?:et )?(?:je|on) (?:fais|fait|mets|met|ecris|ecrit|note) quoi (?:du|sur le|avec le|pour le) (?:bon(?: de livraison)?|bl)$/.test(
      texte,
    )
  )
    return "reserve sur le bon de livraison que faire";
  // « Combien on a mis de côté cette année ? » : ce qu'il reste une fois tout payé.
  const cote =
    /^combien (?:de sous |d argent |de tresorerie )?(?:(?:on|j|nous) )?(?:ai |a |avons )?(?:mis|mettre|met|mets) de cote(.*)$/.exec(
      texte,
    );
  if (cote) return `combien j ai gagne${cote[1]}`;
  // « Quel serveur fait le plus d'heures ? » : des heures par personne, le nom d'abord.
  const heures =
    /^(?:quel(?:le)? (serveu\w*|cuisini\w*|salariee?|employee?|personne|commis)|qui (en cuisine|en salle|au bar)) (?:fait|a fait|travaille|a travaille|bosse) le (plus|moins)(?: d heures?)?(?! (?:de |d )[a-z])(.*)$/.exec(
      texte,
    );
  if (heures) {
    const groupe = heures[2] ?? (/^(?:serveu|cuisini|commis)/.test(heures[1]!) ? `parmi les ${heures[1]}` : "");
    return `qui a fait le ${heures[3]} d heures ${groupe}${heures[4]}`.trim();
  }
  // « Combien je paye mes salariés en moyenne ? » : pas un produit du catalogue.
  if (
    /^combien (?:je |on |nous )?(?:paye?s?|payons|donne|gagnent?|coutent?|touchent?) (?:a )?(?:mes |les |nos |un )?(?:salariee?s?|employee?s?|serveurs?|cuisiniers?|equipe) en moyenne$|^(?:quel est (?:le |mon )?)?salaire moyen(?= |$)/.test(
      texte,
    )
  )
    return avec("cout d une heure de travail", texte);
  // « Coût moyen d'une heure en novembre » : l'heure de travail, et non toute la masse salariale.
  if (/^(?:quel est )?(?:le |mon )?cout moyen d une heure(?: en \w+| ce mois(?: ci)?| le mois dernier)?$/.test(texte))
    return avec("cout d une heure de travail", texte);
  // « Bonne année », « joyeux Noël » : des vœux, et non une période.
  if (
    /^(?:(?:et )?(?:bonne (?:annee|fetes?)|bonnes fetes|joyeux noel|joyeuses (?:fetes|paques)|meilleurs voeux|bon (?:noel|reveillon|appetit|week end|dimanche))(?: (?:a (?:toi|vous|tous)|\d{4}|ialtair|ia ltair))*)$/.test(
      texte,
    )
  )
    return "bonne journee";
  // « Combien j'ai fait à midi ? » : le midi d'aujourd'hui.
  if (/^combien (?:j ai|on a|nous avons) (?:fait|vendu|encaisse) (?:a|le) midi$/.test(texte))
    return "combien j ai fait ce midi";
  // « Combien de clients viennent le lundi ? » : un lundi habituel, et non le dernier.
  const habituel =
    /^(?:il y a |on a |j ai )?(combien de (?:clients|couverts|monde|personnes)) (?:(?:viennent|vient|passent|j ai|on a|on fait|je fais|en general|d habitude) )+(?:le|les|chaque) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?: en general| d habitude)?$/.exec(
      texte,
    );
  if (habituel) return `combien de clients le ${habituel[2]} en moyenne`;
  // « Les horaires de pointe » : les ventes par heure, et non les horaires de l'équipe.
  if (
    /(?<= |^)(?:heures?|horaires?) (?:de pointe|d affluence|de rush|les plus (?:charges|chargees|fortes))(?= |$)/.test(
      texte,
    )
  )
    return "a quelle heure j ai le plus de monde";
  // « La date limite de paiement est dépassée » : les factures en retard, et non les moyens de paiement.
  if (
    /(?<= |^)(?:dates?(?: limites?)?|delais?|echeances?) (?:de |du |des )?(?:paiements?|reglements?|factures?) (?:est|sont) (?:\w+ )?(?:depassee?s?|passee?s?)$/.test(
      texte,
    )
  )
    return "quelles factures sont en retard";
  // « Mon four affiche E12 » : un code d'erreur, et non une affiche.
  if (
    /(?<= |^)(?:affich\w*|marqu\w*|indiqu\w*|code|message) (?:\w+ ){0,2}?(?:[a-z]{1,3} ?\d{1,3}|err\w*(?: \d{1,3})?)$/.test(
      texte,
    ) &&
    APPAREIL_DE_CUISINE.test(texte)
  )
    return `${APPAREIL_DE_CUISINE.exec(texte)![0]} affiche un code erreur`;
  // « La crème a dépassé sa date » : la date limite du produit.
  if (
    /^(?!.*(?<= |^)(?:factures?|contrats?|paiements?|declarations?|visites?|combien|quels?|quelles?)(?= |$)).*(?<= )(?:a|ont) (?:largement |deja )?depasse (?:sa|la|leur) (?:date|dlc)(?= |$)/.test(
      texte,
    )
  )
    return "dlc depassee je peux servir";
  // « Qui a annulé pour demain ? » : les réservations. « Qui a annulé un ticket ? » reste une affaire de caisse.
  const annule =
    /^(?:qui a annulee?|combien (?:de tables?|de clients?|de reservations?)? ?(?:ont |a )?annulee?s?|(?:combien d |des |les |il y a des )?annulations?) (?:de |pour )?(ce soir|ce midi|demain(?: soir| midi)?)$/.exec(
      texte,
    );
  if (annule) return `combien de reservations annulees ${annule[1]}`;
  // « Le gaz par rapport à l'an dernier » : la dépense d'énergie, et non le CA.
  if (
    /^(?:le |la |mon |ma |l )?(?:gaz|electricite|eau|energie) (?:(?:par rapport|compare\w*) a |contre )(?:l an(?:nee)? (?:derniere?|passee?)|l annee d avant)$/.test(
      texte,
    )
  )
    return "energie sur un an par rapport a l an dernier";
  // « Un contrôleur est là, je lui montre quoi ? »
  if (
    /(?<= |^)(?:controleu\w*|inspect\w*|services? veterinaires?|hygiene)(?= ).*(?<= )(?:montr\w*|donn\w*|present\w*|prepar\w*|fais quoi|faire quoi)(?= |$)/.test(
      texte,
    ) &&
    /(?<= |^)(?:est la|arrive\w*|debarque|devant|vient|passe)(?= |$)/.test(texte) &&
    !/(?<= |^)(?:travail|urssaf|impots?|fiscal|douanes?)(?= |$)/.test(texte)
  )
    return "l inspecteur est arrive que montrer";

  return null;
}

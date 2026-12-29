import { MOIS, quand, jours, JOUR_DIT } from "./mots";

/** Les horaires d'ouverture, l'équipe prévue et les simulations. */
function horairesEtSimulations(texte: string): string | null {
  // « Combien d'heures on ouvre par semaine » : vos horaires, et non la durée légale du travail.
  if (
    /^combien d heures? (?:est ce qu )?(?:on|je|nous) (?:est |sommes |suis )?(?:ouvre|ouvert|ouvrons|ouverts?)(?: par (?:jour|semaine|mois))?$/.test(
      texte,
    )
  )
    return "nos horaires d ouverture";

  // « Quel est mon produit phare »
  if (
    /^(?:quel(?:le)? est |c est quoi )?(?:mon |ma |le |la |notre )?(?:produit|plat|vente) (?:phare|vedette|star|numero (?:1|un))$/.test(
      texte,
    )
  )
    return "produit le plus vendu";

  // « Combien de personnes en cuisine samedi soir ? » : l'équipe prévue. « … prévues samedi soir » : les clients réservés.
  const poste = new RegExp(
    `^combien (?:de |d )?(?:personnes?|monde|gens|cuisiniers?|serveurs?) (?:il y a |j ai |on a |sont )?(?:prevue?s? )?en (cuisine|salle) (${JOUR_DIT})$`,
  ).exec(texte);
  if (poste) return `qui travaille ${poste[2]} en ${poste[1]}`;
  const attendus = new RegExp(
    `^combien (?:de |d )?(?:personnes?|monde|clients?|gens) (?:(?:sont|est|j ai|on a|de) )*(?:prevue?s?|attendue?s?) (${JOUR_DIT})$`,
  ).exec(texte);
  if (attendus) return `combien de couverts reserves ${attendus[1]}`;

  // « Le chef dit qu'on jette trop, combien ? »
  if (/(?<= |^)(?:on|je|qu on|que je|equipe|cuisine) jett?e\w* (?:trop|beaucoup)(?= |$)/.test(texte))
    return `gaspillage ${jours(texte) || quand(texte)}`.trim();

  // « Si j'embauche un commis à 2 000 € brut, ça me coûte quoi ? », « … il faut vendre combien ? »
  const embauche =
    /^si (?:je |j |on |nous )(?:embauche|recrute|prends|prend)\w* (?:un |une )[a-z]+(?: [a-z]+)? (?:a |paye a |payee a )(\d{3,5}) ?(?:€|euros?)(?: (brut|net))?( .*)?$/.exec(
      texte,
    );
  if (embauche)
    return / (?:coute\w*|revient|cout)(?= |$)/.test(embauche[3] ?? "")
      ? `un salarie a ${embauche[1]} € ${embauche[2] ?? "brut"} me coute combien`
      : `combien de ventes pour payer un salarie a ${embauche[1]} €`;

  // « Quel objectif me fixer pour janvier ? » : aucun n'est écrit, la prévision en donne la base.
  const viserMois = new RegExp(
    `^(?:quel |c est quoi le bon |un bon )objectif (?:de ca |de chiffre d affaires )?(?:(?:je|on|devrais|devrait|dois|doit|peux|peut|me|se|nous|faut|il) )*(?:fixer|viser|mettre|choisir|prendre|donner|proposer)(?: (?:pour|en) (${MOIS}|le mois prochain|l annee prochaine))?$`,
  ).exec(texte);
  if (viserMois)
    return `prevision du chiffre d affaires ${(viserMois[1] ?? "le mois prochain").replace(/^(?=[jfmasond][a-z]+$)/, "de ")}`;

  // « Si je perds 10 % de clients, je suis dans le rouge ? » : la simulation, qui dit déjà ce qui reste à payer.
  const perduTant =
    /^(si (?:je|on|nous) (?:perds?|perd|perdons|gagne|gagnons) \d{1,2}(?:,\d+)? ?% (?:de |des )?(?:mes )?(?:clients?|couverts?|ventes?|ca|chiffre)) (?:est ce que |alors )?(?!.*(?:combien de temps|tiens|tenir))(?:je|on|c est|ca|nous) .*$/.exec(
      texte,
    );
  if (perduTant) return perduTant[1]!;

  // « Si mes prix montent de 3 %, je gagne combien ? »
  const montent =
    /^si (?:mes |les |nos |tous mes )prix (montent|augmentent|baissent|diminuent) de (\d{1,2}(?:,\d+)? ?(?:%|pour ?cents?))(?= |$)/.exec(
      texte,
    );
  if (montent) return `si j ${/^(?:mon|aug)/.test(montent[1]!) ? "augmente" : "baisse"} mes prix de ${montent[2]}`;

  // « Combien je dépense par jour ? » : vos charges, et non ce que dépense un client.
  if (
    /^(?:combien )?(?:je |on |nous )(?:depenses?|depensons) (?:combien )?par (jour|mois|semaine)(?: en moyenne)?$/.test(
      texte,
    )
  )
    // « En moyenne » demande la moyenne de plusieurs semaines ou mois, et non la période en cours (C19-428).
    return `charges ${/par (?:jour|(?:mois|semaine)(?: en moyenne)?)/.exec(texte)![0]}`;
  return null;
}

/** Ce qui est payé à une enseigne, les contrôles et les règles du travail. */
function controlesEtRegles(texte: string): string | null {
  // « Combien j'ai payé Boucherie Martin cette année ? » : le nom vient juste après le verbe.
  const payeA =
    /^combien (?:j ai|on a|nous avons) (?:paye|regle|verse) (?:a )?(?:la |le |l )?(?=[a-z]{4,})(?!(?:en|de|d|pour|mes|mon|ma|les|le|la|un|une|chaque|cette|ce|hier|sur|charges?|salaires?|loyer|factures?|impots?|tva|electricite|gaz|assurances?|fournisseurs?)(?= |$))(.+)$/.exec(
      texte,
    )?.[1];
  if (payeA) return `combien j ai achete chez ${payeA}`;

  // « La crèmerie m'a livré quand la dernière fois ? »
  const livre =
    /^(?:quand (?:est ce que )?)?(?:la |le |l )?([a-z]{4,}(?: [a-z]{4,})?) (?:m |nous )(?:a|avait) livree?s? (?:quand|la derniere fois)(?: la derniere fois| pour la derniere fois)?$/.exec(
      texte,
    )?.[1];
  if (livre) return `derniere livraison recue chez ${livre}`;

  // « C'est férié quand ? », « on est rentable depuis quand ? », « explique-moi ce que veut dire la marge »
  if (
    /^(?:c est |il y a )?(?:un )?(?:jour )?ferie (?:c est )?quand(?: la prochaine fois| le prochain)?$|^quand (?:est|sera) le prochain ferie$|^quand est ce (?:que c est |qu il y a un jour )?ferie$/.test(
      texte,
    )
  )
    return "prochain jour ferie";
  if (
    /^(?:je suis|on est|nous sommes) (?:rentables?|dans le vert|beneficiaires?) depuis quand$|^depuis quand (?:je suis|on est|nous sommes) (?:rentables?|dans le vert)$/.test(
      texte,
    )
  )
    return "seuil de rentabilite";
  const mot1 =
    /^(?:explique(?:r)?(?: moi)?|dis moi|tu peux m expliquer) (?:ce que (?:veut dire|signifie|c est que)|c est quoi|le mot) (.+)$/.exec(
      texte,
    )?.[1];
  if (mot1) return `que veut dire ${mot1}`;

  // « L'inspecteur arrive, je montre quoi ? »
  if (
    /(?<= |^)(?:inspect\w*|ddpp|controle (?:d |de l )?(?:hygiene|sanitaire))(?= |$)/.test(texte) &&
    /(?<= |^)(?:montrer?|presenter?|preparer?|sortir|sors|documents?|papiers?)(?= |$)/.test(texte) &&
    // Le travail, l'URSSAF, la commission de sécurité demandent d'autres papiers.
    !/(?<= |^)(?:quand|note|resultat|travail|urssaf|commission|securite|fisc\w*|impots?|douanes?)(?= |$)/.test(texte)
  )
    return "que faut il montrer a l inspecteur";

  // « Est-ce que j'achète trop cher mes légumes ? » : leur prix, faute de prix du marché.
  const cher =
    /^(?:est ce que )?(?:j achete|on achete|je paye?|je paie|on paye|on paie|nous payons) (?:pas )?trop chere?s? (?:mes |les |le |la |l |nos |mon |ma )?([a-z]{3,})$/.exec(
      texte,
    )?.[1];
  if (
    cher &&
    !/^(?:loyer|electricite|gaz|eau|assurances?|energie|charges?|salaires?|equipe|personnel|impots?)$/.test(cher)
  )
    return `prix ${cher.endsWith("s") ? "des" : "du"} ${cher}`;

  // « On m'a contrôlé quand la dernière fois ? », « prépare-moi la réunion de lundi »
  if (
    /^(?:(?:on|l inspect\w*|la ddpp) (?:m a|nous a|est|s est) (?:controle\w*|passee?|venue?) (?:quand|la derniere fois)(?: la derniere fois)?|quand (?:a eu lieu |etait |est ce qu on a eu )?(?:mon |le |notre )?dernier controle)$/.test(
      texte,
    )
  )
    return "dernier controle d hygiene";
  if (
    /^(?:prepare\w*|organise\w*)(?: moi)? (?:la |une |ma |notre )?(?:reunion|brief\w*)(?= |$)(?!.* comptable)/.test(
      texte,
    )
  )
    return "compte rendu de la semaine derniere";

  // « Maël a commencé quand ? » : la date de son contrat.
  const debut =
    /^(?:quand (?:est ce que |est ce qu )?)?([a-z]{3,}) (?:a (?:commence|demarre|ete embauchee?|debute)|est (?:arrivee?|entree?))(?: (?:quand|depuis quand|chez nous|a travailler|ici))*$/.exec(
      texte,
    )?.[1];
  if (
    debut &&
    /quand/.test(texte) &&
    !/^(?:elle|baisse|hausse|service|chantier|travaux|semaine|mois|equipe)$/.test(debut)
  )
    return `quand ${debut} a commence`;

  // « Yanis peut faire 50 heures cette semaine ? », « combien de repos entre deux services ? » : la règle.
  if (
    /^(?:est ce que |est ce qu )?(?:\w+ ){1,3}(?:peut|a le droit de) (?:faire|travailler) \d{2} ?h(?:eures?)?(?: (?:par|cette|la|en une|dans la) semaine(?: prochaine)?)?$/.test(
      texte,
    )
  )
    return "heures max par semaine";
  if (/(?<= |^)repos entre (?:deux|2) (?:services|jours|journees|shifts)(?= |$)/.test(texte))
    return "repos entre deux journees";
  if (
    /^combien (?:est ce que )?(?:je|on|nous) (?:paye?|paie|payons|dois payer|doit payer) (?:pour )?(?:un |les )?jours? feries?$/.test(
      texte,
    )
  )
    return "combien payer un extra un jour ferie";

  return null;
}

/** Les horaires d'ouverture, les simulations, les contrôles et les règles du travail. La première règle reconnue répond. */
export function lecture3(texte: string): string | null {
  return horairesEtSimulations(texte) ?? controlesEtRegles(texte);
}

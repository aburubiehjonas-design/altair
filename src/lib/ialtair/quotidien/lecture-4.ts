import { quand } from "./mots";

/** Le coût de l'équipe, les services reliés, ce qu'il reste après les salaires et les commandes à passer. La première règle reconnue répond. */
export function lecture4(texte: string): string | null {
  // « Le personnel me coûte combien par couvert ? »
  if (
    /(?<= |^)(?:personnel|equipe|salaires?|masse salariale)(?= |$)/.test(texte) &&
    /(?<= |^)(?:par (?:couvert|client)|coute (?:un |chaque )(?:couvert|client)|(?:un |chaque )(?:couvert|client) (?:me |nous )?coute)(?= |$)/.test(
      texte,
    )
  )
    return `cout du personnel par couvert ${quand(texte)}`.trim();

  // « Combien de jours d'ouverture ce mois-ci ? »
  if (/^(?:combien de|nombre de) jours (?:d ouverture|de vente|de service|ouvres du restaurant)(?= |$)/.test(texte))
    return `combien de jours ouverts ${quand(texte) || "ce mois ci"}`;

  // « Je gagne combien sur 100 € de vente ? » : la part qui reste, sur un mois fini.
  if (/(?<= |^)(?:gagne|reste|garde|touche)\w* (?:\w+ ){0,2}(?:sur|pour) (?:100|cent) ?(?:€|euros?)(?= |$)/.test(texte))
    return "combien je gagne sur 100 € de ventes";

  // « Il y a combien de personnes au total ce soir ? »
  if (
    /^(?:il y a |on a |on aura |y aura t il |il y aura )?combien de (?:personnes|clients|couverts|monde) (?:au total |en tout )?(?:ce soir|ce midi|demain(?: soir| midi)?)(?: au total| en tout)?$/.test(
      texte,
    )
  )
    return `combien de couverts reserves ${/(?:ce soir|ce midi|demain(?: soir| midi)?)/.exec(texte)![0]}`;

  // « Mes ventes sont à jour ? », « quelle appli est connectée ? », « pourquoi tu ne vois pas mes factures ? »
  if (/^(?:est ce que )?(?:mes|les) (?:ventes|chiffres) sont (?:bien |toutes )?(?:a jour|completes?|la)$/.test(texte))
    return "est ce que la caisse est connectee";
  if (
    /^quel(?:le)?s? (?:applis?|applications?|logiciels?|outils?|services?|comptes?) (?:est|sont) (?:connectee?s?|reliee?s?|branchee?s?)$/.test(
      texte,
    ) ||
    /^pourquoi (?:est ce que )?(?:tu |vous |on )?(?:ne |n )?(?:vois|voyez|voit|as|avez|trouves?|connais|lis) (?:pas|rien)(?: (?:mes|les|de|d|a|dans|ma|mon|la|le) ?\w*){1,3}$/.test(
      texte,
    )
  )
    return "quels services sont relies";

  // « Mon attestation hygiène est valable jusqu'à quand ? »
  if (
    /(?<= |^)(?:attestation|formation|certificat|diplome) (?:d |de |a |l |haccp )*(?:hygiene|haccp)(?= |$)/.test(
      texte,
    ) &&
    /(?<= |^)(?:valable|valide|expire\w*|renouvel\w*|perime\w*|a jour|jusqu)(?= |$)/.test(texte)
  )
    return "attestation de formation hygiene valable jusqu a quand".replace("valable jusqu a quand", "expire quand");

  // « D'où tu sors ce chiffre », « tes sources ? » : l'explication du calcul.
  if (
    /^(?:d ou (?:tu )?(?:sors|sort|prends|tiens|viennent|vient|tires)(?: tu)? (?:ce|ces|tes|les|ca)(?: chiffres?| montants?)?|(?:quelles sont )?(?:tes|vos|les) sources|c est quoi (?:tes|la|ta) sources?)$/.test(
      texte,
    )
  )
    return "d ou vient ce chiffre";

  // « La chambre froide est restée au froid cette semaine ? » : ses relevés, et non le bilan de tous les contrôles.
  // « Je suis trop staffé demain midi ? » : le planning, et non les ventes prévues.
  const trop =
    /^(?:est ce qu(?:e)? )?(?:je |on |nous )?(?:suis|est|sommes)(?: je| on| nous)? (?:(?:trop |sur |sous |assez |bien )?staffe\w*|en (?:sur|sous) ?effectif|en surnombre|trop nombreux)((?: \w+)*)$/.exec(
      texte,
    );
  if (trop) return `est ce que j ai ${/sous|assez|bien/.test(texte) ? "assez" : "trop"} de monde au planning${trop[1]}`;

  // « Qu'est-ce qui m'a coûté le plus cher en novembre ? » : vos charges, et non les hausses de prix.
  const coute =
    /^(?:qu est ce qui |ce qui )(?:m |me |nous )?(?:a |ont )?coute(?:nt)? le plus(?: cher)?((?: (?:en|ce|cette|le|la|l|sur|hier|depuis) ?.*)?)$/.exec(
      texte,
    );
  if (coute) return `plus grosses charges${coute[1]}`;

  // « Je veux fermer une semaine en août, ça me coûte combien ? » : la fermeture chiffrée, et non les salaires d'août.
  const fermeture =
    /^(?:je veux |on veut |je voudrais |je pense |je vais |on va )?(?:fermer|si (?:je|on) ferme) (.+?) (?:ca |cela )?(?:me |nous )?(?:coute|couterait|ferait perdre|fait perdre|coutera) combien$/.exec(
      texte,
    )?.[1];
  if (fermeture) return `si je ferme ${fermeture} je perds combien`;
  // « Combien on a gagné hier après les salaires ? » : ce qu'il reste, et non ce que l'équipe a coûté.
  const apresSalaires =
    /^combien (?:(?:on|j|nous) (?:a |ai |avons )?|il (?:nous |me )?)(?:gagne\w*|reste\w*|fait)(?: (.+?))? apres (?:avoir paye )?(?:les |mes |nos )?(?:salaires|paies|charges|frais)$/.exec(
      texte,
    );
  if (apresSalaires && !/(?<= )(?:banque|compte|tresorerie)(?= |$)/.test(texte))
    return `resultat ${apresSalaires[1] ?? ""}`.trim();
  // « Il faut commander quoi pour demain ? », « mon équipe fait trop d'heures ? », « je perds de l'argent sur Deliveroo ? ».
  if (
    /^(?:il faut |je dois |on doit |faut il )?(?:commander |racheter )(?:quoi|quels? produits?)(?: (?:pour )?(?:demain|cette semaine|la semaine prochaine|aujourd hui|ce week end|le week end))?$|^(?:qu est ce que |que |quoi )(?:je dois|on doit|il faut|dois je|faut il) (?:commander|racheter)(?: (?:pour )?(?:demain|cette semaine|la semaine prochaine|aujourd hui|ce week end|le week end))?$/.test(
      texte,
    )
  )
    return "quels produits je dois commander";
  if (
    /^(?:est ce que )?(?:mon |l |toute l )equipe (?:fait|travaille|a fait) (?:trop(?: d heures)?|beaucoup d heures(?: sup\w*)?)$/.test(
      texte,
    )
  )
    return "heures supplementaires de l equipe ce mois ci";
  const surPlateforme =
    /^(?:est ce que )?(?:je |on |nous )(?:perds?|perdons|gagne|gagnons) (?:de l argent|trop|quelque chose) (?:sur|avec|chez) (deliveroo|uber(?: eats)?|just eat|les plateformes)$/.exec(
      texte,
    )?.[1];
  if (surPlateforme) return `combien me coute ${surPlateforme}`;
  // « Quels sont mes points faibles ? », « les mois les plus calmes », « combien de personnes pour le réveillon ? ».
  if (
    /^(?:quels? (?:est|sont) )?(?:mes|nos|les|mon|le) (?:points? (?:faibles?|negatifs?|noirs?)|faiblesses?|defauts?)(?: du restaurant| du resto)?$/.test(
      texte,
    )
  )
    return "points a surveiller";
  if (
    /^(?:quels? (?:est |sont )?)?(?:mon |mes |le |les )?mois (?:est |sont |ou je suis |ou on est )?(?:le |les )(?:plus |moins )(?:calmes?|creux|faibles?|forts?|charges?|bons?)$|^quel est le (?:meilleur|bon) moment pour (?:prendre (?:des |mes )?(?:vacances|conges)|fermer(?: pour les vacances)?)$/.test(
      texte,
    )
  )
    return "ventes mois par mois";
  if (
    /^(?:(?:combien (?:de |d )|les |mes |des |nos )?(?:personnes|clients|couverts|monde|gens|reservations?|tables?) (?:(?:sont |est )?(?:prevue?s?|attendue?s?|reservee?s?) )?|(?:j ai|on a) (?:combien de |des )(?:reservations|tables) )(?:pour |a |au )(?:le |la )?(?:soir du |soir de )?(?:reveillon(?: du (?:nouvel an|31|31 decembre))?|31|31 decembre|nouvel an|saint sylvestre)$/.test(
      texte,
    )
  )
    return "combien de reservations le 31 decembre";
  if (
    /^(?:quelle? est |c est quoi )?(?:la |les )?(?:dates? (?:de peremption|limites?)|dlc) (?:du |de la |des |de l |de )(?!(?:documents?|contrats?|assurances?|extincteurs?)(?= |$))[a-z]{3,}(?: (?!(?:est|sont|a|depass\w*|je|on|passee?)(?= |$))[a-z]+){0,2}$/.test(
      texte,
    )
  )
    return "quels produits periment bientot";

  // « Dates limites dans le frigo » : ce qui va périmer, et non la température.
  if (/^(?:les |mes |quelles )?(?:dates? limites?|dlc|ddm)(?: (?:dans|du|de|au|des|a) .*)?$/.test(texte))
    return "quels produits periment bientot";

  if (
    /^(?:quand est |c est quand |date (?:de |du ))?(?:mon |le |ma |la )?prochaine? (?:controle|inspection|visite) (?:d |de |des |de l )?(?:hygiene|sanitaires?|ddpp|services? veterinaires?|inspecteur)$/.test(
      texte,
    )
  )
    return "quand passe l inspecteur";

  // « Gagner 1 000 € de plus », « rembourser un four à 8 000 € » : les ventes en plus qu'il faut.
  const viser =
    /^(?:de combien |combien )(?:est ce que )?(?:je |on |il )?(?:dois |doit |faut )?(?:je )?(?:augmenter|monter|vendre|faire)? ?(?:de |mes |mon |le |les |en )*(?:ventes?|ca|chiffre(?: d affaires)?|plus)? ?(?:de plus )?pour gagner (\d{2,6}) ?(?:€|euros?)(?: de plus| en plus)?$/.exec(
      texte,
    );
  if (viser) return `combien de ventes pour payer une depense de ${viser[1]} euros`;
  const rembourse =
    /^(?:en )?combien de (?:temps|mois) pour (?:rembourser|amortir|rentabiliser) (?!.*(?<= )(?:prets?|emprunts?|credits?|dettes?)(?= ))(?:un |une |mon |ma |le |la )?(\w+(?: \w+)?) (?:a|de) (\d{2,6}) ?(?:€|euros?)$/.exec(
      texte,
    );
  if (rembourse) return `combien de ventes pour payer un ${rembourse[1]} a ${rembourse[2]} euros`;

  // « Qui était en salle samedi soir ? » : samedi passé, et non le prochain.
  const passe =
    /^(qui (?:etait|etaient|travaillait|travaillaient|bossait|bossaient)(?: \w+){0,3}?) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?! dernier)((?: au)? (?:midi|soir|matin))?$/.exec(
      texte,
    );
  if (passe) return `${passe[1]} ${passe[2]} dernier${passe[3] ? ` au ${passe[3].trim().replace("au ", "")}` : ""}`;

  return null;
}

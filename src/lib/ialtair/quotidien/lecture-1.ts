import { MOIS, quand, avec, jours, LIVREE_PAR, TECHNICIEN, HEURES_PREVUES, SUJETS_CHIFFRES } from "./mots";
import { AUTREMENT_DIT } from "./autrement-dit";

/** Les pertes, les températures et les heures faites. */
function pertesEtHeures(texte: string): string | null {
  // Un verbe seul : ce qui est jeté ou perdu en stock est une perte notée, et non un résultat.
  if (
    /^(?:combien |qu est ce qu |qu est ce que |ce qu |quoi )?(?:de \w+ )?(?:est ce qu )?(?:j ai|on a|on|je|nous avons) (?:jett?e\w*|gaspille\w*|balance)(?= |$)(?! combien de)/.test(
      texte,
    ) ||
    /^combien (?:j ai|on a|je|on|nous avons) (?:de )?(?:perdu\w*|perds?|perd) (?:en|de|dans le|sur le) (?:stocks?|nourriture|marchandises?|produits?)(?= |$)/.test(
      texte,
    ) ||
    /^(?:on a|j ai|on|je) (?:perdu|perds?) combien (?:en|de|dans le|sur le) (?:stocks?|nourriture|marchandises?|produits?)(?= |$)/.test(
      texte,
    ) ||
    /^(?:je|on|nous) (?:jett?e\w*|jetons|gaspill\w*) (?:trop|beaucoup|encore|autant)(?= |$)/.test(texte) ||
    /(?<= |^)(?:perds?|perd|perdu|coute|perdons|part) (?:combien )?(?:en|dans le|le) (?:gaspillage|gachis|poubelle)(?= |$)/.test(
      texte,
    ) ||
    /^combien (?:j ai|on a|nous avons) casse (?:d |de |des )/.test(texte) ||
    /^(?:mes |les )?pertes (?:notees|saisies|declarees|enregistrees)(?= |$)/.test(texte)
  )
    return `gaspillage ${jours(texte) || quand(texte)}`.trim();

  // Tournures de tous les jours (C15-325) : chacune a déjà sa réponse, sous un autre nom.
  const passage = TECHNICIEN.exec(texte)?.[1];
  if (passage) return `quand est le prochain entretien de ${passage}`;
  if (HEURES_PREVUES.test(texte)) return texte.replace(HEURES_PREVUES, "combien d heures au planning");
  // « Quelle est la température du frigo 1 maintenant ? »
  const aLInstant = /^(.*(?<= |^)temperatures?(?= |$).*) (?:la )?(?:maintenant|en ce moment|actuellement)$/.exec(
    texte,
  )?.[1];
  if (aLInstant) return aLInstant;
  if (
    /^(?:quels? |que |qu est ce que )(?:produits? )?(?:je dois|dois je|il faut|faut il|on doit) (?:utiliser|consommer|passer|sortir) (?:en premier|d abord|vite|rapidement)$/.test(
      texte,
    )
  )
    return "quels produits periment bientot";
  if (
    /^(?:mon |le )?(?:ca|chiffre(?: d affaires)?) (?:de |d |a la fin de |en fin d )?(?:l annee|annee|cette annee) (?:sera|va etre|finira|devrait etre) (?:de |a )?(?:combien|quel)$/.test(
      texte,
    )
  )
    return "prevision du ca de l annee";
  // « Mes heures d'hier ? » : les heures de l'équipe, et non leur coût.
  const heuresHier =
    /^(?:combien d |les |mes |nos )heures (?:de travail )?(?:d |de )?(hier|la semaine derniere|cette semaine|ce mois ci|avant hier)$/.exec(
      texte,
    )?.[1];
  if (heuresHier) return `heures travaillees ${heuresHier}`;
  // « Les heures de l'équipe avant-hier » : le même cas, l'équipe nommée. « Heures sup » et « coût » gardent leur réponse.
  const heuresEquipe =
    /^(?!.*(?<= )(?:sup\w*|cout\w*|euros?|prevues?|planning)(?= |$))(?:combien d |les |mes |nos |l )?heures (?:de travail |travaillees )?(?:de l equipe|du personnel|de mes salaries|des salaries)(?: (.+))?$/.exec(
      texte,
    );
  if (heuresEquipe) return `heures travaillees ${heuresEquipe[1] ?? ""}`.trim();
  return null;
}

/** Les prix d'achat, le résultat comparé et le planning jugé. */
function prixEtResultat(texte: string): string | null {
  // « Mon beurre coûte combien au kilo ? »
  const prixAu =
    /^(?:mon |ma |mes |le |la |les |l )([a-z]{3,}(?: [a-z]{4,})?) (?:me )?coute(?:nt)? combien (?:au |le |du |la |a la |a l )(?:kilo|kg|litre|piece|unite|bouteille)$/.exec(
      texte,
    )?.[1];
  if (prixAu) return `prix du ${prixAu}`;
  // « Couteau à huîtres combien », « le saumon combien ? » : un article et son prix, jamais un sujet du tableau de bord.
  const articleCombien =
    /^(?:le |la |les |l |un |une |des |mon |ma |mes )?((?!(?:et|on|je|il|ca|ce|ils|en|au|a|pour|avec|du|de|depuis)(?= ))[a-z]{4,}(?: [a-z]+){0,3}) (?:ca (?:coute|vaut|fait) |c est |ca fait )?combien$/.exec(
      texte,
    )?.[1];
  if (articleCombien && !SUJETS_CHIFFRES.test(articleCombien))
    return `prix du ${articleCombien.replace(/^(?:bouteilles?|litres?|kilos?|barquettes?|cartons?|sacs?|futs?|bidons?) (?:de |d )/, "")}`;
  const heuresDuJour =
    /^(?:(?:montre|donne)(?: moi)? )?(?:les |mes )?ventes (?:par heures?|heure par heure) (?:(?:le|du|de|des|les) )?((?:lun|mar|mercre|jeu|vendre|same)di|dimanche)s?|^(?:(?:montre|donne)(?: moi)? )?(?:les |mes )?ventes (?:de |du |d )((?:lun|mar|mercre|jeu|vendre|same)di|dimanche)s? (?:par heures?|heure par heure)$/.exec(
      texte,
    );
  if (heuresDuJour) return `quelles heures marchent le ${heuresDuJour[1] ?? heuresDuJour[2]}`;
  const moinsCher = /^(?:c est )?qui (?:est|vend) (?:le |la )?moins chere? (?:pour|sur) (.+)$/.exec(texte)?.[1];
  if (moinsCher) return `quel fournisseur est le moins cher pour ${moinsCher}`;
  // « La dernière livraison de Metro » : une enseigne se lit comme « chez Metro », même absente de la liste.
  if (LIVREE_PAR.test(texte)) return texte.replace(LIVREE_PAR, "$1 chez $2");
  // « Chez qui le saumon est le moins cher ? »
  const chezQui =
    /^(?:chez (?:qui|quel fournisseur)|ou) (?:est ce que )?(?:le |la |les |l )(.+) (?:est|sont) (?:le |la |les )?moins cher(?:e?s?)$/.exec(
      texte,
    )?.[1];
  if (chezQui) return `prix du ${chezQui}`;
  const connue = AUTREMENT_DIT.find(([dit]) => dit.test(texte));
  if (connue) return avec(connue[1], texte);
  const paieDe = new RegExp(
    `^(?:combien (?:je |on |nous )?(?:vais|va|allons|devrai|devra) (?:payer|verser|sortir)(?: de| en)? (?:salaires?|paies?)|(?:ma |la )?masse salariale (?:prevue|estimee)) ((?:en |de |pour )?(?:${MOIS})|(?:le |du )?mois prochain)$`,
  ).exec(texte)?.[1];
  if (paieDe) return `combien vont me couter les salaires ${paieDe}`;
  // « Je gagne plus qu'en novembre ? » : les deux résultats, comparés.
  const gagnePlus = new RegExp(
    `^(?:est ce que )?(?:je |on |nous )(?:gagne|gagnons|ai gagne|a gagne) (?:plus|moins|autant|mieux) (?:d argent )?(?:qu|que) (?:en )?(${MOIS}|le mois dernier|l an dernier|l annee derniere)$`,
  ).exec(texte)?.[1];
  if (gagnePlus) return `resultat par rapport a ${gagnePlus}`;
  // « Pourquoi mon chiffre baisse ? » : le sens est d'abord vérifié, comme pour « pourquoi mon CA baisse ».
  const baisse =
    /^pourquoi (?:est ce que )?(?:le |mon |mes |les |notre )?(?:chiffre(?: d affaires)?|recettes?) (baisse|chute|recule|diminue|monte|augmente)(?:nt)?(?= |$)/.exec(
      texte,
    )?.[1];
  if (baisse) return avec(`pourquoi mon ca ${baisse}`, texte);
  // « J'ai trop de monde ? » : le planning du jour face aux ventes prévues, et non la masse salariale du mois.
  const effectifJuge =
    /^(?:est ce que |est ce qu )?(?:j ai|on a|nous avons) (trop|assez) de monde(?: au travail| en equipe)?(?: (aujourd hui|ce soir|ce midi|demain(?: soir| midi)?))?$/.exec(
      texte,
    );
  if (effectifJuge) return `${effectifJuge[1]} de monde ${effectifJuge[2] ?? "aujourd hui"}`;
  // « Commande minimum chez Métro ? » : une condition du fournisseur, et non l'ordre de commander.
  const minimum =
    /^(?:la |quelle? (?:est la )?)?(?:commande (?:minimum|minimale|mini)|franco)( (?:chez|de|du|pour) .+)?$/.exec(
      texte,
    );
  if (minimum) return `minimum de commande${minimum[1] ?? " chez mes fournisseurs"}`;
  const hausseDe = new RegExp(
    `^(?:le |la |les |l )?([a-z]{3,}(?: [a-z]{4,})?) (?:a|ont) (?:(?:pris|augmente|monte|baisse) (?:de )?combien|combien (?:augmente|monte|baisse))$`,
  ).exec(texte)?.[1];
  if (
    hausseDe &&
    !/^(?:ventes?|chiffre|clients?|couverts?|ticket|equipe|salaires?|charges?|achats?|depenses?|marge|resultat|benefice|masse|loyer|energie|electricite|gaz|assurances?)(?= |$)/.test(
      hausseDe,
    )
  )
    return `evolution du prix du ${hausseDe}`;

  return null;
}

/** Les pertes, les températures, les prix d'achat et le résultat comparé. La première règle reconnue répond. */
export function lecture1(texte: string): string | null {
  return pertesEtHeures(texte) ?? prixEtResultat(texte);
}

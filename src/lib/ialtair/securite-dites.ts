/**
 * Questions de sécurité dites avec d'autres mots (IA.LTAIR, audit 360°, chantier 06, tour 159, C06-365 à C06-367) : « et la sécurité, on
 * en est où ? », « combien de risques on a ? », « qui s'est blessé en dernier ? ». Elles donnaient les ventes, le stock ou les
 * coupures d'horaires. La question est réécrite avec les mots que le registre comprend déjà. Règles pures, texte déjà normalisé.
 */
import { UNE_PERSONNE } from "./personnes-dites";
import { mots } from "./regles-dites";

/** « Mon collègue s'est », « un serveur s'est » : une personne, jamais « le rôti s'est brûlé ». */
const QUELQU_UN = `(?:(?:mon|ma|notre|un|une|le|la|l) )?(?:collegues?|salariee?|employee?|apprentie?|stagiaire|extra|${UNE_PERSONNE})(?: \\w+)? s est|(?:il|elle|on) s est`;
const POINT_SECURITE = "point securite";
/** La sécurité des aliments, des données ou du stock n'est pas celle du registre. */
const AUTRE_SECURITE = mots(
  "securite (?:du |des |de l |de la )(?:stocks?|donnees|aliments?|produits?|comptes?|caisse|paiements?|hygiene|site)|securite (?:alimentaire|sanitaire|sociale|informatique|routiere)|stocks? (?:\\w+ )?(?:de )?securite|(?:mots? de passe|compte|connexion|donnees|allergenes?|agents?|vigiles?|cameras?)",
);
/** « Point sécurité », avec ou sans l'établissement ; « point sécurité alimentaire » reste à l'hygiène. */
export const estPointSecurite = (t: string) => t.startsWith(POINT_SECURITE) && !AUTRE_SECURITE.test(t);
const ENQUETE = "point|bilan|resume|recap\\w*|etat|synthese|situation";
const POINT = mots(
  [
    `(?:${ENQUETE}) (?:\\w+ ){0,3}securite`,
    `securite (?:\\w+ ){0,3}(?:ou (?:en )?(?:est|sommes|suis)|(?:en est|en sommes|en suis) ou|${ENQUETE})`,
    "ou (?:on )?en (?:est|sommes|suis) (?:\\w+ ){0,4}securite",
    "(?:manque|reste|a faire|oublie\\w*) (?:\\w+ ){0,5}(?:pour|en|sur) (?:la )?securite",
    "en regle (?:\\w+ ){0,3}commission",
    "papiers? de securite (?:\\w+ ){0,2}(?:perimee?s?|expiree?s?|en retard)",
    "(?:racheter|remplacer|renouveler) (?:\\w+ ){0,3}(?:equipements? de protection|epi)",
  ].join("|"),
);

/** [ce qui est dit, ce qui l'écarte, question entière ou remplacement] : la première ligne qui convient. */
const DITES: readonly (readonly [dit: RegExp, sauf: RegExp | null, entiere: string | ((t: string) => string)])[] = [
  // « Je me suis coupé, je fais quoi ? » donnait la déclaration à faire, et non les premiers gestes (C06-369).
  [
    new RegExp(
      `^(?:je me suis|je viens de me|${QUELQU_UN}) (?:\\w+ )?(?:coupee?|couper|brulee?|bruler|blessee?|blesser)(?: \\w+){0,5} (?:je fais quoi|que faire|quoi faire|je dois faire quoi|qu est ce que je (?:fais|dois faire)|on fait quoi)$`,
    ),
    mots("courant|gaz|eau|electricite|plats?|viande|sauce|accident du travail|declar\\w*"),
    (t) => `quelqu un s est ${/coup/.test(t) ? "coupe" : /brul/.test(t) ? "brule" : "blesse"}`,
  ],
  [
    new RegExp(
      `^(?:je me suis|${QUELQU_UN}) (?:\\w+ )?(?:coupee?|brulee?|blessee?|fait mal)(?: \\w+){0,5} (?:je dois|il faut|faut il|dois je|on doit) (?:le |la |l )?declarer$`,
    ),
    mots("clients?|clientes?|convives?|visiteurs?|passante?s?|enfants?"),
    "declarer un accident du travail",
  ],
  [
    /^personne (?:ne |n )?(?:vient|est venue?|passe) (?:pour )?(?:reparer|depanner) (?:le |la |l |les |notre )[\w ]+$/,
    null,
    (t) => `qui appeler pour ${/ (?:reparer|depanner) (.+)$/.exec(t)![1]}`,
  ],
  [
    /^(?:le |l )?(?:courant|electricite) (?:\w+ ){0,2}(?:coupee?|saute)(?: \w+){0,3} (?:je fais quoi|que faire|quoi faire|on fait quoi)$/,
    null,
    "coupure de courant que faire",
  ],
  [POINT, AUTRE_SECURITE, POINT_SECURITE],
  [/^(?:et )?(?:la |notre |ma )?securite$/, null, POINT_SECURITE],
  [
    mots(
      "(?:restaurants?|etablissements?|restos?) (?:\\w+ ){0,4}(?:moins|plus|mieux) en regle(?! \\w)|compar\\w* (?:\\w+ ){0,3}securite",
    ),
    mots("fournisseurs?|salariee?s?|contrats?|haccp|hygiene|paie"),
    POINT_SECURITE,
  ],
  [
    /^(?:la |notre |le nettoyage de la )?hotte (?:\w+ ){0,3}(?:date|remonte) (?:de|a) quand$/,
    null,
    "le nettoyage de la hotte expire quand",
  ],
  [
    /^(?:est ce que )?(?:je peux|on peut|puis je|j ai le droit de) (?:\w+ )?(?:signaler|declarer) une panne$/,
    null,
    "comment signaler une panne",
  ],
  [
    /^(?:est ce que )?(?:quelqu un|un depanneur|un technicien) (?:vient|passe|va venir|doit venir) (?:\w+ )?(?:reparer|voir|depanner) (?:le |la |l |les |notre )[\w ]+$/,
    null,
    (t) => `passage prevu pour ${/ (?:reparer|voir|depanner) (.+)$/.exec(t)![1]}`,
  ],
  [/^(?:les |des |mes |nos )?gants? (?:de )?(?:anti )?coupures?$/, null, "qui a recu des gants anti coupure"],
  [
    /(?<= |^)(?:combien|nombre) (?:\w+ ){0,5}(?:brulures?|blessures?|coupures? en cuisine)(?= |$)/,
    mots("demain|temps|minutes|semaine|salle de coupure|horaires?|plannings?|shifts?|soigner|faire"),
    (t) =>
      `combien d accidents${/(?<= )(?:cette annee|ce mois(?: ci)?|en 20\d\d)(?= |$)/.exec(t)?.[0].replace(/^/, " ") ?? ""}`,
  ],
  [
    mots(
      "qui (?:s est|c est) (?:blessee?|brulee?|coupee?) (?:en |le |la )?dernie\\w*|derniere? blessee?|derniere blessure|qui s est fait mal",
    ),
    null,
    "derniers accidents",
  ],
  [mots("formee?s? (?:au|contre le) feu"), null, "qui a la formation incendie"],
  [
    mots("qui (?:\\w+ ){0,2}(?:recu|eu) (?:\\w+ ){0,2}chaussures"),
    mots("securite|livr\\w*|commande\\w*"),
    "qui a recu des chaussures de securite",
  ],
  [
    mots("(?:nouveau|nouvelle|nouveaux) (?:\\w+ ){0,3}(?:recu|eu|a|ont) (?:\\w+ ){0,2}(?:gants?|chaussures|tabliers?)"),
    mots("commande\\w*|livr\\w*"),
    (t) =>
      `qui a recu des ${/gants?|chaussures|tabliers?/.exec(t)![0].replace("chaussures", "chaussures de securite")}`,
  ],
  [
    mots(
      "(?:duerp|document unique) (?:\\w+ ){0,4}(?:mis a jour|modifie|publie|relu) (?:\\w+ )?quand|quand (?:\\w+ ){0,6}(?:mis a jour|publie|relu) (?:\\w+ ){0,2}(?:duerp|document unique)",
    ),
    mots("faut|doit|dois"),
    "derniere version du duerp",
  ],
  [
    /^(?:on a )?combien de risques(?: (?:on a|y a t il|j ai|avons nous|chez nous|au total|en cuisine))*$|^quels? (?:est |sont )?(?:le |les |nos |mes |notre )?(?:plus (?:gros|grands?|graves?) )?risques?(?: (?:le |les )?plus (?:gros|grands?|graves?|eleves?))?(?: (?:chez nous|ici|en cuisine|au restaurant|du restaurant))?$/,
    null,
    "quels risques eleves dans le duerp",
  ],
  [
    /^combien (?:\w+ ){0,5}(?:coute|paye|depense) (?:\w+ ){0,3}entretien(?: du materiel| des (?:appareils|equipements|machines))?(?: (?:cette annee|ce mois(?: ci)?|en 20\d\d))?$/,
    mots("contrats?|linge|tenues?|vetements?|locaux|menage|produits?|hotte"),
    (t) => `combien ont coute les reparations${/ (?:cette annee|ce mois(?: ci)?|en 20\d\d)$/.exec(t)?.[0] ?? ""}`,
  ],
  [
    mots("quels? (?:appareils?|machines?|equipements?|materiels?) (?:\\w+ ){0,3}(?:changer|remplacer)"),
    mots("comment|filtres?|joints?|pieces?"),
    "quel appareil tombe le plus souvent en panne",
  ],
  [
    mots("plan de prevention"),
    mots("entreprises?|prestataires?|travaux|c est quoi|obligatoire"),
    "actions de prevention a faire",
  ],
  [
    mots(
      "qu est ce qui est (?:casse|en panne|hs)|quoi (?:est |qui est )?(?:casse|en panne)|(?:c est|y a) quoi (?:de |en |qui est )?(?:casse|panne)",
    ),
    mots("vaisselle|verres?|assiettes?|hier|ce mois(?: ci)?|cette (?:annee|semaine)"),
    "quelles pannes en cours",
  ],
  [
    mots(
      "combien (?:de |d )?(?:personnes?|salaries|participants?) (?:\\w+ ){0,3}(?:a |au |dans )?(?:l |le )?(?:dernier )?exercice",
    ),
    mots("comptable|evacuation|incendie"),
    "combien de personnes a l exercice d evacuation",
  ],
  [
    mots(
      "(?:electricien|controleur electrique) (?:\\w+ ){0,3}(?:passe|venu) (?:\\w+ )?(?:quand|la derniere fois)|quand (?:\\w+ ){0,3}(?:passe|venu) (?:\\w+ )?electricien",
    ),
    mots("va|doit|prochaine?|demain"),
    "dernier controle electrique",
  ],
  // « Le médecin du travail doit passer quand ? » restait sans réponse (C06-452).
  [
    mots(
      "medecin du travail (?:\\w+ ){0,4}(?:quand|bientot)|(?:quand|qui) (?:\\w+ ){0,5}(?:medecin du travail|visites? chez le medecin)|prochaine?s? (?:\\w+ ){0,3}medecin du travail",
    ),
    mots("declar\\w*|refus\\w*|inapt\\w*|appel\\w*|telephone|numero|paie|paye|arret|duerp|document unique"),
    "visites medicales a prevoir",
  ],
  // « La hotte est aux normes ? » : ses dates notées, seule réponse que le registre peut donner (C06-456).
  [
    mots("hottes? (?:\\w+ ){0,3}(?:aux? normes?|conformes?|en regle)"),
    mots("faut|doit|combien|c est quoi|quelles?|comment"),
    "la hotte est a jour",
  ],
];

/** La question entière que ces mots veulent dire, ou `null` si elle se lit déjà seule. */
export function securiteDite(texte: string): string | null {
  if (texte.split(" ").length > 14) return null;
  for (const [dit, sauf, entiere] of DITES) {
    if (!dit.test(texte) || sauf?.test(texte)) continue;
    const q = typeof entiere === "string" ? entiere : entiere(texte);
    // Déjà écrite en entier, avec ou sans l'établissement ajouté derrière : la relire tournerait en rond.
    return texte.startsWith(q) ? null : q;
  }
  return null;
}

/**
 * Contrôles de sécurité nommés dans une question (IA.LTAIR) : extincteurs, gaz, hotte, exercice d'évacuation… Leur date est
 * dans le registre de sécurité, pas seulement dans les documents déposés (C06-127). Règles pures, texte déjà normalisé.
 */
const VERIFIER = "(?:control\\w*|verif\\w*|visites?|revis\\w*|entretiens?|maintenances?|(?:non )?conformes?)";
/** L'action et son objet, dans un sens ou dans l'autre, à quelques mots près. */
const pres = (action: string, objet: string) => `${action} (?:\\w+ ){0,5}${objet}|${objet} (?:\\w+ ){0,4}${action}`;

const NOMMES: readonly (readonly [cle: string, motif: string])[] = [
  ["exercice_incendie:manipulation_extincteurs", pres("manipul\\w*", "extincteurs?")],
  [
    "controle:extincteurs",
    `(?:${pres(VERIFIER, "extincteurs?")}|QUAND (?:\\w+ ){0,5}extincteurs?|extincteurs? (?:\\w+ ){0,4}(?:a jour|en retard|quand))`,
  ],
  ["controle:electricite", pres(VERIFIER, "(?:electricite|electriques?|installations? electriques?)")],
  ["controle:gaz", pres(VERIFIER, "gaz")],
  [
    "controle:hotte",
    `ramonages?|${pres("(?:degraiss\\w*|ramon\\w*|nettoyages?|entretiens?|control\\w*|verif\\w*|(?:non )?conformes?)", "(?:hottes?|conduits?)")}`,
  ],
  [
    "controle:alarme",
    `alarmes? incendie|desenfumage|${pres(`(?:test\\w*|essai\\w*|${VERIFIER})`, "alarmes?(?! (?:anti )?(?:vol|intrusions?))")}`,
  ],
  ["controle:eclairage_securite", "eclairages? (?:de )?(?:securite|secours)|baes|blocs? de secours"],
  ["controle:trousse_secours", "trousses? (?:de |a )?(?:premiers )?(?:secours|pharmacie)"],
  ["controle:defibrillateur", "defibrillateurs?"],
  [
    "controle:commission_securite",
    "QUAND (?:\\w+ ){0,5}commission de securite|QUAND (?:\\w+ ){0,3}visite de (?:la )?commission|commission de securite (?:\\w+ ){0,4}(?:quand|passee?)",
  ],
  ["exercice_incendie:evacuation", "exercices? (?:\\w+ ){0,2}(?:evacuation|incendie)"],
];
const TOUS =
  "(?:controles?|verifications?) (?:\\w+ ){0,2}(?:securite(?! (?:alimentaire|sanitaire))|obligatoires?)|registre de securite|reserves? (?:\\w+ ){0,4}(?:lever|levees?)|lever (?:\\w+ ){0,2}reserves?|controles? non conformes?|(?:en regle|a jour|echeances?|a faire|faire|faut faire) (?:\\w+ ){0,3}securite(?! (?:alimentaire|sanitaire|sociale))";

/** « Quels contrôles sont en retard ? » donnait les tâches HACCP du jour, et rassurait à tort (C06-346). */
const CONTROLES_DUS =
  "(?:controles?|verifications?) (?:\\w+ ){0,3}(?:en retard|depassee?s?|perimee?s?|a (?:refaire|renouveler|prevoir))|prochains? controles?|controles? a venir";
const PAS_LA_SECURITE =
  "haccp|hygiene|sanitaires?|temperatures?|etiquet\\w*|nettoyages?|receptions?|huiles?|urssaf|travail|fisca\\w*|impots?|caisse|qualite|medica\\w*|visites?|inspect\\w*|douanes?|cuisine|frigos?";

const QUAND = "(?:quand|prochaine?s?|dernier\\w*|remonte|date)";
const lire = (motif: string) => new RegExp(`(?<= |^)(?:${motif.replaceAll("QUAND", QUAND)})(?= |$)`);
const MOTIFS = NOMMES.map(([cle, motif]) => [cle, lire(motif)] as const);
const GENERAL = lire(TOUS);
const DUS = lire(CONTROLES_DUS),
  AUTRES_CONTROLES = lire(PAS_LA_SECURITE);
/** Un prix, une panne ou un document à retrouver : d'autres sujets répondent. */
const AUTRE_SUJET = lire(
  "combien|cout\\w*|prix|tarifs?|factur\\w*|pay\\w*|depens\\w*|devis|charges?|pannes?|(?:ou est|ou trouver|trouve moi|retrouve\\w*)",
);

const PARTICIPANTS = lire(
  "combien (?:de |d )?(?:personnes?|participants?|salaries) (?:\\w+ ){0,5}exercices? (?:\\w+ ){0,2}(?:evacuation|incendie)|combien d exercices? (?:\\w+ ){0,2}(?:evacuation|incendie) (?:\\w+ ){0,3}(?:faits?|cette annee|notes?)",
);

/** Clés « genre:contrôle » du registre, `[]` pour tous les contrôles, `null` si la question n'en parle pas. */
export function controlesDemandes(texte: string): string[] | null {
  // « Combien de personnes à l'exercice d'évacuation ? » donnait les couverts (C06-265).
  if (PARTICIPANTS.test(texte)) return ["exercice_incendie:evacuation"];
  if (AUTRE_SUJET.test(texte)) return null;
  const cles = MOTIFS.filter(([, m]) => m.test(texte)).map(([cle]) => cle);
  if (cles.includes("exercice_incendie:manipulation_extincteurs"))
    return ["exercice_incendie:manipulation_extincteurs"];
  if (cles.length) return cles;
  return GENERAL.test(texte) || (DUS.test(texte) && !AUTRES_CONTROLES.test(texte)) ? [] : null;
}

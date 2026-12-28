/**
 * Moteur de l'aide (audit 360° du 23/12/2026, chantier 17) : quels guides montrer à ce compte, lesquels parlent de la page
 * ouverte, et la recherche. Règles pures, sans base : testées dans `tests/unit/help-guides.test.ts`.
 */
import { OFF_TOPIC, phrasesOf } from "./guide-phrases";
import { isWord, senseOf } from "./sense";
import { listen, voiceOf, type Voice } from "./voice";
import { nearWord, searchKey } from "@/lib/search/pages";
import type { SearchGroup } from "@/lib/services/core/search";
import { ACHATS_GUIDES } from "./guides-achats";
import { EVERYDAY_WORDS, TRADE_WORDS } from "./trade-words";
import { COMPTE_GUIDES, SALARIE_GUIDES } from "./guides-compte";
import { GESTION_GUIDES } from "./guides-gestion";
import { HACCP_GUIDES } from "./guides-haccp";
import { RH_GUIDES } from "./guides-rh";
import { GLOSSARY } from "./glossary";
import { onlyNames } from "./prenoms";
import { chosenFor, pageMatches } from "./page-guides";
import {
  ALTAIR_BILLING,
  HURT_GUIDES,
  NO_RETURN,
  PLAIN_SUBJECT,
  atHome,
  erasesAccount,
  lostText,
  whoIsOn,
  customerHurt,
  someoneHurt,
} from "./search-rules";
import type { GlossaryTerm, HelpGuide } from "./types";

export { GLOSSARY, SALARIE_GUIDES, pageMatches };
export * from "./types";

export const HELP_GUIDES: readonly HelpGuide[] = [
  ...COMPTE_GUIDES,
  ...HACCP_GUIDES,
  ...RH_GUIDES,
  ...ACHATS_GUIDES,
  ...GESTION_GUIDES,
  ...SALARIE_GUIDES,
];

/** Guides réunis avec un autre : leur ancienne adresse mène au guide qui reste. */
export const RENAMED: Readonly<Record<string, string>> = {
  "preparer-une-campagne-du-groupe": "lancer-une-campagne-de-groupe",
};

export const guideBySlug = (slug: string): HelpGuide | null => HELP_GUIDES.find((g) => g.slug === slug) ?? null;

/** Ce que le compte peut faire : ses droits, et les pages ouvertes par son abonnement. */
export type HelpAccess = { can: (permission: HelpGuide["needs"][number]) => boolean; open: (path: string) => boolean };

/**
 * Guides utilisables par ce compte : tous les droits du geste, et une page ouverte (jamais un guide « Accès refusé »).
 * Les guides du salarié sont dans Mon espace : un responsable qui cherche « fiche de paie » veut distribuer les bulletins.
 */
export const guidesFor = (a: HelpAccess, guides: readonly HelpGuide[] = HELP_GUIDES): HelpGuide[] =>
  guides.filter(
    (g) =>
      g.needs.every(a.can) &&
      a.open(g.href) &&
      (g.area !== "salarie" || guides === SALARIE_GUIDES || !a.can("team.view")),
  );

const TEAM_WORDS = new Set([
  ...searchKey(TRADE_WORDS.salarié!).split(" "),
  ...searchKey("salarié salariés équipe personne gens collègue collègues lui leur leurs eux elle il tout tous").split(
    " ",
  ),
]);

/** Ce qu'un salarié a en propre. « mon planning », « mon chiffre d'affaires » sont ceux du restaurant : pas ici. */
const OWN_THINGS =
  /\b(bulletins? de (salaire|paie|paye)|(mon|mes) bulletins?|(fiche|feuille)s? de (paie|paye)|mon salaire|ma paie|ma paye|(mon|un) acompte|conges?|vacances?|(mes|combien d) heures?( sup)?|mon contrat|mon arret|malade|navigo|titre de transport|je pointe|mon pointage|mes disponibilites?)\b/;
/** Le même mot, mais pour l'équipe ou pour le restaurant. */
const NOT_OWN =
  /\b(donner|verser|envoyer (les?|un)|distribuer|modele|creer|ouverture|ouvrir|fermeture|google|client|clients)\b/;

/**
 * Tour 45 : un responsable est aussi salarié. « Il me faut mon bulletin de novembre » répondait « Distribuer les
 * bulletins ». Sa question parle de lui (« je », « mon ») et de personne d'autre : on propose en plus le geste de Mon espace.
 */
export function ownGuide(raw: string, own: readonly HelpGuide[]): HelpGuide | null {
  const key = searchKey(raw);
  if (!OWN_THINGS.test(key) || NOT_OWN.test(key)) return null;
  const words = key.split(" ");
  const plain = words.map((w) => w.replace(/s$/, ""));
  if (!words.some((w) => /^(je|j|me|m|mon|ma|mes|moi)$/.test(w))) return null;
  // « il me faut », « il me reste » : ce « il » n'est personne.
  const someone = words.some(
    (w, i) =>
      (TEAM_WORDS.has(w) || TEAM_WORDS.has(plain[i]!)) &&
      !(w === "il" && /^(me|m|faut|reste|y)$/.test(words[i + 1] ?? "")),
  );
  return someone ? null : (searchHelp(raw, own, 1, []).guides[0] ?? null);
}

/** Chemin seul : sans paramètres, sans ancre, sans barre finale. */
export const cleanPath = (path: string) => path.split(/[?#]/)[0]!.replace(/(.)\/+$/, "$1");

/**
 * Aide de la page ouverte : d'abord les gestes faits ici, puis ceux qui la citent. Une page de détail sans guide
 * (« /achats/avoirs/123 ») reprend ceux de la page au-dessus. Une page listée dans `page-guides.ts` a sa liste à elle.
 */
export function guidesForPage(path: string, guides: readonly HelpGuide[], limit = 5): HelpGuide[] {
  const chosen = chosenFor(cleanPath(path))
    .map((slug) => guides.find((g) => g.slug === slug))
    .filter((g) => g !== undefined);
  if (chosen.length) return chosen.slice(0, limit);
  for (let p = cleanPath(path); p && p !== "/"; p = p.slice(0, p.lastIndexOf("/"))) {
    const here = guides.filter((g) => g.href === p);
    const near = guides.filter((g) => g.href !== p && g.pages?.some((x) => pageMatches(x, p)));
    if (here.length + near.length) return [...here, ...near].slice(0, limit);
  }
  return cleanPath(path) === "/" ? guides.filter((g) => g.area === "depart").slice(0, limit) : [];
}

/**
 * Les autres gestes faits sur cette page (tour 89) : « Équipe » en a une trentaine, l'aide n'en montrait que cinq et ne
 * disait pas que les autres existent. Une fiche (« /equipe/123 ») reprend ceux de sa liste. `shown` : déjà proposés.
 */
export function moreForPage(path: string, guides: readonly HelpGuide[], shown: readonly HelpGuide[]): HelpGuide[] {
  const page = cleanPath(path);
  if (page === "/") return [];
  const record = /\/[^/]*\d[^/]*$/.test(page);
  const list = record ? page.slice(0, page.lastIndexOf("/")) : page;
  // « /equipe/* » vise les fiches : sur « /equipe/conges », ces gestes ne sont pas faits ici.
  const cites = (x: string) => x === list || ((record || !x.endsWith("/*")) && pageMatches(x, page));
  return guides.filter((g) => !shown.includes(g) && (g.href === page || g.href === list || !!g.pages?.some(cites)));
}

/** Mots de la page ouverte, dans l'ordre du lexique. */
export function termsForPage(path: string, limit = 6): GlossaryTerm[] {
  const p = cleanPath(path);
  const exact = GLOSSARY.filter((t) => t.pages?.includes(p));
  const under = GLOSSARY.filter((t) => !exact.includes(t) && t.pages?.some((x) => pageMatches(x, p)));
  return [...exact, ...under].slice(0, limit);
}

/** Mots vides d'une question tapée comme on parle : « comment je fais pour ajouter un frigo ? ». */
const EMPTY = new Set(
  searchKey(
    "a ai altair au aujourd aux avec c ca ce ces cette chez comment d dan de demain depuis combien des do doi dois du elle en est hier et etre faire fai fait faut il ils j je l la le les leur m ma me mes mettre mis mon n ne nou nous on ou par pas plus pour pourquoi quand que quel quelle quelqu qui quoi s sa se samedi dimanche lundi mardi mercredi jeudi vendredi ses si soir son sont suis sui sur t te trop tu un une utiliser veut veux vou vous y jai cest jarrive qu peux peut pouvoir pourrai pourra tout toute tous toutes temps toujours encore jamais deja vient viennent ete etait la-bas alors tres bien chose quelqu'un quelque tellement vraiment juste as avez avons ont sera ca lui eux week end weekend matin midi apre midi doit doivent finalement debarque rentrer nos vos notre votre rien besoin aimerais voudrais sais arrive arrivent janvier fevrier mars avril juin juillet aout septembre octobre novembre decembre trois quatre cinq six sept huit neuf dix vingt trente",
  ).split(" "),
);

/** Quand, et non quoi : « il part à la fin du mois » ne parle pas de la fin de mois de la paie. Dit seul, on le garde. */
// « Copier la semaine dernière » : la semaine est ce qu'on copie, pas une date.
const WHEN =
  /(?<=\S)(?<!copier|copie|reprendre|dupliquer|refaire) (?:(?:a|avant|d ici|pour|vers) (?:la )?fin (?:du|de la|de l) (?:moi|semaine|annee)|(?:la semaine|le moi|l annee) (?:derniere?|dernier|prochaine?|passee?)|ce soir|hier soir|cette (?:semaine|annee)|ce moi)(?= |$)/g;

const ASKING = ["combien", "pourquoi"];

const keyed = (o: Record<string, string>) =>
  new Map(
    Object.entries(o).flatMap(([to, from]) =>
      searchKey(from)
        .split(" ")
        .map((x) => [x, searchKey(to)] as const),
    ),
  );

/** Ce que les gens tapent → le mot des guides. Un mot trouvé tel quel dans un guide compte toujours. */
const ALIASES = new Map([
  ...keyed(EVERYDAY_WORDS),
  ...keyed({
    ...TRADE_WORDS,
    collègue: "associé associée manager directeur directrice gérant gérante responsable patron",
    pointage: "badger badgé badgeage pointé",
    panne: "bruit chauffe fuit grince éteint disjoncte bouché bouchée courant électricité dégivre givre",
    perte: "renversé jeté pourri moisi",
    nuisible: "moucheron mouche fourmi",
    groupe: "touriste autocar banquet séminaire mariage baptême anniversaire",
    refroidissement: "refroidir refroidis",
    facture: "ticket",
    départ: "virer viré licencier licencié démissionner démissionne partir parti part",
    absence: "malade absent absente grippe grippé rhume gastro fièvre covid angine",
    loyer: "crédit leasing",
    restaurant: "resto",
    son: "bip sonnerie",
    relier: "connecter brancher raccorder",
    étiquette: "étiqueter",
    contrôleur: "inspecteur inspectrice sanitaire vétérinaire",
  }),
]);

/** Même famille de mot : « livré », « livreur » et « livraison » donnent « livr » ; il doit rester quatre lettres. */
const cut = (w: string) =>
  w.replace(
    /^(.{4,}?)(?:issement|ation|ement|ment|aison|euse|eur|erai|era|ion|iez|ons|ait|ent|ant|er|ir|ee|ez|e|i|u)$/,
    "$1",
  );
/** Gardé pour les mots des guides : le calcul revenait des milliers de fois par question. */
const STEMS = new Map<string, string>();
const stem = (w: string) => STEMS.get(w) ?? cut(w);

/** Verbes passe-partout : ils départagent deux guides, mais ne suffisent pas à en choisir un. */
const VERBS = new Set(
  searchKey(
    "ajouter créer supprimer enlever retirer effacer changer modifier corriger voir trouver chercher poser noter envoyer imprimer mettre donner demander lancer ouvrir activer enregistrer gérer suivre avoir obtenir savoir marche marquer inscrire client cuisine nouveau nouvelle demande prendre prend recevoir reçois appeler acheter gérer choisir garder arrêter commencer finir sortir laisser regarder montrer afficher toucher marcher jour mois semaine année truc site logiciel application gêner gêne euro euros mille cent dix vingt trente cinquante",
  ).split(" "),
);

/** « je ne trouve plus », « affiche », « achetons » : le même verbe, conjugué. */
const VERB_STEMS = new Set([...VERBS].map(stem));
/** Des noms qui ressemblent à un verbe : « mon arrêt » (maladie) n'est pas « arrêter ». */
const NOUNS = new Set(["arret", "service"]);
const isWeak = (x: string) => VERBS.has(x) || (!NOUNS.has(x) && VERB_STEMS.has(stem(x)));

/** Mots pris en entier : début ou voisins d'un autre (« prime » n'est pas « primeur », « météo » n'est pas « métro ») : jamais complétés. */
const WHOLE = new Set(["prime", "meteo", "retard", "pause", "repas"]);

/** Pour comparer le sens, on garde plus de mots : « trop », « jamais » ou « mettre » disent quelque chose. */
const LINKS = new Set(
  searchKey(
    "je tu il elle on nous vous ils elles me te se le la les l un une des du de d a au aux et ou en y ce cet cette ces mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs que qui quoi qu j m t s n c ne pas plus est sont suis ai as avez ont avons etre avoir fait faire dans sur par pour avec sans si comment quand combien veut veux faut peut peux tout tous toute toutes quel quelle quels quelles c'est ca tres bien donc car mais altair",
  ).split(" "),
);
const sayingWords = (key: string) => key.split(" ").filter((x) => x && !LINKS.has(x));

const usefulWords = (key: string) => key.split(" ").filter((x) => x && !EMPTY.has(x));

type Indexed = {
  title: string[];
  words: string[];
  body: string[];
  phrases: string[];
  groups: string[][];
  /** Chaque façon de le dire, en familles de mots. */ ways: string[][];
  /** Les mots de `ways` et les familles des mots longs, pour écarter d'un coup un guide sans rapport. */ wayWords: Set<string>;
  stems: Set<string>;
  /** Mots des phrases de tous les jours : ils comptent moins que les mots choisis pour le guide. */
  said: string[];
};
const family = (words: readonly string[]) => [...new Set(words.map((w) => stem(ALIASES.get(w) ?? w)))];
/** Titre, mots et phrases d'un guide, sans les petits mots : de quoi comparer le sens. */
const SENSES = new WeakMap<HelpGuide, string[][]>();
const senses = (g: HelpGuide) => {
  let l = SENSES.get(g);
  if (!l)
    SENSES.set(
      g,
      (l = [g.title, ...g.words, ...phrasesOf(g.slug)]
        .map((x) => [...new Set(sayingWords(searchKey(x)))])
        .filter((x) => x.length)),
    );
  return l;
};
/** Les phrases de tous les guides, comptées une seule fois ; puis celles hors sujet. */
let voice: { v: Voice; at: Map<string, number> } | undefined;
const spoken = (question: string) => {
  voice ??= {
    v: listen([
      ...HELP_GUIDES.map((g) =>
        [
          g.title,
          ...g.words.filter((w) => w.includes(" ")),
          ...phrasesOf(g.slug),
          `${g.title} ${g.words.join(" ")}`,
        ].map(explained),
      ),
      ...OFF_TOPIC,
    ]),
    at: new Map(HELP_GUIDES.map((g, i) => [g.slug, i])),
  };
  const said = voiceOf(voice.v, explained(question));
  if (!said) return null;
  const { at } = voice;
  return { of: (g: HelpGuide) => said[at.get(g.slug)!]!, off: Math.max(...said.slice(HELP_GUIDES.length)) };
};
/** En dessous, la question n'a rien à voir avec le restaurant (réglé sur 1 050 questions vraies et 110 hors sujet). */
const OFF_LIMIT = 0.25;
/** Avec un mot dont aucun guide ne parle (« éléphant »), on demande plus. */
const OFF_LIMIT_UNKNOWN = 0.4;
/** Entre les deux, on doute : des guides sont proposés à part, sous « Rien de sûr » (tour 48), au lieu de rien. */
const OFF_MAYBE = 0.13;
const OFF_MAYBE_UNKNOWN = 0.32;
const OFF_SENSES = OFF_TOPIC.map((l) => l.map((x) => sayingWords(searchKey(x))));
/** « IDCC », « vacances scolaires » : un mot du lexique ou d'un guide, tapé tel quel, n'est jamais hors sujet. */
let exactly: Set<string> | undefined;
const knownExactly = (q: string) => {
  exactly ??= new Set([
    ...HELP_GUIDES.flatMap((g) => [g.title, ...g.words]).map(searchKey),
    ...GLOSSARY.flatMap((t) => [t.term, ...searchKey(t.term).split(" "), ...t.words]).map(searchKey),
  ]);
  return exactly.has(q);
};
/** « invetnaire » : ni un mot du dictionnaire, ni un mot des guides. On prend le mot de guide le plus proche. */
let guideWords: Set<string> | undefined;
const spelled = (w: string) => {
  guideWords ??= new Set(HELP_GUIDES.flatMap((g) => searchKey([g.title, ...g.words].join(" ")).split(" ")));
  if (w.length < 5 || guideWords.has(w) || isWord(w)) return w;
  for (const y of guideWords) if (y.length > 4 && y[0] === w[0] && nearWord(w, y)) return y;
  return w;
};
/** « le boulanger a changé d'adresse mail » parle d'un fournisseur : on ajoute le mot des guides à côté du sien. */
const explained = (text: string) => {
  const more = searchKey(text)
    .split(" ")
    .map((w) => ALIASES.get(w))
    .filter(Boolean);
  return more.length ? `${text} ${[...new Set(more)].join(" ")}` : text;
};
const guideIndex = (g: HelpGuide) => indexed(g.title, g.words, g.steps.join(" "), phrasesOf(g.slug));
const indexed = (title: string, words: readonly string[], body = "", said: readonly string[] = []): Indexed => {
  const ways = [title, ...words, ...said].map((x) => family(usefulWords(searchKey(x)))).filter((w) => w.length);
  const titleWords = searchKey(title).split(" ");
  const ownWords = words.map(searchKey).join(" ").split(" ");
  return {
    ways,
    wayWords: new Set(ways.flat()),
    title: titleWords,
    said: said.map(searchKey).join(" ").split(" "),
    words: ownWords,
    stems: new Set([...titleWords, ...ownWords].filter((w) => w.length >= 5).map(cut)),
    body: searchKey(body).split(" "),
    phrases: [...words, ...said].map(searchKey).filter((x) => x.includes(" ")),
    groups: words.map((x) => usefulWords(searchKey(x))).filter((g) => g.length > 1),
  };
};

/** Préparés une seule fois : sans cela, chaque lettre tapée relisait les mots de tous les guides (tour 15). */
const INDEX = new WeakMap<object, Indexed>();
const once = <T extends object>(x: T, make: (x: T) => Indexed): Indexed => {
  let d = INDEX.get(x);
  if (!d) {
    INDEX.set(x, (d = make(x)));
    for (const w of [...d.title, ...d.words]) STEMS.set(w, cut(w));
  }
  return d;
};

/**
 * Trois lettres suffisent au mot en train d'être tapé ; ailleurs, « bar » n'est pas le début de « barquette ».
 * Un mot de la question dans un guide : 10 dans le titre, puis mots-clés, début de mot, faute de frappe, étapes.
 */
function wordScore(x: string, d: Indexed, typing = true, known = false): number {
  const whole = WHOLE.has(x);
  const start = (list: readonly string[]) =>
    x.length >= (typing ? 3 : 4) && !whole && list.some((y) => y.startsWith(x));
  // Même première lettre : « acompte » n'est pas une faute de frappe pour « compte » (C08-085).
  const near = (list: readonly string[]) => !whole && !known && list.some((y) => y[0] === x[0] && nearWord(x, y));
  if (d.title.includes(x)) return 10;
  if (d.words.includes(x)) return 9;
  if (start(d.title)) return 8;
  if (start(d.words)) return 7;
  if (near(d.title)) return 6;
  if (near(d.words)) return 5;
  if (!whole && x.length >= 5 && d.stems.has(stem(x))) return 5;
  if (d.said.includes(x)) return 6;
  return d.body.includes(x) ? 2 : 0;
}

export type HelpHits = {
  guides: HelpGuide[];
  terms: GlossaryTerm[];
  /** Ce qu'ALTAIR ne fait pas, dit franchement. */ missing: string | null;
  /** Mots de la question dont aucun guide ne parle (« hôtel ») : dits à la personne quand les réponses n'en tiennent pas compte. */ unknown: string[];
  /** La question n'a rien à voir avec un restaurant (« prix du bitcoin ») : ni guide, ni page, ni mot à proposer. */ offTopic?: true;
  /** Combien de guides, en tête, répondent vraiment : les suivants sont proposés à part (« Peut-être aussi »). */ sure?: number;
  /** Question dont on doute : guides à proposer à part, jamais comme une réponse. */ maybe?: HelpGuide[];
};

const NOTHING: HelpHits = { guides: [], terms: [], missing: null, unknown: [] };

/** Demandes fréquentes qu'ALTAIR ne couvre pas : on le dit, au lieu de laisser chercher (contre-audit CA17-04). */
type Answer = {
  words: readonly string[];
  /** Mots qui montrent qu'on parle d'autre chose. */ unless?: readonly string[];
  /** Une tournure plutôt que des mots : reçoit la question nettoyée. */ when?: (asked: string) => boolean;
  /** Le geste le plus proche qu'ALTAIR sait faire, montré sous la réponse. */ guide?: string;
  text: string;
};

const FOODS = new Set(searchKey(`${TRADE_WORDS.marchandise} ${TRADE_WORDS.plat}`).split(" "));
/** « la recette du jour » est l'argent encaissé, « la recette de ma sauce » est celle du restaurant. */
const MONEY_OR_MINE =
  / (jour|journee|midi|soir|matin|semaine|mois|annee|service|hier|veille|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi|caisse|restaurant|carte|plat|mon|ma|mes|notre|nos) /;

/** « recette de la blanquette », « comment faire une mayonnaise » : la question est pour un livre de cuisine. */
function asksRecipe(asked: string): boolean {
  if (MONEY_OR_MINE.test(asked)) return false;
  if (/^ (donne moi |je cherche |quelle est |c est quoi )?(la |une )?recette (de|du|d|pour) /.test(asked)) return true;
  const how = / comment (?:faire|cuisiner|preparer|cuire|reussir) (?:un |une |de |du |la |le |l |d )*(\S+)( .*)?$/.exec(
    asked,
  );
  return !!how && FOODS.has(how[1]!);
}
const FRENCH_ONLY =
  "ALTAIR est écrit en français. Votre navigateur peut traduire la page : sur Chrome, ouvrez le menu puis « Traduire ». Relisez bien les chiffres et les noms.";

/** « Le 1er mai est payé double ? », pas « on est ouvert le 1er mai ». */
const mayDayPay =
  / (?:1er|premier) mai .*(?:paye|double|majore) | (?:paye|double|majore|ai travaille) .*(?:1er|premier) mai /;
const NOT_IN_ALTAIR: readonly Answer[] = [
  {
    words: [],
    when: asksRecipe,
    text: "ALTAIR ne donne pas de recettes de cuisine. Il garde les vôtres dans vos fiches techniques, et calcule le coût de chaque plat.",
    guide: "creer-une-fiche-technique",
  },
  {
    words: ["cfe", "cotisation foncière", "taxe foncière", "taxe d'apprentissage", "taxe sur les salaires"],
    text: "ALTAIR ne calcule pas cet impôt : votre comptable ou impots.gouv.fr donne le montant. Demandez à IA.LTAIR qui le paie et quand. Une fois la date connue, notez la dépense dans votre trésorerie.",
    guide: "noter-une-depense-a-venir",
  },
  {
    words: [
      "message à l'équipe",
      "message à toute l'équipe",
      "message pour l'équipe",
      "mot pour l'équipe",
      "mot à l'équipe",
      "écrire à l'équipe",
      "écrire à toute l'équipe",
    ],
    text: "ALTAIR n'a pas de messagerie d'équipe. Votre équipe est prévenue toute seule quand vous publiez le planning ou envoyez un papier à signer. Pour le reste, dites-le de vive voix ou affichez-le.",
  },
  {
    words: [
      "oublié son sac",
      "oublié son manteau",
      "oublié ses clés",
      "oublié son téléphone",
      "oublié son parapluie",
      "objet trouvé",
      "objets trouvés",
    ],
    text: "ALTAIR n'a pas de liste d'objets trouvés. Gardez l'objet en lieu sûr, notez la date et la table, et cherchez le numéro du client dans ses réservations.",
    guide: "changer-ou-annuler-une-reservation",
  },
  {
    words: ["pourboire"],
    unless: ["prime"],
    text: "ALTAIR ne suit pas les pourboires. Pour les partager, demandez à IA.LTAIR : « partager 450 € de pourboires entre 6 ». Voyez avec votre comptable comment les déclarer.",
  },
  {
    words: [
      "logo sur le bon",
      "logo sur les bon",
      "logo sur mes bon",
      "logo sur mon bon",
      "logo sur mes commandes",
      "logo sur la commande",
    ],
    text: "Le bon de commande n'affiche pas votre logo. Il porte déjà le nom et l'adresse de votre restaurant.",
  },
  {
    words: [],
    when: customerHurt,
    text: "ALTAIR ne déclare pas l'accident d'un client. En cas d'urgence, appelez le 15 ou le 112. Notez ensuite la date, l'heure, les témoins et ses coordonnées, puis prévenez l'assurance du restaurant sous 5 jours.",
  },
  {
    words: [
      "payer mes salarié",
      "payer les salaire",
      "payer mes employé",
      "payer mon équipe",
      "virer les salaire",
      "verser les salaire",
      "virement des salaire",
    ],
    unless: ["pas payé", "combien", "pouvoir", "de quoi"],
    text: "ALTAIR ne verse pas les salaires. Il prépare les heures et les primes pour votre comptable ; le virement se fait depuis votre banque.",
    guide: "envoyer-la-paie-a-la-comptable",
  },
  {
    words: [
      "pointer en avance",
      "pointer trop tôt",
      "pointe en avance",
      "pointent en avance",
      "arrondir les heure",
      "arrondir le pointage",
      "arrondi des heure",
    ],
    text: "ALTAIR garde l'heure exacte du pointage : il ne bloque pas une arrivée en avance et n'arrondit pas. Vous décidez des heures à payer au moment de les valider.",
    guide: "corriger-un-pointage",
  },
  {
    words: ["restes à emporter", "emporter ses restes", "restes d'un client", "doggy bag", "emporter les restes"],
    text: "Un client peut demander à emporter ses restes : donnez-lui une boîte réutilisable ou recyclable. C'est obligatoire depuis 2021, sauf pour une formule à volonté.",
  },
  {
    words: ["dollars", "en dollars", "livres sterling", "monnaie étrangère", "devise étrangère"],
    text: "Vous pouvez refuser une monnaie étrangère : proposez la carte. ALTAIR compte seulement en euros.",
  },
  {
    words: ["perdu la clé", "perdu les clés", "clés du restaurant", "clé de la réserve", "double des clés"],
    text: "ALTAIR ne suit pas les clés. Clé perdue ? Prévenez votre responsable, changez la serrure s'il y a un risque, et vérifiez ce que demande votre assurance.",
  },
  {
    words: [
      "consigne de bouteille",
      "consigne au fournisseur",
      "consignes au fournisseur",
      "fût consigné",
      "fûts consignés",
      "fûts de bière consignés",
      "bière consignés",
      "bouteilles consignées",
      "rendre les fûts",
      "rendre des consignes",
    ],
    text: "ALTAIR ne suit pas les consignes. Notez les fûts et les bouteilles rendus sur le bon de livraison, et vérifiez que le fournisseur les déduit de sa facture.",
  },
  {
    words: [
      "parti sans payer",
      "partis sans payer",
      "partie sans payer",
      "pas payé son addition",
      "client qui ne paye pas l'addition",
    ],
    text: "Ne le poursuivez pas. Gardez l'addition et ce qui aide à le retrouver, puis portez plainte à la police ou à la gendarmerie. Dans votre caisse, suivez la règle de votre comptable.",
  },
  {
    words: [
      "tablette s'éteint",
      "écran s'éteint",
      "tablette se met en veille",
      "tablette est lente",
      "tablette rame",
      "tablette n'a plus de batterie",
    ],
    text: "Cela se règle sur la tablette, pas dans ALTAIR. Elle s'éteint ? Dans ses réglages, partie Écran, allongez la mise en veille et laissez-la branchée. Elle est lente ? Éteignez-la, puis rallumez-la.",
  },
  {
    words: ["faux billet", "fausse monnaie"],
    text: "Ne remettez pas un faux billet en caisse : c'est interdit. Notez l'heure, mettez-le dans une enveloppe et remettez-le à la police, à la gendarmerie ou à votre banque. Il n'est pas remboursé.",
  },
  {
    words: ["sms", "texto"],
    text: "ALTAIR n'envoie pas de SMS. Pour vos clients, utilisez l'e-mail, ou préparez une « Version SMS » dans une newsletter pour votre outil d'envoi. Pour l'équipe, il y a les notifications.",
  },
  {
    // « publier en chinois » parle de Xiaohongshu : seule la langue d'ALTAIR est visée ici.
    words: ["altair en chinois", "site en chinois", "appli en chinois", "application en chinois"],
    text: FRENCH_ONLY,
  },
  {
    words: [
      "langue",
      "anglais",
      "espagnol",
      "arabe",
      "bengali",
      "traduire",
      "traduction",
      "parle pas français",
      "lit pas le français",
    ],
    // « répondre à un avis en anglais » : la question porte sur l'avis, pas sur ALTAIR.
    unless: ["avis", "commentaire", "xiaohongshu", "chinois"],
    text: FRENCH_ONLY,
  },
  {
    words: [
      "i want",
      "i need",
      "i can t",
      "how to",
      "how do",
      "where is",
      "my schedule",
      "my shift",
      "my payslip",
      "my password",
      "day off",
    ],
    text: "ALTAIR is written in French. Your browser can translate the page: in Chrome, open the menu, then tap Translate. Your manager can also help you.",
  },
  {
    when: (asked) => / urssaf (?:.* )?combien |combien .*(?:dois|doi|payer|verser) .*urssaf /.test(asked),
    words: ["combien d'urssaf"],
    unless: ["contrôle", "règle", "banque"],
    text: "ALTAIR ne calcule pas ce que vous devez à l'URSSAF. Le montant exact est sur votre compte urssaf.fr ou chez votre comptable.",
  },
  {
    words: ["volé dans la caisse", "vole dans la caisse", "volé de l'argent", "vol dans la caisse", "volé la caisse"],
    text: "N'accusez personne sans preuve et ne fouillez personne. Notez la date, la somme et les témoins, et gardez les images. Vous pouvez porter plainte à la police ou à la gendarmerie. Avant toute sanction, demandez conseil à un avocat.",
  },
  {
    words: ["je suis épuisé", "je suis épuisée", "burn out", "je craque"],
    text: "Ne restez pas seul avec ça : parlez-en à votre médecin et à un proche. Des idées noires ? Appelez le 3114, gratuit, jour et nuit.",
  },
  {
    // Même consigne qu'IA.LTAIR (`ialtair/securite-regles.ts`, Service-Public F2354).
    words: ["harceler", "harcèle", "harcelé", "harcelée", "harcèlement"],
    unless: ["téléphone", "démarchage", "fournisseur", "affiche", "affichage"],
    text: "Écoutez la personne, notez les faits et les dates, et ne la laissez plus seule avec celle qu'elle met en cause. Vous devez faire une enquête. Ne sanctionnez jamais la personne qui a parlé. Le médecin du travail et l'inspection du travail peuvent aider. En danger, appelez le 17.",
  },
  {
    words: ["porter plainte", "déposer plainte", "déposer une plainte"],
    unless: ["avis", "assurance"],
    text: "Une plainte se dépose à la police ou à la gendarmerie. Apportez les dates, les noms des témoins, les images et les factures. En danger maintenant ? Appelez le 17.",
  },
  {
    words: [
      "compter la caisse",
      "compter ma caisse",
      "fond de caisse",
      "comptage de caisse",
      "clôture de caisse",
      "clôturer la caisse",
      "fermer la caisse",
      "dans la caisse",
      "déposer les espèce",
      "dépôt d'espèces",
      "tiroir caisse",
    ],
    unless: ["ventes", "relier", "chiffre"],
    text: "ALTAIR ne compte pas la caisse : le comptage et la clôture se font dans votre logiciel de caisse. ALTAIR en reprend les ventes, automatiquement ou par fichier.",
    guide: "importer-les-ventes",
  },
  {
    words: [
      "terminal de carte",
      "terminal de paiement",
      "terminal cb",
      "lecteur de carte",
      "machine à carte",
      "le tpe",
      "caisse enregistreuse est",
    ],
    text: "ALTAIR ne pilote ni le terminal de carte ni la caisse. En panne ? Appelez le numéro collé dessus ou votre banque. Vous pouvez noter la panne ici pour garder la date et le coût.",
    guide: "signaler-une-panne",
  },
  {
    words: [
      "dégât des eaux",
      "dégâts des eaux",
      "cambriolage",
      "cambriolé",
      "cambriolée",
      "inondation",
      "inondé",
      "incendie dans",
      "vitrine cassée",
    ],
    unless: ["accident", "registre"],
    text: "Danger immédiat ? Appelez le 18, ou le 17 pour un vol. Prenez des photos, puis prévenez l'assurance : 2 jours ouvrés pour un vol, 5 pour un dégât ou un incendie. Le contrat est dans vos papiers.",
    guide: "ranger-les-papiers-du-restaurant",
  },
  {
    words: ["sondage", "questionnaire client", "questionnaire de satisfaction", "enquête de satisfaction"],
    text: "ALTAIR n'envoie pas de sondage. Pour savoir ce que pensent vos clients, demandez-leur un avis avec le QR code (Marketing, Lien et QR code d'avis) : vous lisez et répondez au même endroit.",
  },
  {
    words: ["biodéchet", "bio déchet", "tri des déchet", "trier les déchet", "poubelle"],
    unless: ["nettoyage", "nettoyer", "checklist", "liste de contrôle"],
    text: "Le tri des biodéchets est obligatoire depuis 2024. ALTAIR n'organise pas la collecte : gardez le contrat du collecteur dans vos papiers, un contrôleur peut le demander.",
    guide: "ranger-les-papiers-du-restaurant",
  },
  {
    words: ["caméra", "caméra de surveillance", "vidéosurveillance", "vidéoprotection"],
    unless: ["photo", "scanner", "qr"],
    text: "ALTAIR ne gère pas les caméras. Clients et salariés doivent être prévenus, et filmer la salle demande une autorisation de la préfecture : gardez-la dans vos papiers.",
    guide: "ranger-les-papiers-du-restaurant",
  },
  {
    words: ["tiktok", "tik tok", "snapchat", "youtube"],
    text: "ALTAIR ne publie pas sur ce réseau. Il prépare et publie sur Instagram, Facebook et Google ; la même photo peut ensuite servir ailleurs.",
    guide: "publier-sur-instagram",
  },
  {
    words: ["chèque vacances", "chèques vacances", "ancv"],
    text: "ALTAIR n'encaisse pas les chèques-vacances. Pour les accepter, demandez une convention à l'ANCV, puis réglez votre caisse.",
  },
  {
    words: [
      "imprimer ma carte",
      "faire une affiche",
      "créer une affiche",
      "imprimer un menu",
      "faire un flyer",
      "dessiner ma carte",
      "mettre en page",
    ],
    unless: ["obligatoire", "allergène", "fidélité"],
    text: "ALTAIR ne dessine ni carte ni affiche. Vos plats, leurs prix et leurs allergènes sont dans les fiches techniques ; un PDF déjà fait se corrige dans AltairPDF.",
    guide: "modifier-un-pdf",
  },
  {
    words: ["revenir en arrière", "annuler ce que je viens", "annuler ma dernière action", "bouton annuler", "ctrl z"],
    text: "Il n'y a pas de bouton pour défaire la dernière action. Rouvrez la page : beaucoup de lignes s'y corrigent, s'annulent ou se remettent. Rien à l'écran ? Le journal dit ce qui a changé.",
    guide: "savoir-qui-a-fait-un-changement",
  },
  {
    words: ["majorer les jour férié", "majoration", "majorée", "férié payé", "nuit payée"],
    unless: ["ouvert", "ouvrir", "fermer", "fermé", "heures sup", "heures supplémentaires"],
    when: (asked) => mayDayPay.test(asked),
    text: "Le 1er mai travaillé est payé double : c'est la loi. ALTAIR compte les autres jours fériés et les heures de nuit pour votre comptable, qui applique les majorations.",
    guide: "envoyer-la-paie-a-la-comptable",
  },
  {
    words: ["ticket-restaurant", "titre-restaurant", "ticket-resto", "edenred", "pluxee", "swile"],
    text: "ALTAIR n'encaisse pas les titres-restaurant et ne les donne pas aux salariés. Pour les accepter, demandez l'affiliation chez Edenred, Pluxee ou Swile : leurs liens sont dans Référencement.",
  },
  {
    words: [
      "texte trop petit",
      "c'est trop petit",
      "lettres trop petites",
      "je n'arrive pas à lire",
      "écrit trop petit",
      "agrandir le texte",
      "agrandir les lettres",
      "taille du texte",
      "écrire plus gros",
      "écriture plus grosse",
      "je vois mal",
    ],
    text: "Sur téléphone, agrandissez le texte dans les réglages du téléphone : ALTAIR suit. Sur ordinateur, appuyez sur Ctrl et + (Cmd et + sur Mac).",
  },
  {
    words: ["bon cadeau", "carte cadeau", "chèque cadeau"],
    text: "ALTAIR ne vend pas de bons cadeaux. Notez-les dans votre caisse.",
  },
  {
    words: ["note de frais"],
    unless: ["client", "cliente"],
    text: "ALTAIR n'a pas de notes de frais. Envoyez les tickets à votre comptable ou dans Pennylane.",
  },
  {
    words: ["entretien annuel", "entretien professionnel", "entretien individuel"],
    text: "Les entretiens annuels ne se font pas dans ALTAIR. Rangez le compte rendu dans les documents du salarié.",
  },
  {
    words: ["prix d'altair", "coûte altair", "prix altair", "prix du logiciel"],
    guide: "voir-le-prix-daltair",
    text: "L'abonnement, la période gratuite et vos factures ALTAIR se voient sur le site, depuis un navigateur, dans Réglages › Abonnement. Seul le propriétaire du compte ouvre cette page. Une question ? Écrivez à l'équipe depuis la page « Écrire à ALTAIR ».",
  },
  {
    words: ["mode sombre", "mode nuit", "écran noir et blanc"],
    text: "ALTAIR s'affiche toujours sur fond clair, sans mode sombre.",
  },
];
/** Questions d'un salarié qui se règlent avec son responsable : l'aide de Mon espace le dit tout de suite. */
export const SALARIE_ANSWERS: readonly Answer[] = [
  {
    // Tour 142 : souffrir au travail ne donnait rien. Visite à la demande du salarié : Code du travail, R4624-34.
    words: [
      "je suis épuisé",
      "je suis épuisée",
      "burn out",
      "mal au dos",
      "je craque",
      "je n'en peux plus du travail",
      "trop de stress",
      "je dors plus",
    ],
    unless: ["glissé", "tombé", "tombée", "accident", "blessé", "blessée", "chute"],
    text: "Ne restez pas seul avec ça : parlez-en à votre médecin. Vous pouvez aussi demander une visite à la médecine du travail, à tout moment. Son numéro est dans « Affichage du restaurant », dans Documents.",
    guide: "lire-laffichage-du-restaurant",
  },
  {
    // Service-Public F1688 et `team/planning.ts` (R3163-2).
    words: [],
    when: (asked) =>
      / (?:mineur|mineure|1[4-7] an) /.test(asked) && / (?:nuit|minuit|soir|tard|heure|finir|fini|22|23) /.test(asked),
    unless: ["pause"],
    text: "À 16 ou 17 ans, pas de travail entre 22 h et 6 h. Dans un restaurant, l'inspection du travail peut autoriser jusqu'à 23 h 30, jamais plus tard. Avant 16 ans, la limite est 20 h. Un horaire dépasse ? Dites-le à votre responsable.",
  },
  {
    words: ["7 jours sur 7", "travailler 7 jours", "travaille 7 jours", "sept jours sur sept", "travailler sept jours"],
    text: "La loi interdit de faire travailler quelqu'un plus de 6 jours par semaine. Montrez votre planning à votre responsable. Rien ne change ? L'inspection du travail peut vous aider.",
    guide: "lire-laffichage-du-restaurant",
  },
  {
    words: ["acompte a été annulé", "acompte annulé", "versement annulé", "versement a été annulé"],
    text: "Votre responsable a annulé ce versement : l'argent n'arrivera pas. Demandez-lui pourquoi, puis refaites une demande si besoin.",
    guide: "demander-un-acompte",
  },
  {
    words: ["congé a disparu", "congés ont disparu", "congé a été enlevé", "congé a été retiré", "enlevé mon congé"],
    text: "Votre responsable a pu le retirer ou le déplacer. Regardez l'état de votre demande dans Absences et vos notifications, puis parlez-lui avant de partir.",
  },
  {
    words: [
      "payé en retard",
      "payée en retard",
      "pas encore payé",
      "pas encore payée",
      "pas été payé",
      "pas été payée",
      "salaire en retard",
      "salaire est en retard",
      "paie en retard",
      "paie est en retard",
      "pas reçu mon salaire",
      "pas reçu ma paie",
      "pas eu mon salaire",
      "pas eu ma paie",
      "pas touché mon salaire",
      "salaire pas arrivé",
      "salaire n'est pas arrivé",
      "salaire n'est pas tombé",
      "paie n'est pas arrivée",
      "paie n'est pas tombée",
      "attends mon salaire",
      "attends toujours mon salaire",
      "attends toujours ma paie",
      "m'a pas payé",
      "salaire pas reçu",
      "pas reçu mon virement",
      "virement pas arrivé",
    ],
    unless: ["heure", "heures", "congé", "congés", "repos", "acompte"],
    text: "ALTAIR ne verse pas les salaires. Demandez à votre responsable la date du virement. Vous pouvez aussi demander un acompte. Toujours rien ? L'inspection du travail peut vous renseigner.",
    guide: "demander-un-acompte",
  },
  {
    words: ["en grève", "faire grève", "la grève"],
    unless: ["métro", "train", "bus", "transport", "rer", "sncf", "ratp"],
    text: "Une grève ne se déclare pas dans ALTAIR. Prévenez votre responsable de vive voix ou par écrit.",
  },
  {
    // Tour 98 : la durée vient de `sessionTtlMs` (services/core/auth.ts) : quelques heures dans un navigateur, 30 à 90 jours dans l'application.
    words: [
      "me reconnecter",
      "rester connecté",
      "me déconnecte tout",
      "retaper mon mot de passe",
      "déconnecté tout le temps",
    ],
    unless: ["comment me déconnecter"],
    text: "Dans un navigateur, ALTAIR vous demande de vous reconnecter au bout de quelques heures. Dans l'application Planning, vous restez connecté plusieurs semaines. Installez-la depuis l'App Store ou Google Play.",
  },
  {
    words: [
      "échanger",
      "échange",
      "remplacer",
      "me remplace",
      "changer de shift",
      "changer mon shift",
      "changer mes horaires",
      "changer de service",
      "changer mon service",
      "changer de jour avec",
      "changer nos jours",
    ],
    text: "Les échanges entre collègues ne se font pas dans ALTAIR. Demandez à votre responsable, qui peut changer le planning.",
  },
  {
    words: [
      "démissionner",
      "démissionne",
      "démission",
      "quitter le restaurant",
      "partir du restaurant",
      "partir de ce restaurant",
      "quitter mon travail",
      "arrêter de travailler ici",
      "préavis",
    ],
    // « J'arrête le mois prochain » : la date est déjà retirée de la question.
    when: (asked) => / j arrete (?:tout )?$/.test(asked),
    text: "Une démission ne se fait pas dans ALTAIR. Parlez-en à votre responsable, puis donnez-lui une lettre. Demandez-lui aussi la durée du préavis : elle dépend de votre ancienneté.",
  },
  {
    // Tour 95 : la demande est partie, le salarié attend. On lui proposait d'en envoyer une autre.
    words: [
      "pas répondu à ma demande",
      "ma demande est toujours en attente",
      "ma demande est en attente",
      "réponse à ma demande",
      "ma demande a été vue",
      "demande sans réponse",
      "répond pas à ma demande",
      "congé est toujours en attente",
      "acompte est toujours en attente",
    ],
    text: "Une demande reste « En attente » tant que votre responsable n'a pas répondu. Vous recevez une notification dès sa réponse. C'est urgent ? Parlez-lui directement.",
  },
  {
    // Tour 139 : durées lues dans `team/absence-rules.ts` et `team/leave-caps.ts` (Service-Public).
    words: ["je me marie", "mon mariage", "je me pacse", "mon pacs"],
    unless: ["nom"],
    text: "La loi donne 4 jours payés pour votre mariage ou votre Pacs. Ils ne sont pas retirés de vos congés. Faites la demande dans Absences.",
    guide: "demander-une-absence",
  },
  {
    words: ["enfant malade", "enfant est malade", "fils est malade", "fille est malade", "bébé est malade"],
    text: "Prévenez votre responsable tout de suite. La loi donne 3 jours par an, en général non payés, avec un certificat du médecin : 5 jours si l'enfant a moins d'un an.",
    guide: "demander-une-absence",
  },
  {
    words: ["je suis enceinte", "suis enceinte", "ma grossesse"],
    text: "Parlez-en à votre responsable quand vous êtes prête, et envoyez-lui le certificat du médecin. Vous pouvez aller aux examens obligatoires sans perdre de salaire, et la loi vous protège contre le licenciement.",
    guide: "envoyer-un-papier-a-mon-responsable",
  },
  {
    words: ["mutuelle", "visite médicale", "médecine du travail"],
    text: "Demandez à votre responsable. Vos papiers arrivent ensuite dans vos documents.",
  },
  {
    words: ["accident", "blessé", "me suis coupé", "me suis brûlé", "ai glissé", "ai trébuché", "ai dérapé"],
    // « J'ai une entorse » : il s'agit de l'arrêt, pas d'un accident en cuisine.
    when: (asked) => someoneHurt(asked) !== null && !asked.includes(" ai une "),
    unless: ["à prévenir", "contact"],
    text: "Prévenez votre responsable tout de suite, même pour une petite blessure. En cas d'urgence, appelez le 15 ou le 112.",
  },
  {
    words: ["payé quand", "quand je suis payé", "date de paie"],
    text: "ALTAIR ne verse pas les salaires. Demandez la date du virement à votre responsable.",
  },
  {
    words: [
      "harcèlement",
      "harcelé",
      "harcelée",
      "agression",
      "agressé",
      "agressée",
      "me parle mal",
      "me crie dessus",
      "m'insulte",
      "insulté",
      "insultée",
      "me menace",
    ],
    text: "Ne gardez pas cela pour vous : parlez-en à une personne de confiance, à la médecine du travail ou à l'inspection du travail. En danger, appelez le 17.",
  },
  {
    words: ["formation", "entretien", "tenue", "uniforme", "prime"],
    unless: ["ma paie", "ma paye", "mon salaire", "bulletin", "fiche de paie"],
    text: "Cela ne se demande pas dans ALTAIR. Parlez-en à votre responsable.",
  },
  {
    words: [
      "installer sur mon téléphone",
      "mettre sur mon téléphone",
      "application android",
      "app android",
      "app iphone",
      "application iphone",
      "installer l'application",
      "l'appli sur mon téléphone",
      "télécharger l'appli",
      "installer l'appli",
      "installer altair",
    ],
    text: "Cherchez « ALTAIR Planning » dans l'App Store ou sur Google Play, puis connectez-vous avec votre compte.",
  },
  {
    words: ["en panne", "ne marche plus", "est cassé", "est cassée", "ne chauffe plus", "ne refroidit plus"],
    unless: ["appli", "application", "téléphone", "altair", "métro", "train", "bus", "voiture", "scooter", "vélo"],
    text: "Prévenez votre responsable tout de suite, et n'utilisez plus l'appareil. Vous avez l'application HACCP ou une tablette en cuisine ? Touchez « Panne », puis dites ce que vous voyez.",
  },
  {
    words: ["règles d'hygiène", "règle d'hygiène", "hygiène en cuisine"],
    text: "Demandez à votre responsable les règles d'hygiène de la cuisine : il peut vous les faire lire et signer. En attendant : mains lavées souvent, tenue propre, plaie couverte, et prévenez si vous êtes malade.",
  },
  {
    words: ["temps de pause", "droit à une pause", "ma pause", "pause"],
    text: "La loi donne au moins 20 minutes de pause dès 6 heures de travail, et 30 minutes après 4 h 30 si vous êtes mineur. L'heure se décide avec votre responsable.",
  },
  {
    words: [
      "contacter altair",
      "joindre altair",
      "appeler altair",
      "téléphone altair",
      "écrire à altair",
      "support altair",
    ],
    text: "Pour vos horaires, vos heures ou votre paie, parlez à votre responsable : ALTAIR ne peut pas les changer. L'appli ne marche pas ? Ouvrez altair.paris/assistance pour nous écrire ou nous appeler.",
  },
  {
    words: [
      "férié payé",
      "férié je suis payé",
      "fériés payés",
      "nuit payée",
      "nuit sont payées",
      "nuit majorée",
      "férié travaillé",
      "travaillé un jour férié",
      "travaillé le 25 décembre",
      "travaillé à noël",
      "travaillé le 1er janvier",
      "travaillé le 14 juillet",
    ],
    when: (asked) => mayDayPay.test(asked),
    text: "Le 1er mai travaillé est payé double : c'est la loi. Pour les autres, la convention des restaurants donne en général un jour de repos ou de paie en plus, après un an d'ancienneté. Demandez à votre responsable, aussi pour la nuit.",
    guide: "voir-mes-heures",
  },
  {
    words: [
      "payé en espèces",
      "payée en espèces",
      "payé en liquide",
      "payée en liquide",
      "salaire en liquide",
      "salaire en espèces",
    ],
    text: "ALTAIR ne verse pas les salaires. Jusqu'à 1 500 € par mois, vous pouvez demander à être payé en espèces ; au-dessus, c'est un virement ou un chèque. Parlez-en à votre responsable.",
  },
  {
    words: [
      "solde de tout compte",
      "papiers de départ",
      "papiers de fin de contrat",
      "je quitte le resto",
      "fin de mon contrat je reçois quoi",
    ],
    text: "Votre employeur vous remet le solde de tout compte à la fin du contrat, avec le certificat de travail et l'attestation France Travail. Il ne se demande pas dans ALTAIR : parlez-en à votre responsable.",
  },
  {
    words: ["plus d'heures", "faire plus d'heure", "travailler plus"],
    unless: ["plus d'heures que", "plus que prévu"],
    text: "Vos heures sont fixées par votre contrat. Pour en faire plus, demandez à votre responsable : c'est lui qui fait le planning.",
  },
  {
    words: ["borne ne me reconnaît pas", "pas sur la borne", "pas dans la borne", "ne me trouve pas sur la borne"],
    text: "La borne montre les personnes en poste dans le restaurant. Votre nom manque ? Dites-le à votre responsable, avec votre heure d'arrivée : il peut la noter.",
  },
  {
    words: [
      "qui voit mes",
      "qui peut voir mes",
      "voient mes",
      "voit mon salaire",
      "voient mon salaire",
      "voir mon salaire",
    ],
    unless: ["horaire", "horaires", "heures"],
    text: "Votre responsable, la direction et les personnes qu'elle a choisies voient votre fiche. Vos collègues voient votre nom, votre poste et vos horaires, jamais votre salaire ni vos papiers.",
  },
  {
    words: ["prend ma photo", "prend une photo", "me prend en photo", "photo de la borne", "photo quand je pointe"],
    text: "La borne peut prendre une photo quand vous pointez, si votre restaurant l'a choisi : elle montre que c'est bien vous. Elle est effacée au bout de 31 jours.",
  },
  ...NOT_IN_ALTAIR,
];
/**
 * Aide d'un salarié selon son accès : un compte « Mon planning » seul n'ouvre pas le planning de l'équipe. Le guide y menait
 * quand même, et le bouton ramenait sans un mot à ses propres horaires (tour 48 de l'appli PLANNING).
 */
export const salarieHelp = (teamOpen: boolean): { guides: readonly HelpGuide[]; answers: readonly Answer[] } =>
  teamOpen
    ? { guides: SALARIE_GUIDES, answers: SALARIE_ANSWERS }
    : {
        guides: SALARIE_GUIDES.filter((g) => !g.href.startsWith("/mon-planning/equipe")),
        answers: [
          ...SALARIE_ANSWERS,
          {
            words: [
              "qui travaille",
              "travaille avec moi",
              "mon collègue",
              "mes collègues",
              "mon équipe",
              "planning des autres",
            ],
            text: "Votre accès montre seulement vos horaires. Pour savoir qui travaille avec vous, demandez à votre responsable.",
          },
        ],
      };
/** La réponse aux questions en anglais est en anglais : le lecteur d'écran doit changer de voix. */
export const answerLang = (text: string) => (text.startsWith("ALTAIR is ") ? "en" : undefined);
/** Demande qu'ALTAIR ne couvre pas (« pourboire ») : la recherche générale le dit aussi, au lieu de « Aucun résultat ». */
export const missingAnswer = (q: string): string | null => missingFor(` ${searchKey(q)} `, NOT_IN_ALTAIR)?.text ?? null;
/** Clé d'un mot des réponses, calculée une fois : elle était refaite pour toutes les réponses à chaque question. */
const ANSWER_KEYS = new Map<string, string>();
const answerKey = (w: string) => {
  const k = ANSWER_KEYS.get(w) ?? searchKey(w);
  ANSWER_KEYS.set(w, k);
  return k;
};
const missingFor = (asked: string, answers: readonly Answer[]) =>
  answers.find((m) => {
    const said = (w: string) => asked.includes(` ${answerKey(w)} `);
    return (m.words.some(said) || !!m.when?.(asked)) && !m.unless?.some(said);
  });

/**
 * Tour 51 : guides mis en tête par une règle, ou `null`. Une blessure donne la déclaration (48 heures) et le registre ; un geste
 * sans retour passe derrière les autres quand la question ne nomme pas ce qu'il efface.
 */
function byRules(asked: string, guides: readonly HelpGuide[]): HelpGuide[] | null {
  const first = (slugs: readonly string[]) => {
    const top = slugs.map((x) => guides.find((g) => g.slug === x)).filter((g) => g !== undefined);
    return top.length ? top : null;
  };
  const hurt = someoneHurt(asked);
  if (hurt) return first(hurt === "petit" ? [...HURT_GUIDES].reverse() : HURT_GUIDES);
  if (erasesAccount(asked)) return first(["fermer-son-compte"]);
  if (lostText(asked)) return first(["retrouver-un-texte-non-enregistre"]);
  if (whoIsOn(asked)) return first(["voir-qui-travaille", "voir-qui-travaille-avec-moi"]);
  return null;
}

/** « C'est quoi l'EBE ? », « que veut dire franco » : la personne demande un sens. */
const DEFINES =
  / (?:c est quoi|c quoi|qu est ce|veut dire|veulent dire|signifi\w*|definition|expliqu\w*|comprend\w*|difference entre|sens de) /;
/**
 * Le mot est-il écrit dans la question ? Son nom, un sigle ou une expression, pas un mot de tous les jours : « le chèque du
 * fournisseur est parti » expliquait les heures complémentaires, et une brûlure la masse salariale (CA17-01, tour 55).
 */
const names = (asked: string, t: GlossaryTerm): boolean =>
  [...t.term.split(/[(),/:]| et | ou /), ...t.words.filter((w) => w.trim().includes(" ") || /^[A-Z]{2,}/.test(w))]
    .map((w) => answerKey(w.trim()))
    .some((w) => w.length > 1 && asked.includes(` ${w} `));

/** Part des points du premier guide sous laquelle un autre n'est plus une réponse, seulement un voisin. */
const SURE = 0.5;

/** Recherche dans l'aide : accents, pluriels, fautes de frappe, mots de tous les jours et phrases entières acceptés. */
export function searchHelp(
  raw: string,
  guides: readonly HelpGuide[],
  limit = 8,
  answers: readonly Answer[] = NOT_IN_ALTAIR,
): HelpHits {
  // « cmbien je dois » : ces petits mots disent la question, on les relit même mal tapés.
  const all = searchKey(raw)
    .replace(WHEN, " ")
    .split(" ")
    .filter(Boolean)
    .map((x) => ASKING.find((w) => x !== w && x.length > 5 && nearWord(x, w)) ?? x);
  const useful = [...new Set(all.filter((x) => !EMPTY.has(x)))].slice(0, 20);
  // « ? » ou « de » : rien à chercher. « j'ai besoin de quelqu'un samedi » n'a que des petits mots, mais se comprend.
  if (useful.join("").length < 2 && all.length < 2) return NOTHING;
  const solid = useful.filter((x) => !isWeak(x));
  const main = solid.length ? solid : useful;
  const verbs = solid.length ? useful.filter((x) => isWeak(x)) : [];
  const asked = ` ${all.join(" ")} `;
  const missing = missingFor(asked, answers);
  // La réponse est « non » : pas de guide voisin à côté.
  if (missing)
    return { guides: guides.filter((g) => g.slug === missing.guide), terms: [], missing: missing.text, unknown: [] };
  if (atHome(asked)) return { ...NOTHING, offTopic: true };
  const rank = <T extends object>(
    items: readonly T[],
    of: (x: T) => Indexed,
  ): { x: T; points: number; share: number }[] => {
    const docs = items.map((x) => once(x, of));
    const scores = main.map((x) => {
      const alias = ALIASES.get(x);
      const known = docs.some((d) => d.title.includes(x) || d.words.includes(x));
      const s = docs.map((d) =>
        Math.max(wordScore(x, d, x === all.at(-1), known), alias ? wordScore(alias, d) - 2 : 0),
      );
      // « salarié » est partout, « retard » presque nulle part : le mot rare dit de quoi on parle. Un mot inconnu de
      // tous les guides pèse peu : « combien il me reste en banque » parle de la banque.
      const hit = s.filter((v) => v >= 5).length;
      return { s, weight: hit ? 1 / Math.sqrt(Math.max(hit, 2)) : 0.25 };
    });
    // La question ressemble-t-elle à une phrase connue d'un guide ? Un mot présent partout compte peu.
    const heard = family(useful);
    const rare = new Map(heard.map((w) => [w, 1 / Math.sqrt(1 + docs.filter((d) => d.wayWords.has(w)).length)]));
    const said = heard.reduce((n, w) => n + rare.get(w)!, 0);
    const near = (way: readonly string[]) => {
      let both = 0;
      let sum = 0;
      for (const w of way) {
        const r = rare.get(w);
        if (r !== undefined) both += r;
        sum += r ?? 0.2;
      }
      return both && (2 * both) / (said + sum);
    };
    const total = scores.reduce((n, w) => n + w.weight, 0);
    const hits = items
      .map((x, i) => {
        let points = 0;
        let found = 0;
        for (const { s, weight } of scores) {
          points += s[i]! * weight;
          if (s[i]! >= 5) found += weight;
        }
        const like = heard.some((w) => docs[i]!.wayWords.has(w)) ? Math.max(0, ...docs[i]!.ways.map(near)) : 0;
        points += like * 4;
        const share = like >= 0.5 ? 1 : found / total;
        for (const v of verbs) points += wordScore(v, docs[i]!) * 0.15;
        // Expression entière (« fin de CDD », « prix de revient ») : c'est ce guide.
        const said = docs[i]!.phrases.some((p) => asked.includes(` ${p} `));
        if (said) points += 6;
        // Même expression, dite autrement : « j'ai jeté trois kilos de tomates » dit « jeté tomates ».
        else if (docs[i]!.groups.some((g) => g.every((w) => useful.includes(w)))) points += 4;
        return { x, i, points, share: said ? 1 : share };
      })
      // Une question longue peut contenir un mot inconnu : une bonne part du sens doit être là.
      .filter((r) => r.share >= 0.35)
      .sort((p, q) => q.points - p.points || p.i - q.i);
    // Des réponses bien moins bonnes que la première embrouillent plus qu'elles n'aident.
    return hits.filter((r) => r.points >= hits[0]!.points * 0.5);
  };
  const terms = useful.length
    ? rank(GLOSSARY, (t) => indexed(t.term, t.words))
        .filter((r) => names(asked, r.x) || (DEFINES.test(asked) ? r.share >= 0.5 : all.length < 3 && r.share >= 0.99))
        .slice(0, 4)
        .map((r) => r.x)
    : [];
  // Trois avis sont réunis : les mots, le sens, et la façon de parler.
  const byWords = useful.length ? rank(guides, guideIndex) : [];
  const read = all.map(spelled).join(" ");
  const question = sayingWords(read);
  const sense = senseOf(question, guides.map(senses));
  const heard = spoken(read);
  // Un guide nettement devant par ses mots, ou qui contient toute la question, garde l'avantage.
  const lead = byWords[0] ? 1 - (byWords[1]?.points ?? 0) / byWords[0].points : 0;
  const place = new Map(
    byWords.map((r, i) => [r.x, 0.5 * Math.max(0, 1 - 0.12 * i) + (i ? 0 : lead) + (r.share >= 0.99 ? 0.15 : 0)]),
  );
  const voices = guides.map((g) => heard?.of(g) ?? 0);
  const loudest = Math.max(...voices);
  // « prix du bitcoin » ressemble plus à une question sans rapport qu'à un guide : mieux vaut ne rien proposer.
  const off =
    (sense ? Math.max(...sense) - Math.max(...(senseOf(question, OFF_SENSES) ?? [0])) : 0) +
    (heard ? 0.04 * Math.max(-10, Math.min(8, loudest - heard.off)) : 0) +
    0.1 * (place.get(byWords[0]?.x as HelpGuide) ?? 0);
  const exact = knownExactly(all.join(" ")) || knownExactly(useful.join(" "));
  if (!exact && (!heard || off < OFF_MAYBE)) return { ...NOTHING, offTopic: true };
  const ranked = guides
    .map((g, i) => ({
      g,
      points: (sense?.[i] ?? 0) + (place.get(g) ?? 0) + 0.1 * (voices[i]! - loudest),
      keep: place.has(g) || (sense?.[i] ?? 0) >= 0.45 || (!!heard && loudest - voices[i]! < 1),
    }))
    .filter((r) => r.keep)
    .sort((p, q) => q.points - p.points)
    // Des réponses bien moins bonnes que la première embrouillent plus qu'elles n'aident.
    .filter((r, i, l) => i < 3 || r.points >= l[0]!.points * 0.55);
  // Deux voisins restent proposés, mais à part : « souris en réserve » ne doit pas dire « Faire l'inventaire » sur le même ton.
  const far = new Set(ranked.filter((r) => r.points < ranked[0]!.points * SURE).map((r) => r.g));
  const found = ranked.map((r) => r.g);
  const sure = (list: readonly HelpGuide[]) => {
    const n = list.findIndex((g) => far.has(g));
    return n < 1 ? list.length : n;
  };
  const ruled = byRules(asked, guides);
  if (ruled) {
    for (const g of ruled) far.delete(g);
    const list = [...ruled, ...found.filter((g) => !ruled.includes(g))].slice(0, limit);
    return { guides: list, sure: sure(list), terms, missing: null, unknown: [] };
  }
  // « réserver un hôtel » : les guides trouvés répondent à « réserver » seulement. La page le dit, au lieu de faire croire.
  const covers = (d: Indexed) =>
    d.phrases.some((p) => asked.includes(` ${p} `)) || d.groups.some((g) => g.every((w) => useful.includes(w)));
  const typed = raw.split(/[^\p{L}\p{N}]+/u);
  const lost =
    found[0] && !covers(once(found[0], guideIndex))
      ? solid.filter(
          (x) =>
            x.length > 3 &&
            !ALIASES.has(x) &&
            !guides.some((g) => wordScore(x, once(g, guideIndex)) > 0) &&
            !GLOSSARY.some(
              (t) =>
                wordScore(
                  x,
                  once(t, () => indexed(t.term, t.words)),
                ) > 0,
            ),
        )
      : [];
  const unknown = lost.map((x) => typed.find((w) => searchKey(w) === x) ?? x).slice(0, 2);
  if (!exact && off < (lost.length ? OFF_LIMIT_UNKNOWN : OFF_LIMIT))
    return off < (lost.length ? OFF_MAYBE_UNKNOWN : OFF_MAYBE)
      ? { ...NOTHING, offTopic: true }
      : { ...NOTHING, offTopic: true, unknown, maybe: found.slice(0, 3) };
  const list = saferFirst(asked, found).slice(0, limit);
  return {
    guides: list,
    sure: sure(list),
    terms,
    missing: null,
    unknown,
  };
}

/**
 * Recherche dans les mots expliqués (tour 49) : le mot écrit à moitié, sans accent, mal tapé ou dit autrement
 * (« zéro » mène à « Donnée manquante »). Le nom du mot passe avant ses autres façons de le dire, puis le texte.
 */
export function searchTerms(raw: string): GlossaryTerm[] {
  const all = searchKey(raw).split(" ").filter(Boolean);
  const useful = all.filter((x) => !EMPTY.has(x));
  const asked = useful.length ? useful : all;
  if (!asked.length) return [];
  const score = (x: string, t: GlossaryTerm) => {
    const inside = (text: string, points: number) =>
      searchKey(text)
        .split(" ")
        .some((w) => w === x || (x.length > 1 && w.startsWith(x)))
        ? points
        : 0;
    const close = searchKey(`${t.term} ${t.words.join(" ")}`)
      .split(" ")
      .some((w) => x.length > 4 && nearWord(x, w));
    return inside(t.term, 4) || inside(t.words.join(" "), 3) || (close ? 2 : 0) || inside(t.text, 1);
  };
  return GLOSSARY.map((t, i) => ({ t, i, points: asked.map((x) => score(x, t)) }))
    .filter((r) => r.points.every((p) => p > 0))
    .map((r) => ({ ...r, sum: r.points.reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.sum - a.sum || a.i - b.i)
    .map((r) => r.t);
}

/** « Effacer définitivement » : tant que l'on ne dit pas quoi, un guide sans retour ne vient pas en premier. */
const FIRST_ONLY_IF: Readonly<Record<string, RegExp | undefined>> = { ...NO_RETURN, ...ALTAIR_BILLING };
function saferFirst(asked: string, found: readonly HelpGuide[]): readonly HelpGuide[] {
  const vague = (g: HelpGuide) => FIRST_ONLY_IF[g.slug]?.test(asked) === false;
  const plain = found.find((g) => PLAIN_SUBJECT[g.slug]?.test(asked));
  if (plain) return [plain, ...found.filter((g) => g !== plain)];
  if (!found[0] || !vague(found[0])) return found;
  return [...found.filter((g) => !vague(g)), ...found.filter(vague)];
}

/** Résultat dit en une phrase, sous la recherche : le lecteur d'écran l'annonce, la page se lit d'un coup d'œil. */
const guidesFound = (all: number, sure: number): string => {
  const first = sure > 1 ? `${sure} guides trouvés, le plus proche en premier.` : "1 guide trouvé.";
  const rest = all - sure;
  return rest ? `${first} ${rest > 1 ? `${rest} autres sont proposés` : "1 autre est proposé"} plus bas.` : first;
};

export const foundText = (hits: HelpHits): string =>
  hits.missing
    ? "Une réponse trouvée."
    : hits.guides.length
      ? guidesFound(hits.guides.length, hits.sure ?? hits.guides.length)
      : hits.terms.length
        ? "Aucun guide, mais ce mot est expliqué."
        : hits.maybe?.length
          ? "Rien de sûr. Un guide proche peut vous aider."
          : "Aucun guide trouvé.";

/** Groupe « Aide » de la recherche générale (Ctrl K et /recherche) : quelques guides, après les pages et les fiches. */
export function helpGroup(q: string, guides: readonly HelpGuide[], limit = 3): SearchGroup | null {
  if (onlyNames(searchKey(q))) return null;
  const hits = searchHelp(q, guides, limit);
  const items = hits.guides.slice(0, hits.sure).map((g) => ({
    id: `aide:${g.slug}`,
    title: g.title,
    detail: "Étape par étape",
    href: `/aide/${g.slug}`,
  }));
  return items.length ? { key: "aide", label: "Comment faire", items } : null;
}

/** Libellés de l'écran cités dans une étape : « Enregistrer » → Enregistrer. */
export const quotedLabels = (text: string): string[] => [...text.matchAll(/«([^»]+)»/g)].map((m) => m[1]!.trim());

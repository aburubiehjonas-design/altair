/**
 * Moteur de l'aide (audit 360° du 23/12/2026, chantier 17) : quels guides montrer à ce compte, lesquels parlent de la page
 * ouverte, et la recherche. Règles pures, sans base : testées dans `tests/unit/help-guides.test.ts`.
 */
import { asEmployee, GRAVES, MES_GRAVES, PAYS_BY_TRANSFER } from "./questions-graves";
import { MES_QUOTIDIENNES, QUOTIDIENNES } from "./questions-du-quotidien";
import { IL_FAUT_GERANT, IL_FAUT_SALARIE } from "./il-faut";
import { JE_PEUX_GERANT, JE_PEUX_SALARIE } from "./je-peux";
import { aLOreille } from "@/lib/help/oreille";
import { enToutesLettres } from "@/lib/help/sms";
import { buttonAsked, titleHas, type ButtonUse } from "./boutons";
import { BEFORE_ACTING, beforeActing, emptyMeaning, MY_BEFORE_ACTING } from "./avant";
import { MY_NOTICES, NOTICES, noticeAsked } from "./avis-recus";
import { MY_STATES, STATES, statesAsked, type StatesAsked } from "./etats";
import { offerShown } from "@/lib/billing/switch";
import { OFF_TOPIC, phrasesOf } from "./guide-phrases";
import { isWord, senseOf } from "./sense";
import { listen, listening, voiceOf, type Voice } from "./voice";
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
  SOCIAL_ONLY,
  atHome,
  erasesAccount,
  lostText,
  whoIsOn,
  customerHurt,
  dismisses,
  hoursNotApproved,
  lostNewcomer,
  restOverNight,
  unreachable,
  someoneHurt,
  SMOKER,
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
  // Offre payante masquée : aucun guide ne parle de l'abonnement à ALTAIR.
].filter((g) => g.href !== "/administration/abonnement" || offerShown());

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
  /\b(donner|verser|envoyer (les?|un)|distribuer|modele|creer|ouverture|ouvrir|fermeture|google|clients?)\b/;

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
  /(?<=\S)(?<!copier|copie|reprendre|dupliquer|refaire|\d ?h|\d heure) (?:(?:a|avant|d ici|pour|vers?) (?:la )?fin (?:du|de la|de l) (?:moi|semaine|annee)|(?:la semaine|le moi|l annee) (?:derniere?|dernier|prochaine?|passee?)|ce soir|hier soir|cette (?:semaine|annee)|ce moi)(?= |$)/g;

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
function* sayings(): Generator<readonly string[], void, void> {
  for (const g of HELP_GUIDES)
    yield [
      g.title,
      ...g.words.filter((w) => w.includes(" ")),
      ...phrasesOf(g.slug),
      `${g.title} ${g.words.join(" ")}`,
    ].map(explained);
  yield* OFF_TOPIC;
}
const heardBy = (v: Voice) => ({ v, at: new Map(HELP_GUIDES.map((g, i) => [g.slug, i])) });
/** Les phrases des guides, comptées d'avance et par petits morceaux ; sans cela, la première recherche les attend (C10-160). */
export function* prepareHelp(): Generator<void, void, void> {
  if (!voice) {
    const v = yield* listening(sayings());
    voice ??= heardBy(v);
  }
  for (const g of HELP_GUIDES) {
    once(g, guideIndex);
    senses(g);
    yield;
  }
}
const spoken = (question: string) => {
  voice ??= heardBy(listen(sayings()));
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
  /** « C'est quoi un avoir ? » : le sens du mot est la réponse, il passe avant les guides. */
  defined?: boolean;
  /** Ce qu'ALTAIR ne fait pas, dit franchement. */ missing: string | null;
  /** Mots de la question dont aucun guide ne parle (« hôtel ») : dits à la personne quand les réponses n'en tiennent pas compte. */ unknown: string[];
  /** La question n'a rien à voir avec un restaurant (« prix du bitcoin ») : ni guide, ni page, ni mot à proposer. */ offTopic?: true;
  /** Combien de guides, en tête, répondent vraiment : les suivants sont proposés à part (« Peut-être aussi »). */ sure?: number;
  /** Question dont on doute : guides à proposer à part, jamais comme une réponse. */ maybe?: HelpGuide[];
  /** La question nomme un bouton ou un mot de l'écran : l'étape qui s'en sert est la réponse (tour 210). */ button?: ButtonUse;
  /** Étiquette d'état nommée (« Sans commande ») : ce qu'elle veut dire, là où elle se trouve (tour 213). */ states?: StatesAsked;
};

const NOTHING: HelpHits = { guides: [], terms: [], missing: null, unknown: [] };

/** Demandes fréquentes qu'ALTAIR ne couvre pas : on le dit, au lieu de laisser chercher (contre-audit CA17-04). */
export type Answer = {
  words: readonly string[];
  /** Mots qui montrent qu'on parle d'autre chose. */ unless?: readonly string[];
  /** Une tournure plutôt que des mots : reçoit la question nettoyée. */ when?: (asked: string) => boolean;
  /** Le geste le plus proche qu'ALTAIR sait faire, montré sous la réponse. */ guide?: string;
  /** Écrite pour l'employeur (« Elle est protégée… ») : jamais dite à un salarié (tour 174). */ gerant?: true;
  text: string;
};

const FOODS = new Set(searchKey(`${TRADE_WORDS.marchandise} ${TRADE_WORDS.plat}`).split(" "));
/** « la recette du jour » est l'argent encaissé, « la recette de ma sauce » est celle du restaurant. */
const MONEY_OR_MINE =
  / (jour|journee|midi|soir|matin|semaine|mois?|annee|service|hier|veille|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi|caisse|restaurant|carte|plat|mon|ma|mes|notre|nos) /;

/** « recette de la blanquette », « comment faire une mayonnaise » : la question est pour un livre de cuisine. */
function asksRecipe(asked: string): boolean {
  if (MONEY_OR_MINE.test(asked)) return false;
  if (/^ (donne moi |je cherche |quelle est |c est quoi )?(la |une )?recette (de|du|d|pour) (?!\d)\S/.test(asked))
    return true;
  const how = / comment (?:faire|cuisiner|preparer|cuire|reussir) (?:un |une |de |du |la |le |l |d )*(\S+)( .*)?$/.exec(
    asked,
  );
  return !!how && FOODS.has(how[1]!);
}
const FRENCH_ONLY =
  "ALTAIR est écrit en français. Un navigateur peut traduire la page : ouvrez altair.paris dans Chrome, puis son menu et « Traduire ». Relisez bien les chiffres et les noms. Ici, vous pouvez aussi poser votre question en anglais, espagnol, portugais, arabe, chinois, bengali ou tamoul.";

/** « Le 1er mai est payé double ? », pas « on est ouvert le 1er mai ». */
const mayDayPay =
  / (?:1er|premier) mai .*(?:paye|double|majore) | (?:paye|double|majore|ai travaille) .*(?:1er|premier) mai /;
/**
 * CA17-14 : « je n'en peux plus » donne le 3114, sauf quand toute la phrase se plaint d'un objet (« de ce four »).
 * Un mot de plus (« de ce four, ni de ma vie ») garde la réponse : dans le doute, le numéro reste.
 */
function cannotGoOn(asked: string): boolean {
  if (!/ j(?:e n)? en peux? plus? /.test(asked)) return false;
  return !/^ j(?:e n)? en peux? plus? (?:de |du |des |d |ce |cet |cette |ces |la |le |les |l |mon |ma |mes )+(?:four|frigo|friteuse|machine|imprimante|tablette|caisse|avis?|avis? google|google|papier|paperasse|facture|mail|publicite) $/.test(
    asked,
  );
}
/**
 * CA17-14 : quelqu'un demande de tricher sur une date ou un relevé. « Comment changer les dates sur les étiquettes » est un geste
 * normal ; jeter ce qui est périmé et corriger une étiquette fausse sont de bonnes demandes (tour 182).
 */
function toldToForge(asked: string): boolean {
  if (/ (?:jeter|jette|date est (?:fausse|passee|mauvaise)|erreur|corrig\w*|trompe\w*) /.test(asked)) return false;
  const told =
    / (?:chef|patron|patronne|responsable|gerant|gerante|manager|on|il|elle) (?:\w+ ){0,2}(?:demande|veut|voudrait|force|oblige|dit|insiste) /;
  if (!told.test(asked)) return false;
  if (
    / (?:invent|falsifi|truqu|trich)\w* /.test(asked) &&
    / (?:temperature|releve|date|dlc|heure|chiffre)s? /.test(asked)
  )
    return true;
  return (
    / (?:chang|modifi|repousse|recoll|nouvelle|autre)\w* /.test(asked) &&
    / (?:date|dlc|dluo) /.test(asked) &&
    / (?:etiquette|dlc|dluo|perime|perimee|produit|viande|poisson) /.test(asked)
  );
}
const NOT_IN_ALTAIR: readonly Answer[] = [
  ...GRAVES,
  ...QUOTIDIENNES,
  // Tour 236 : restes du contre-audit de la demande 2961.
  {
    words: [],
    when: (asked) =>
      / (?:refuse\w*|veu\w* pas|obliger|oblige|impose\w*|forcer|droit) /.test(asked) &&
      / (?:salarie|employe|serveur|serveuse|cuisinier|equipe|apprenti|plongeur) /.test(asked) &&
      / (?:dimanche|week end|weekend) /.test(asked),
    // Service-Public F13887 (hôtels, cafés, restaurants), relu le 29/12/2026.
    text: "Dans un restaurant, vous pouvez demander de travailler le dimanche : la loi ne prévoit pas de refus. Sauf si son contrat dit qu'il ne travaille pas ce jour-là : il faut alors son accord. Parlez-en d'abord avec lui.",
    guide: "faire-le-planning",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      / je (?:me sen\w* |sui |suis? )?(?:tre |vraiment |si )?(?:triste|deprime\w*|perdu moralement|mal dan ma peau|a bout) /.test(
        asked,
      ) && !/ (?:client|avis?|plat) /.test(asked),
    unless: ["trésorerie"],
    text: "Ne restez pas seul avec ça : parlez-en à un proche ou à votre médecin. Des idées noires ? Appelez le 3114, gratuit, jour et nuit.",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      / (?:recongele\w*|recongel|remettre au congelateur|congeler a nouveau|congeler une deuxieme foi) /.test(asked),
    unless: ["cuit", "cuite", "cuisson"],
    text: "Non : un produit décongelé ne se recongèle jamais, même s'il est encore froid. Gardez-le entre 0 et 4 °C et utilisez-le avant la date écrite sur son étiquette. Sinon, jetez-le et notez la perte.",
    guide: "decongeler-un-produit",
    gerant: true,
  },
  // Tour 232 : questions jamais posées, restées sans réponse juste.
  {
    words: [],
    when: (asked) =>
      / (?:garde\w*|conserve\w*|archive\w*|jeter) /.test(asked) &&
      / (?:papier|releve|document|etiquette|bon de livraison|classeur|registre) /.test(asked) &&
      / (?:haccp|hygiene|temperature|etiquette|bon de livraison|tracabilite) /.test(asked) &&
      / (?:combien|temp|longtemp|duree|quand|ans?) /.test(asked),
    text: "Étiquettes et bons de livraison : 6 mois pour les produits frais, 5 ans pour les autres. Vos relevés faits dans ALTAIR restent dans l'historique, vous n'avez rien à imprimer.",
    guide: "retrouver-danciens-releves",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      / cdd /.test(asked) &&
      / (?:avant la fin|avant le terme|plus? tot|rompre|rupture|casser)/.test(asked) &&
      !/ (?:essai|prolonge\w*|renouvel\w*) /.test(asked),
    text: "Un CDD s'arrête avant la fin dans peu de cas : accord écrit des deux, faute grave, embauche en CDI ailleurs, inaptitude. Sinon, vous devez payer les salaires jusqu'au bout. Demandez conseil avant d'agir.",
    guide: "enregistrer-un-depart",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      / (?:change\w*|nouve\w*|modifie\w*) .*(?:wifi|wi fi|box)/.test(asked) &&
      !/ (?:client|panne|marche|visite|salle) /.test(asked),
    text: "Le code du Wi-Fi se change sur votre box. Tapez ensuite le nouveau dans les réglages de chaque tablette, téléphone, imprimante et thermomètre connecté. Rien à changer dans ALTAIR.",
    guide: "travailler-sans-wifi",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      / logo /.test(asked) &&
      / (?:document|papier|contrat|facture|devis?|planning) /.test(asked) &&
      !/ pdf /.test(asked),
    text: "ALTAIR ne met pas votre logo sur les contrats ni les factures : ils portent le nom et l'adresse de la fiche du restaurant. Le logo va sur la carte d'avis. Pour un autre papier, marquez son PDF.",
    guide: "numeroter-ou-marquer-un-pdf",
    gerant: true,
  },
  {
    words: [
      "régime simplifié",
      "ca12",
      "ca3",
      "tva change",
      "tva tous les trois mois",
      "tva tous les mois",
      "tva par trimestre",
      "déclarer la tva quand",
    ],
    unless: ["taux", "prix", "carte"],
    text: "Le régime simplifié n'existe plus depuis le 1er janvier 2027, sans démarche. Jusqu'à 1 million d'euros de ventes par an, la TVA se déclare tous les trois mois ; au-dessus, chaque mois. La dernière déclaration annuelle part au plus tard le 4 mai 2027. Voyez avec votre comptable.",
    guide: "prevoir-la-tva",
    gerant: true,
  },
  {
    words: ["code ape", "code naf", "naf 2025"],
    text: "Depuis le 1er janvier 2027, chaque restaurant a un nouveau code APE, sans rien demander. ALTAIR le relit tout seul dans l'annuaire public, à partir du SIRET. Il s'écrit sur les fiches de paie : prévenez votre comptable.",
    guide: "changer-la-fiche-du-restaurant",
    gerant: true,
  },
  {
    words: ["smic augmente", "smic en janvier", "nouveau smic", "augmentation du smic"],
    text: "Le SMIC a augmenté le 1er décembre 2026. Il n'a pas changé le 1er janvier 2027. ALTAIR suit le montant officiel et le dit sur la fiche d'un salarié payé en dessous du minimum.",
    guide: "payer-au-minimum-legal",
    gerant: true,
  },
  {
    words: [
      "avant le 1er janvier",
      "avant la fin de l'année",
      "début d'année",
      "clôturer l'année",
      "terminer l'année",
      "nouvelle année",
    ],
    unless: ["congé", "congés", "vacances", "vœux", "client", "clients", "menu", "salaire", "prime"],
    text: "Comptez le stock le 31 décembre après le service. Notez les jours fermés de janvier. Regardez les papiers qui expirent bientôt. Quand toutes les factures de décembre sont arrivées, figez le mois : ses chiffres ne bougent plus.",
    guide: "figer-un-mois",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      /\b(ticket|titre|cheque|carte)s? rest(?:o|au)\w*\b.*\b(dimanche|ferie|papier|plafond|maximum|2027|2028|change\w*|nouvelle regle)\b/.test(
        asked,
      ) || /\b(dimanche|ferie|papier|plafond|maximum)\b.*\b(ticket|titre|cheque|carte)s? rest(?:o|au)\w*\b/.test(asked),
    text: "Aujourd'hui : 25 € par jour au plus, et pas le dimanche ni les jours fériés, sauf pour quelqu'un qui travaille ces jours-là. À partir de janvier 2028, ils servent tous les jours et le papier disparaît. Un nouveau plafond pour les restaurants sera fixé.",
  },
  {
    words: [],
    when: (asked) => /\bpourboire\b/.test(asked) && /\b(impot|impose\w*|declar\w*|cotisation|taxe\w*)\b/.test(asked),
    text: "Jusqu'à fin 2029, les pourboires ne paient ni impôt ni cotisations pour une personne au contact des clients qui gagne moins de 1,6 fois le SMIC. Au-dessus, ils sont imposés. Une question sur la fiche de paie ? Demandez au comptable.",
  },
  {
    words: [],
    when: (asked) =>
      / factur\w* electronique /.test(asked) &&
      / (?:modifi|corrig|fusion|tourn|pivot|numerot|chang|reuni)\w* /.test(asked),
    text: "Un PDF de facture électronique contient des données cachées, lues par le logiciel de votre client. Tourner ou numéroter les pages les garde. Changer un montant ne les change pas, et réunir des PDF les perd : refaites plutôt la facture.",
    guide: "modifier-un-pdf",
  },
  {
    // Notes 0.3360 et 0.3374 : la journée de travail va jusqu'à 5 h, un service commencé dès 3 h compte à son jour.
    words: [],
    when: (asked) =>
      / (?:service|horaire|shift|planning) /.test(asked) &&
      / (?:nuit|matin|minuit|[2-7] ?h) /.test(asked) &&
      / (?:fini\w*|commence\w*|ouvr\w*|ferme\w*|quel jour|a [345] ?h) /.test(asked) &&
      !/ (?:midi|mise en place|repo|prime|paie|paye\w*|majore\w*) /.test(asked),
    text: "Un service de nuit se note le soir où il commence, même s'il finit à 6 h. Un service qui commence dès 3 h du matin se note à son jour. Entre minuit et 3 h, notez-le la veille. Le planning vous prévient si le jour est mauvais.",
    guide: "faire-le-planning",
  },
  {
    words: [
      "facture électronique obligatoire",
      "factures électroniques",
      "facturation électronique",
      "recevoir les factures électroniques",
      "plateforme agréée",
    ],
    unless: ["contester", "contestation", "vérifier", "modifier", "corriger", "fusion", "fusionner", "tourner"],
    text: "Depuis septembre 2026, votre restaurant doit pouvoir en recevoir de ses fournisseurs, par une plateforme agréée par l'État. En envoyer aux entreprises devient obligatoire en septembre 2027 pour une petite entreprise. Pennylane en est une, ALTAIR non : voyez avec votre comptable.",
    guide: "relier-pennylane",
    gerant: true,
  },
  {
    words: ["congé de naissance", "congé supplémentaire de naissance", "nouveau congé de naissance"],
    text: "Il y en a deux. À la naissance : 3 jours ouvrables, payés par vous. Depuis juillet 2026, chaque parent peut aussi prendre 1 ou 2 mois de plus, payés en partie par la Sécurité sociale. Prévenu un mois avant par écrit, vous ne pouvez pas refuser. Notez-le au planning : le motif existe.",
    guide: "poser-une-absence",
    gerant: true,
  },
  {
    words: [
      "vieil avis",
      "vieux avis",
      "avis ancien resté",
      "pas répondu à cet avis",
      "pas répondu à un avis",
      "avis resté sans réponse automatique",
    ],
    text: "ALTAIR répond tout seul aux avis de moins de 7 jours, et seulement pour les notes que vous avez choisies. Un avis plus ancien reste « à répondre » : une réponse automatique très en retard se voit. Vous pouvez en traiter plusieurs d'un coup.",
    guide: "repondre-aux-anciens-avis",
    gerant: true,
  },
  {
    words: [
      "fiche google fermée",
      "google dit que je suis fermé",
      "google dit que je suis ferme",
      "google indique fermé",
    ],
    unless: ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche", "le midi", "le soir"],
    text: "Ouvrez votre fiche dans Google et indiquez que le restaurant est ouvert : ALTAIR ne change pas cet état. En attendant, il n'envoie plus tout seul de texte qui invite à venir. Une publication prévue attend votre relecture, avec la raison.",
    guide: "changer-ses-horaires-google",
    gerant: true,
  },
  {
    words: ["attend ma relecture", "attend votre relecture", "publication attend mon accord"],
    unless: ["avis", "facture", "commande"],
    text: "Ouvrez la publication : la raison est écrite dessus. Souvent, le texte parle d'alcool, ou votre fiche Google dit que le restaurant est fermé. Relisez, corrigez si besoin, puis validez : elle part.",
    guide: "valider-une-publication",
    gerant: true,
  },
  {
    words: ["refroidissement refuse", "chrono refuse"],
    unless: ["client", "clients"],
    text: "Le plat est déjà sous la température à atteindre : il n'y a rien à refroidir, ni à noter. Relisez le chiffre tapé. S'il est juste, mettez le plat au froid avec son étiquette de date.",
    guide: "suivre-un-refroidissement",
  },
  {
    words: ["suivait la panne", "s'occupait de la panne", "suivait cette panne"],
    text: "Ouvrez la panne : elle dit si cette personne n'a plus accès à ALTAIR. Quelqu'un d'autre touche alors « Prendre en charge », et la suite lui revient.",
    guide: "suivre-une-panne",
    gerant: true,
  },
  {
    words: ["blessé n'est pas dans la liste"],
    when: (asked) =>
      /\b(prete|pretee|renfort|autre restaurant)\b.*\bbless|\bbless.*\b(prete|pretee|renfort|autre restaurant)\b/.test(
        asked,
      ),
    text: "Choisissez son nom dans la même liste que votre équipe : une personne venue en renfort ici depuis un an y est aussi. L'accident se note dans le restaurant où il a eu lieu, pas dans le sien.",
    guide: "declarer-un-accident-du-travail",
    gerant: true,
  },
  {
    words: ["même caisse pour deux", "une caisse pour deux restaurants", "deux restaurants sur la même caisse"],
    text: "Une caisse Cashpad se relie à un seul restaurant, sinon les ventes compteraient deux fois. Deux restaurants : demandez à Cashpad un accès pour chacun. En attendant, importez les ventes du second avec un fichier.",
    guide: "relier-la-caisse",
    gerant: true,
  },
  {
    words: ["relier ma balance", "balance connectée", "connecter ma balance", "brancher ma balance"],
    unless: ["pennylane", "comptable"],
    text: "ALTAIR ne se relie pas à une balance. Pesez, puis écrivez le poids dans l'inventaire, la perte ou la recette. Les étiquettes de date s'impriment à part.",
    guide: "faire-un-inventaire",
    gerant: true,
  },
  {
    words: ["pas d'adresse mail", "pas d'adresse e-mail", "n'a pas de mail", "n'a pas d'e-mail"],
    unless: ["client", "clients", "fournisseur"],
    text: "Il en faut une pour ouvrir « Mon planning ». Une adresse gratuite se crée en deux minutes sur son téléphone. Sinon, imprimez son planning, et il pointe sur la borne du restaurant.",
    guide: "donner-un-acces-a-un-salarie",
    gerant: true,
  },
  {
    words: [
      "trop de demandes",
      "serveur occupé",
      "serveur est occupé",
      "serveur est chargé",
      "dit trop de monde",
      "page se recharge toute seule",
    ],
    unless: ["livraison", "commande"],
    text: "Beaucoup de personnes utilisent ALTAIR au même moment. Attendez : la page se recharge toute seule au bout de 10 secondes. Vos saisies passent avant l'affichage des pages. Cela dure plus de cinq minutes ? Écrivez-nous.",
    guide: "demander-de-laide",
  },
  {
    words: [
      "tout supprimer et recommencer",
      "tout effacer et recommencer",
      "repartir de zéro",
      "recommencer à zéro",
      "remettre à zéro altair",
    ],
    unless: ["inventaire", "comptage", "planning"],
    text: "N'effacez pas votre compte : tout serait perdu, même les relevés que la loi demande de garder. Corrigez plutôt ce qui gêne : un produit, une fiche ou un restaurant en trop se retire seul. Vous ne savez pas par où commencer ? Écrivez-nous.",
    guide: "demander-de-laide",
    gerant: true,
  },
  {
    words: [
      "remplir mon restaurant",
      "restaurant est vide",
      "salle est vide",
      "janvier est calme",
      "creux de janvier",
      "pas assez de clients",
    ],
    unless: ["habitude"],
    text: "Regardez d'abord quels jours et quelles heures sont faibles. Puis une seule idée à la fois : une formule simple ces jours-là, un message aux habitués, une photo le matin même. Attendez deux semaines et comparez les ventes.",
    guide: "voir-les-heures-qui-marchent",
    gerant: true,
  },
  {
    // Tour 192 : les fêtes, la météo et les gestes à défaire.
    words: [
      "shift supprimé par erreur",
      "supprimé un shift",
      "effacé un shift",
      "supprimé un horaire",
      "supprimé le planning",
      "effacé le planning",
      "effacé un horaire",
    ],
    text: "Touchez « Annuler », en haut du planning (une flèche, sur un téléphone) : l'horaire revient. Recommencez pour remonter plus loin. Page fermée depuis ? La mémoire est perdue : remettez l'horaire dans sa case.",
    guide: "faire-le-planning",
    gerant: true,
  },
  {
    words: ["31 au soir", "31 décembre au soir", "soir du 31", "soir du réveillon", "soir de la saint sylvestre"],
    unless: ["planning", "ouvrir", "ouvert", "fermer", "fermé", "menu", "réserver", "réservation", "client", "clients"],
    text: "Aucune règle générale ne paie plus le soir du 31. Après minuit, c'est le 1er janvier, un jour férié : ces heures suivent les règles de votre convention. Regardez aussi les contrats, et demandez à votre comptable avant de promettre une prime.",
    guide: "envoyer-la-paie-a-la-comptable",
    gerant: true,
  },
  {
    // Service-Public F1649 : 14 et 15 ans, vacances d'au moins 14 jours, accord de l'inspection du travail.
    words: [],
    when: (asked) =>
      !/ (?:depui|experience|anciennete|a travaille|il y a) /.test(asked) &&
      / (?:14|15) ans? /.test(asked) &&
      / (?:aider|aide|travailler|travaille|embaucher|embauche|bosser|bosse|prendre|job|ete) /.test(asked),
    unless: [
      "client",
      "clients",
      "apprenti",
      "apprentissage",
      "stage",
      "stagiaire",
      "alcool",
      "bière",
      "vin",
      "anniversaire",
    ],
    text: "Avant 16 ans, seulement pendant les vacances scolaires d'au moins 14 jours, pour un travail léger, avec l'accord écrit des parents et de l'inspection du travail. Au moins la moitié des vacances reste libre. Pas au bar. Aider sans contrat est risqué.",
    guide: "ajouter-un-salarie",
    gerant: true,
  },
  {
    words: [
      "ferme après minuit",
      "fermons après minuit",
      "ferme à minuit",
      "service finit après minuit",
      "ouvert après minuit",
    ],
    when: (asked) =>
      / (?:restaurant|resto|bar|on|nous?|je) (?:\w+ )?(?:ferme|fermon|fini|finit) (?:a |ver |vers? )?[1-5] ?h(?:eure)?s? (?:du matin|de la nuit)/.test(
        asked,
      ),
    unless: ["mineur", "mineure", "voisin", "voisins", "interdit", "droit", "autorisation"],
    text: "Rien à régler pour les heures de l'équipe : un service qui passe minuit compte avec la soirée où il a commencé. Pour vos clients, notez l'heure de fermeture vraie, même après minuit, dans vos horaires Google.",
    guide: "changer-ses-horaires-google",
    gerant: true,
  },
  {
    words: [
      "chef part en vacances",
      "responsable part en vacances",
      "qui remplace mon chef sur altair",
      "remplace le chef pendant ses vacances",
    ],
    text: "Donnez à son remplaçant son propre accès, avec un rôle qui ouvre ce qu'il fera : commandes, planning ou HACCP. Au retour du chef, baissez ce rôle. Ne prêtez jamais un mot de passe : le journal ne saurait plus qui a fait quoi.",
    guide: "changer-les-acces-dun-collegue",
    gerant: true,
  },
  {
    words: [
      "assurance demande des preuves",
      "assurance demande les factures d'entretien",
      "preuve d'entretien",
      "preuves d'entretien",
      "justificatifs d'entretien",
    ],
    text: "Rassemblez les contrats et les comptes rendus : hotte, extincteurs, électricité, gaz et froid. Ils sont dans vos papiers du restaurant et dans la fiche de chaque appareil. Envoyez des copies, et gardez les originaux.",
    guide: "ranger-les-papiers-du-restaurant",
    gerant: true,
  },
  {
    words: [
      "rendez-vous avec mon comptable",
      "rendez-vous avec le comptable",
      "rendez-vous chez le comptable",
      "voir mon comptable demain",
    ],
    text: "Vérifiez d'abord que toutes les factures du mois sont là, puis que la banque est classée. Notez vos questions : la TVA à payer, ce que vous pouvez vous verser, les gros achats à venir. Il peut aussi avoir son propre accès.",
    guide: "comparer-avec-le-comptable",
    gerant: true,
  },
  {
    words: [
      "combien je peux me verser",
      "combien me verser",
      "me payer ce mois",
      "me verser un salaire",
      "combien je peux me payer",
      "peux me payer",
      "puis-je me payer",
    ],
    unless: ["restaurant", "resto", "deuxième", "four", "matériel", "salarié", "employé"],
    text: "ALTAIR montre l'argent disponible et ce qui reste à payer, mais ne décide pas pour vous. Gardez de côté la TVA, les salaires, les charges et le loyer du mois prochain. Salaire ou dividendes : c'est une question pour votre comptable.",
    guide: "savoir-si-je-gagne-de-largent",
    gerant: true,
  },
  // Tour 191 : les imprévus du gérant. Règles relues : salaire en espèces (L3241-1), délai de sanction (L1332-4).
  {
    words: [
      "parti en plein service",
      "part en plein service",
      "partie en plein service",
      "quitté son poste",
      "parti sans prévenir",
      "partie sans prévenir",
      "parti au milieu du service",
    ],
    unless: ["client", "table"],
    text: "Appelez-le d'abord : il est peut-être malade ou choqué. Notez l'heure de départ et ce qui s'est passé, puis corrigez son pointage. Ne décidez rien ce soir. Une sanction se prépare au calme, avec un entretien, dans les deux mois.",
    guide: "corriger-un-pointage",
    gerant: true,
  },
  {
    words: [
      "pas de compte en banque",
      "pas de compte bancaire",
      "payer en espèces un salarié",
      "payer un salarié en liquide",
    ],
    unless: ["trésorerie"],
    text: "Un salaire de moins de 1 500 € par mois se paie en espèces si le salarié le demande : vous ne pouvez pas refuser. Faites-lui signer un reçu. Au-dessus : chèque ou virement. Il peut aussi demander un compte grâce au droit au compte, à la Banque de France.",
    gerant: true,
  },
  {
    words: ["mairie me demande", "mairie demande un papier", "préfecture me demande"],
    text: "Demandez lequel, par écrit, et pour quelle date. Le plus souvent : l'autorisation de terrasse, la licence, le registre de sécurité ou l'accessibilité. Cherchez-le dans vos papiers du restaurant, et gardez une copie de ce que vous donnez.",
    guide: "ranger-les-papiers-du-restaurant",
    gerant: true,
  },
  {
    words: ["association demande un don", "demande un don", "donner les invendus", "donner mes restes"],
    text: "Rien ne vous oblige. Pour des repas ou des invendus, seulement ce qui est resté au froid et avant sa date, avec la liste de ce qui est donné. Demandez un reçu à l'association : votre comptable vous dira s'il fait baisser l'impôt.",
    guide: "declarer-une-perte",
    gerant: true,
  },
  {
    words: [
      "fournisseur refuse de reprendre",
      "refuse de reprendre la marchandise",
      "refuse de faire un avoir",
      "refuse l'avoir",
    ],
    text: "Le mieux est de refuser à la livraison et de l'écrire sur le bon. C'est trop tard ? Envoyez les photos et la température par écrit, le jour même, et demandez un avoir. Il dit toujours non ? Parlez-en avant de payer la facture, pas après.",
    guide: "demander-un-avoir",
    gerant: true,
  },
  {
    words: [
      "facture est au mauvais nom",
      "facture au mauvais nom",
      "facture n'est pas à mon nom",
      "mauvais siret sur la facture",
      "mauvaise adresse sur la facture",
    ],
    unless: ["client"],
    text: "Demandez au fournisseur une facture corrigée, au nom et au SIRET de votre société. Sans cela, la TVA peut vous être refusée. Ne corrigez rien à la main, et attendez la bonne avant de l'enregistrer.",
    guide: "deposer-une-facture",
    gerant: true,
  },
  {
    words: ["ordinateur est cassé", "ordinateur est en panne", "ordinateur marche plus", "ordinateur ne marche plus"],
    unless: ["fume", "fument", "fumée", "brûle", "brûlé", "étincelle", "étincelles"],
    text: "Rien n'est perdu : vos données ne sont pas dans l'ordinateur. Connectez-vous depuis un autre appareil, même un téléphone, avec votre e-mail et votre mot de passe. L'ancien part en réparation ? Déconnectez-le d'abord.",
    guide: "deconnecter-un-appareil-perdu",
    gerant: true,
  },
  // Tour 190.
  {
    words: [
      "fume dans la cuisine",
      "fume dans la réserve",
      "fument dans la cuisine",
      "fume en cuisine",
      "fume dans les vestiaires",
    ],
    unless: ["four", "friteuse", "huile", "poubelle", "prise"],
    text: "Fumer est interdit dans tous les locaux de travail, réserve et vestiaires compris. Rappelez-le à la personne, montrez l'endroit prévu dehors, et demandez de se laver les mains avant de reprendre. Affichez l'interdiction à l'entrée.",
    guide: "imprimer-laffichage-obligatoire",
    gerant: true,
  },
  {
    words: [
      "remplace mon comptable",
      "remplacer mon comptable",
      "faire la compta",
      "faire ma compta",
      "faire la comptabilité",
      "se passer de comptable",
    ],
    unless: ["comment"],
    text: "Non. ALTAIR prépare et explique vos chiffres, mais la comptabilité officielle reste chez votre comptable, avec Pennylane. Vous lui donnez un accès, et il retrouve vos factures, vos ventes et les heures de l'équipe.",
    guide: "inviter-un-collegue",
    gerant: true,
  },
  {
    words: [
      "hébergées",
      "hébergé",
      "garde mes données",
      "stocke mes données",
      "où sont mes données",
      "où vont mes données",
    ],
    text: "Vos données sont hébergées en France. La copie de secours est chiffrée et reste dans l'Union européenne. Vous pouvez tout télécharger quand vous voulez. Le détail est sur la page Confidentialité, en bas du site.",
    guide: "telecharger-ses-donnees",
    gerant: true,
  },
  // Tour 188 : des questions courtes ou inattendues, qui donnaient un guide voisin.
  {
    words: [],
    when: (asked) =>
      / caisse (?:ne |n )?(?:\w+ )?(?:tombe pas?|est pas?|pas?) (?:\w+ )?(?:juste|bonne|exacte) | (?:ecart|erreur|trou|manque) (?:\w+ ){0,4}caisse /.test(
        asked,
      ),
    unless: [
      "livraison",
      "température",
      "faire payer",
      "tomates",
      "caisse de",
      "panne",
      "relier",
      "c'est quoi",
      "veut dire",
      "sert",
    ],
    text: "Recomptez à deux. Puis cherchez dans votre logiciel de caisse un ticket annulé, un remboursement, ou une carte tapée en espèces. ALTAIR ne compte pas la caisse et ne change jamais ses ventes. Notez l'écart, la date et qui était là.",
    guide: "importer-les-ventes",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      / (?:tablette|ecran|page|appli|application|altair) (?:\w+ ){0,4}(?:blanc|blanche|noir|noire|fige|figee|gele|gelee) /.test(
        asked,
      ),
    unless: [
      "fume",
      "fument",
      "fumée",
      "brûle",
      "brûlé",
      "étincelle",
      "étincelles",
      "frigo",
      "congélateur",
      "marche",
      "visite",
      "liste",
      "supprimer",
      "retirer",
      "pdf",
    ],
    text: "Fermez l'application complètement, puis rouvrez-la. Rien ne change ? Vérifiez le Wi-Fi, puis éteignez et rallumez l'appareil. Ce que vous avez déjà enregistré n'est pas perdu. En attendant, notez vos relevés sur papier, avec l'heure.",
    guide: "comprendre-un-message-derreur",
    gerant: true,
  },
  {
    words: ["revient en arrière", "revenir en arrière", "retour en arrière"],
    text: "Vous vouliez changer de page ? Touchez la flèche de retour, ou le menu. Vous avez enregistré une erreur ? Chaque page a son geste : tapez ici ce que vous avez fait, par exemple « annuler un relevé » ou « supprimer une commande ».",
    guide: "retrouver-un-texte-non-enregistre",
    gerant: true,
  },
  {
    words: ["changement d'heure", "changement d'heures d'hiver", "heure d'hiver", "passage à l'heure"],
    unless: ["livraison", "rendez-vous", "service", "réservation", "google", "horaire"],
    text: "Vous n'avez rien à régler. La nuit du changement d'heure, ALTAIR compte les heures vraiment travaillées : une de plus en octobre, une de moins en mars. C'est pareil au planning, à la pointeuse et en paie.",
    guide: "reporter-les-heures-pointees",
    gerant: true,
  },
  {
    words: [
      "férié compte dans les congé",
      "férié dans les congé",
      "férié pendant les congé",
      "férié pendant ses congé",
    ],
    when: (asked) =>
      / feries? /.test(asked) && / conges? /.test(asked) && / (?:compte|decompte|retire|enleve|tombe)\w* /.test(asked),
    text: "Un jour férié où le restaurant est fermé n'est pas retiré du solde de congés. S'il est ouvert ce jour-là, le jour compte. ALTAIR fait le calcul : la demande acceptée montre les jours vraiment retirés.",
    guide: "voir-les-soldes-de-conges",
  },
  // Tour 186 : les questions de l'équipe, posées par le gérant.
  {
    words: [],
    when: (asked) =>
      / (?:viande|poulet|poisson|creme|beurre|fromage|oeuf|jambon|sauce|plat)s? /.test(asked) &&
      / (?:reste\w* (?:dehors?|sorti\w*)|(?:est|sont) dehors?|hors? du (?:frigo|froid)|(?:laisse|oublie)\w* dehors?|(?:encore|toujours?) (?:bon|bonne|mangeable)) /.test(
        asked,
      ),
    text: "Le goût et l'odeur ne suffisent pas. Regardez la date et mesurez la température au cœur. Plus de 2 heures hors du froid, ou vous ne savez pas depuis quand ? Jetez-le, puis notez la perte.",
    guide: "declarer-une-perte",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      / (?:j ai (?:la |une |de la )?(?:gastro|diarrhee|fievre|grippe)|je (?:suis?) (?:enrhume|enrhumee|malade)) /.test(
        asked,
      ) ||
      (/ (?:cuisinier|cuisiniere|commis?|chef|plongeur|salarie|serveur|serveuse) /.test(asked) &&
        / (?:enrhume|enrhumee|rhume|tousse|eternue|fievre|vomi\w*|diarrhee|gastro|panaris?) /.test(asked)) ||
      / j ai (?:un |le )?(?:panaris?|doigt infecte) /.test(asked),
    unless: ["absence", "arrêt", "carence", "maintien", "salaire"],
    text: "Vomissements, diarrhée, fièvre ou plaie infectée : on ne touche pas aux aliments, vous non plus. Un simple rhume : mains lavées souvent, masque, et un poste loin des plats froids. Notez l'absence pour chercher un remplaçant.",
    guide: "poser-une-absence",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      / client\w* /.test(asked) &&
      / (?:drague|harcele|touche|colle|embete|insulte)\w* /.test(asked) &&
      / (?:serveuse|serveur|equipe|salariee?|employee?|apprentie?|commis?) /.test(asked),
    unless: ["avis"],
    text: "C'est à vous de protéger votre équipe. Allez voir le client, dites-lui d'arrêter et servez la table vous-même. Il continue ? Demandez-lui de partir ; en danger, appelez le 17. Notez l'heure et les témoins, et demandez à la personne ce qu'elle souhaite.",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      / (?:mains?|peau) (?:\w+ ){0,5}(?:abime|irrite|crevasse|seche|gratte)\w* /.test(asked) &&
      / (?:plongeur|commis?|cuisinier|salarie|serveur|serveuse|equipe) /.test(asked),
    text: "Fournissez des gants adaptés et une crème, et gardez la fiche du produit utilisé. Changez-le de poste quelques jours. Cela dure ? Demandez une visite à la médecine du travail : c'est peut-être une allergie, et elle peut être reconnue liée au travail.",
    guide: "trouver-un-numero-utile",
    gerant: true,
  },
  {
    // Code du travail L6222-35 : 5 jours ouvrables payés pour l'apprenti.
    words: [],
    when: (asked) =>
      / (?:salarie|salariee|apprenti|apprentie|serveur|serveuse|commis?|cuisinier) (?:\w+ ){0,3}(?:examens?|concours?|cap) /.test(
        asked,
      ),
    unless: ["raté", "échoué"],
    text: "Un apprenti a droit à 5 jours payés de plus, dans le mois avant son examen. Pour un autre salarié, demandez la convocation et voyez ensemble : congé, repos déplacé ou absence. Notez-la, le planning en tient compte.",
    guide: "poser-une-absence",
    gerant: true,
  },
  {
    words: ["ramadan", "salarié veut prier", "salarié prie", "fête religieuse"],
    unless: ["menu", "carte", "publication", "poster", "client", "clients"],
    text: "Vous pouvez adapter ses horaires ou sa pause, sans y être obligé : décidez comme pour toute autre demande. Un jour de fête se demande comme une absence. Il jeûne près du chaud ? Prévoyez des pauses et surveillez les malaises.",
    guide: "poser-une-absence",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      / (?:salarie|salariee|serveur|serveuse|commis?|cuisinier|plongeur|equipe) (?:\w+ ){0,2}(?:fatigue|fatiguee|epuise|epuisee|creve) /.test(
        asked,
      ),
    text: "Parlez-lui à part, sans reproche. Regardez ses dernières semaines : heures, coupures, repos. Allégez son planning, et proposez une visite à la médecine du travail. Ne le laissez ni couper, ni conduire s'il tient à peine debout.",
    guide: "verifier-les-durees-de-travail",
    gerant: true,
  },
  {
    words: ["porte trop lourd", "porter trop lourd", "charges lourdes", "charge trop lourde"],
    text: "Un chariot, des cartons plus petits, et portez à deux dès 25 kg. Rangez le lourd à hauteur de hanche. Notez ce risque dans votre document des risques, avec ce que vous avez changé.",
    guide: "ajouter-un-risque-au-duerp",
    gerant: true,
  },
  {
    words: [
      "utilise son téléphone",
      "toujours sur son téléphone",
      "interdire le téléphone",
      "interdire les téléphones",
      "téléphone pendant le service",
      "sur leur téléphone",
    ],
    unless: ["pointer", "pointe"],
    text: "Vous pouvez l'interdire pendant le service : dites la règle à toute l'équipe, et affichez-la. Laissez le téléphone pour la pause. Quelqu'un attend un appel grave ? Faites une exception. Cela recommence ? Rappelez-le par écrit.",
    guide: "faire-un-avertissement",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      / (?:serveur|serveuse|commis?|cuisinier|extra) .*trompee? (?:de|dans?) /.test(asked) &&
      / (?:plat|table|commande) /.test(asked),
    text: "Reprenez le plat, excusez-vous et refaites-le vite. Un plat posé devant un client ne se sert pas à un autre : notez la perte. Un allergique y a goûté ? Demandez-lui comment il va, et appelez le 15 au moindre signe.",
    guide: "declarer-une-perte",
    gerant: true,
  },
  // Tours 183 et 184 : ce qu'un gérant tape un jour ordinaire, ou un jour qui déraille. Règles relues sur Service-Public (12/2026).
  {
    // Le code reçu par SMS ouvre le compte : la demande est toujours une arnaque.
    words: [],
    when: (asked) =>
      / (?:code|mot de passe|virement) /.test(asked) &&
      (/ (?:demande|veut|reclame|donner) .* (?:par|au) telephone /.test(asked) ||
        / (?:banque|banquier|banquiere|conseiller) (?:\w+ ){0,3}(?:appelle|telephone|demande) /.test(asked)),
    unless: ["tablette", "borne", "pointer"],
    text: "Raccrochez : c'est sûrement une arnaque. Ni ALTAIR ni votre banque ne demandent un code, un mot de passe ou un virement au téléphone. Rappelez votre banque au numéro de votre carte. Vous avez donné un code ? Changez votre mot de passe tout de suite.",
    guide: "changer-son-mot-de-passe",
    gerant: true,
  },
  {
    words: [
      "je suis à l'hôpital",
      "je suis hospitalisé",
      "je suis hospitalisée",
      "je vais être hospitalisé",
      "je vais être opéré",
    ],
    text: "Soignez-vous d'abord. Choisissez une personne de confiance et donnez-lui un accès : elle verra le planning, les commandes et l'hygiène sans votre mot de passe. Prévenez aussi votre comptable pour les salaires.",
    guide: "inviter-un-collegue",
    gerant: true,
  },
  {
    words: ["cassé une dent", "cassé la dent", "abîmé une dent"],
    text: "Excusez-vous et proposez votre aide. Gardez ce qui a cassé la dent, notez le plat, l'heure et le nom du client. Prévenez votre assurance vite, en général sous 5 jours : c'est elle qui décide de payer.",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      / (?:mari|femme|epouse|conjoint|conjointe|compagnon|compagne) /.test(asked) &&
      / (?:aide|aider|travaille|travailler|embauche|embaucher|declarer|statut) /.test(asked),
    unless: ["travaille trop", "altair", "ménage", "femme de ménage", "enceinte", "client", "salarié", "salariée"],
    text: "C'est possible, mais pas sans statut : une personne mariée, pacsée ou en couple avec vous qui travaille souvent au restaurant doit être salariée, associée ou conjoint collaborateur. Demandez à votre comptable lequel choisir. Salariée ? Faites comme pour toute embauche.",
    guide: "savoir-si-je-peux-embaucher",
    gerant: true,
  },
  {
    words: [
      "vendre à emporter",
      "vente à emporter",
      "faire de l'emporter",
      "je veux livrer",
      "faire de la livraison",
      "livrer mes clients",
    ],
    unless: ["rentable", "ventes", "chiffre", "combien", "tva", "prix"],
    text: "ALTAIR ne prend pas les commandes des clients à emporter ou à livrer : gardez votre caisse ou votre service de livraison. Il vous aide pour le prix du plat, les emballages à commander et les allergènes à indiquer.",
    guide: "trouver-son-prix-de-vente",
    gerant: true,
  },
  {
    words: ["ouvrir le dimanche", "travailler le dimanche", "ouvert le dimanche"],
    unless: ["stagiaire", "apprenti", "mineur", "veut travailler", "payé", "majoré", "prime", "horaires", "combien"],
    text: "Oui : un restaurant peut ouvrir le dimanche sans demander d'autorisation. Chaque salarié garde son repos chaque semaine, un autre jour. Pensez à changer vos horaires sur Google.",
    guide: "changer-ses-horaires-google",
    gerant: true,
  },
  {
    // Service-Public F10999 : 1 000 euros entre professionnels.
    words: [],
    when: (asked) =>
      / (?:payer|paye|regler) /.test(asked) &&
      / (?:espece|liquide|cash) /.test(asked) &&
      !/ (?:salarie|salaire|paie|extra|client|equipe|employe|serveur|cuisinier)\w* /.test(asked),
    unless: ["touriste", "client", "clients", "être payé", "pourboire"],
    text: "Entre professionnels, on ne paie pas plus de 1 000 € en espèces. Au-dessus, faites un virement ou payez par carte. Demandez toujours une facture : sans elle, la dépense ne compte pas.",
    guide: "saisir-une-facture-a-la-main",
    gerant: true,
  },
  {
    words: [],
    when: (asked) =>
      / (?:chef|cuisinier|cuisiniere) .*(?:part|parti|partie|demissionne|quitte)s? .*recettes? /.test(asked) ||
      / recettes? .*(?:chef|cuisinier) .*(?:part|parti|demissionne|quitte) /.test(asked),
    text: "Les recettes écrites dans ALTAIR restent à votre restaurant, même après son départ. Avant qu'il parte, créez avec lui les fiches qui manquent : ingrédients, quantités et photo du plat.",
    guide: "creer-une-fiche-technique",
    gerant: true,
  },
  {
    words: [
      "pourquoi c'est rouge",
      "pourquoi c'est orange",
      "point orange",
      "point rouge",
      "que veut dire le rouge",
      "que veut dire l'orange",
      "ça veut dire quoi rouge",
      "c'est quoi les couleurs",
    ],
    unless: ["frigo", "température", "cloche", "viande", "vin"],
    text: "Rouge : c'est urgent, en retard ou hors limite. Orange : à surveiller ou à finir. Vert : c'est bon. La couleur n'est jamais seule : lisez les mots à côté, ils disent quoi faire.",
  },
  {
    words: ["je divorce", "mon divorce", "je vais divorcer"],
    text: "ALTAIR n'aide pas pour un divorce. Voyez tôt un avocat ou un notaire : selon votre contrat de mariage, le restaurant peut être concerné. Gardez votre accès pour vous et changez votre mot de passe si vous l'aviez partagé.",
    guide: "changer-son-mot-de-passe",
    gerant: true,
  },
  {
    words: ["pas d'ordinateur", "sans ordinateur"],
    text: "Un téléphone suffit : ALTAIR s'ouvre dans le navigateur, ou avec ses applications. Une tablette est pratique en cuisine. L'ordinateur est seulement plus confortable pour les grands tableaux.",
    guide: "installer-les-applications",
    gerant: true,
  },
  // Tour 145 : les coups durs du gérant. Chaque règle a été relue sur Service-Public, justice.fr ou code.travail.gouv.fr (12/2026).
  {
    // Un allergène servi par erreur : la personne d'abord, la fiche ensuite.
    words: [],
    when: (asked) =>
      / allerg\w* /.test(asked) && / (?:erreur|servi par|trompe|trompee|oublie de dire|mange quand meme) /.test(asked),
    unless: ["fiche", "recette", "avis"],
    text: "Prévenez le client tout de suite et arrêtez le plat, même s'il va bien. Il gonfle, se gratte, tousse ou respire mal ? Appelez le 15 ou le 112 sans attendre. Ensuite, notez le plat et l'heure, et corrigez la fiche.",
    guide: "montrer-les-allergenes",
  },
  {
    // Même règle que la réponse donnée au salarié : 1 500 euros par mois.
    words: [],
    when: (asked) =>
      / (?:liquide|espece) /.test(asked) &&
      / (?:salarie|salariee|extra|serveur|serveuse|employe|employee|salaire|paie|equipe) /.test(asked),
    unless: ["pourboire", "pourboires", "acompte", "sans déclarer", "au noir", "pas déclaré", "non déclaré"],
    text: "C'est permis jusqu'à 1 500 € par mois, si le salarié le demande. Il faut quand même le déclarer, lui donner sa fiche de paie et lui faire signer un reçu. Au-dessus, payez par virement ou par chèque.",
  },
  {
    // justice.fr, bail commercial : hausse encadrée, commission de conciliation gratuite.
    words: [
      "augmente le loyer",
      "augmenter le loyer",
      "augmentation du loyer",
      "hausse du loyer",
      "payer mon loyer",
      "payer le loyer",
    ],
    unless: [
      "combien",
      "rappelle",
      "note",
      "noter",
      "ajouter",
      "saisir",
      "automatique",
      "peux pas",
      "peux plus",
      "retard",
      "impayé",
    ],
    gerant: true,
    text: "La hausse d'un bail commercial suit un indice, et votre bail dit quand. Relisez-le avant de payer plus. Pas d'accord, ou trop cher ? Écrivez au bailleur, puis saisissez la commission de conciliation, gratuite. Continuez à payer le loyer prévu.",
    guide: "ajouter-une-charge-fixe",
  },
  {
    words: ["enceinte", "grossesse"],
    unless: [
      "test de grossesse",
      "manger",
      "tartare",
      "fromage",
      "table pour",
      "saumon",
      "lait cru",
      "porter",
      "port de charge",
      "charges",
      "planning",
      "absence",
      "congé",
      "cliente",
      "client",
    ],
    gerant: true,
    text: "Elle est protégée : pas de licenciement à cause de sa grossesse, et ses examens obligatoires sont payés. Évitez-lui les charges lourdes, les produits forts et les longues heures debout. Le médecin du travail peut demander un autre poste.",
    guide: "poser-une-absence",
  },
  {
    // code.travail.gouv.fr : contre-visite ; code de la sécurité sociale pour le travail pendant l'arrêt.
    // Alsace-Moselle comprise depuis la loi du 25 juin 2026 (L1226-23), relu le 30/12/2026.
    words: ["faux arrêt", "arrêt bidon", "arrêt maladie bidon", "faux arrêt maladie", "arrêt de complaisance"],
    when: (asked) =>
      / arret /.test(asked) &&
      / (?:controler|contre visite|travaille ailleur|travailler ailleur|verifier) /.test(asked),
    gerant: true,
    text: "Si vous complétez son salaire pendant l'arrêt, vous pouvez demander une contre-visite à un médecin. L'arrêt n'est pas justifié ? Vous pouvez stopper ce complément. Pas de sanction sans l'avis d'un avocat : beaucoup de maladies ne se voient pas.",
    guide: "poser-une-absence",
  },
  {
    words: ["se sont battus", "se sont battues", "se sont frappés", "en sont venus aux mains"],
    when: (asked) =>
      / (?:bagarre\w*|se battent|se tapent dessu) /.test(asked) ||
      // De vrais coups seulement : « un coup de propre », « de torchon » ou « de couteau dans la viande » n'en sont pas.
      / (?:cuisinier|serveur|serveuse|plongeur|commi|chef|salarie|salariee|employe) a (?:donne|mis?|colle) (?:un |une |des |le |la )?(?:coup de (?:poing|pied|tete|boule|genou|coude)|coup (?:a|au|aux) |gifle|claque|baffe|droite dan|coup de couteau (?:a|au|aux) )/.test(
        asked,
      ),
    unless: ["client", "clients", "livreur", "porte", "mur", "frigo", "poubelle", "machine", "four", "carton", "table"],
    gerant: true,
    text: "Séparez-les et ne les laissez pas finir le service ensemble. Quelqu'un est blessé ? Appelez le 15, puis déclarez l'accident sous 48 heures. Écoutez chacun seul, notez les faits et les témoins, puis voyez un avocat avant toute sanction.",
    guide: "faire-un-avertissement",
  },
  {
    // Mission de lutte contre les drogues (drogues.gouv.fr) : 7 500 euros, preuve de majorité obligatoire.
    words: [],
    when: (asked) =>
      / (?:mineur|mineure|moin de 18(?: ans)?|1[4-7] ans?) /.test(asked) &&
      / (?:alcool|biere|vin|cocktail|boire) /.test(asked),
    unless: ["servir de l'alcool", "mon serveur", "apprenti"],
    text: "C'est interdit avant 18 ans, même une bière et même avec les parents. Demandez une pièce d'identité à chaque doute, et refusez sans elle. L'amende va jusqu'à 7 500 €, et le restaurant peut être fermé. L'affiche est obligatoire.",
    guide: "imprimer-laffichage-obligatoire",
  },
  {
    words: [
      "client raciste",
      "propos racistes",
      "refuser un client",
      "refuser de servir",
      "interdire un client",
      "mettre un client dehors",
    ],
    unless: ["réservation", "avis"],
    text: "Vous pouvez refuser un client agressif, ivre ou qui insulte votre équipe. Vous ne pouvez jamais refuser quelqu'un pour son origine, sa religion, son handicap ou son apparence : c'est puni. Il ne part pas ou menace ? Appelez le 17.",
  },
  {
    words: ["rembourser un client", "demande le remboursement", "demande un remboursement", "veut être remboursé"],
    unless: ["avoir", "fournisseur", "acompte", "arrhes", "réservation"],
    text: "Écoutez-le, puis proposez de refaire le plat, de l'offrir ou de ne pas le compter : c'est vous qui décidez. Le remboursement se fait dans votre caisse, avec un ticket. Il dit être malade ? Notez son nom, l'heure et les plats.",
    guide: "declarer-une-intoxication",
  },
  {
    words: [
      "filmé la cuisine",
      "filme la cuisine",
      "nous filme",
      "me filme",
      "fait le buzz",
      "bad buzz",
      "vidéo de mon restaurant",
    ],
    text: "Restez calme et ne lui prenez pas son téléphone. Chez vous, vous pouvez demander d'arrêter de filmer. La vidéo est en ligne ? Gardez une copie et l'adresse, signalez-la au réseau, et répondez une seule fois, poliment, avec des faits.",
    guide: "repondre-a-un-avis",
  },
  {
    // justice.fr, travail illégal ; la déclaration se fait avant le premier jour.
    words: ["au black", "au noir", "sans le déclarer", "sans déclarer", "non déclaré", "pas déclaré"],
    unless: ["chocolat", "café", "beurre", "poivre"],
    text: "Ne le faites pas, même pour un soir : jusqu'à 45 000 € d'amende, et le restaurant peut être fermé 3 mois. Un extra se déclare en quelques minutes avant qu'il commence, et signe un contrat court.",
    guide: "envoyer-la-dpae",
  },
  {
    words: ["fait grève", "faire grève", "en grève", "la grève"],
    unless: ["train", "métro", "transport", "livreur", "livraison", "fournisseur"],
    gerant: true,
    text: "La grève est un droit : ne menacez personne et ne sanctionnez personne. Écoutez ce que l'équipe demande et répondez vite. Le temps de grève n'est pas payé. Vous pouvez servir avec ceux qui viennent, ou réduire la carte.",
    guide: "voir-qui-travaille",
  },
  {
    words: [
      "vendre mon restaurant",
      "vendre mon affaire",
      "vendre le restaurant",
      "trouvé un repreneur",
      "vendre mon fonds",
    ],
    gerant: true,
    text: "ALTAIR ne vend pas votre restaurant, mais il aide à le montrer : chiffre d'affaires, charges, contrats et contrôles sont déjà rangés. Sous 50 salariés, prévenez l'équipe au moins un mois avant : c'est la loi. Voyez un notaire ou un avocat.",
    guide: "faire-un-dossier-pour-la-banque",
  },
  {
    // F19030 : 15 jours calendaires, puis 15 jours ouvrables.
    words: ["rupture conventionnelle"],
    text: "Elle se signe à deux, après au moins un entretien. Chacun a 15 jours pour changer d'avis. Puis la demande part sur le site TéléRC, et l'administration a 15 jours ouvrables pour répondre. Une fois acceptée, notez le départ ici.",
    guide: "enregistrer-un-depart",
  },
  {
    // justice.fr, abandon de poste.
    words: ["abandonné son poste", "abandon de poste"],
    when: (asked) =>
      / (?:salarie|salariee|serveur|serveuse|cuisinier|commi|plongeur|employe|employee|il|elle) (?:ne |n )?(?:vient|donne|est) (?:plu|pas) (?:venu |venue |revenu |revenue |travailler |bosser |au travail |de nouvelle |signe de vie )?(?:depui|du tout|(?<= plu )$)/.test(
        asked,
      ),
    unless: ["planning", "commande", "livraison"],
    gerant: true,
    text: "Appelez-le d'abord : il est peut-être malade ou blessé. Sans réponse, écrivez-lui en recommandé de justifier son absence et de revenir, avec au moins 15 jours de délai. Il ne revient pas ? La loi peut le considérer comme démissionnaire.",
    guide: "enregistrer-un-depart",
  },
  {
    // F2839 : 5 jours ouvrables avant l'entretien ; F2234 : deux mois pour agir.
    words: ["faute grave", "faute lourde", "mettre à pied", "mise à pied"],
    // « Virer l'argent », c'est payer.
    when: (asked) =>
      !PAYS_BY_TRANSFER.test(asked) && (/ (?:licencier|licenciement|virer) /.test(asked) || dismisses(asked)),
    unless: ["sans licencier", "sans virer", "période d'essai", "économique", "indemnité", "combien", "calculer"],
    gerant: true,
    text: "ALTAIR ne fait pas cette procédure. Il faut une lettre de convocation, 5 jours ouvrables, un entretien, puis 2 jours ouvrables avant d'écrire. Vous avez 2 mois après les faits pour agir. Voyez un avocat avant la première lettre.",
    guide: "enregistrer-un-depart",
  },
  {
    words: [],
    when: (asked) =>
      / (?:sent l alcool|a (?:trop )?bu(?! (?:\w+ ){0,3}(?:cafe|eau|the|coca|jus|soda|sirop|chocolat) )|(?:est|arrive|arrivee|venu|venue) (?:ivre|bourre|bourree|saoul|soul|drogue|droguee|defonce|alcoolise)|boit (?:pendant|au|en|sur)|se drogue\w*|fume (?:du|de la) (?:shit|cannabi\w*|joint)|prend de la (?:drogue|cocaine|coke)) /.test(
        asked,
      ) &&
      / (?:salarie|salariee|serveur|serveuse|cuisinier|commi|plongeur|employe|employee|chef|second|barman|apprenti|collegue) /.test(
        asked,
      ),
    gerant: true,
    text: "Retirez-le de son poste sans dispute, surtout s'il touche aux couteaux ou au feu, et ne le laissez pas conduire. Notez les faits et l'heure. Il va mal ? Appelez le 15. Demandez ensuite une visite au médecin du travail.",
    guide: "faire-un-avertissement",
  },
  {
    // justice.fr : déclaration dans les 45 jours ; AGS.
    words: ["déposer le bilan", "dépôt de bilan", "cessation des paiements", "redressement judiciaire", "faillite"],
    when: (asked) =>
      / (?:plu|pas|peux?|peut) (?:\w+ ){0,3}(?:payer|verser) (?:\w+ ){0,2}(?:salaire|salarie|equipe|paye|paie) /.test(
        asked,
      ) &&
      / (?:n arrive|ne peux?|ne peut|peux? plu|peut plu|peux? pas|pas de quoi|plu de quoi|arrive plu|arrive pas|pourrai) /.test(
        asked,
      ),
    unless: ["fournisseur", "client"],
    gerant: true,
    text: "Appelez votre comptable aujourd'hui. Si la caisse ne suffit plus à payer ce qui est dû, la loi donne 45 jours pour le déclarer au tribunal. Plus tôt, il peut vous aider discrètement. Vos salariés peuvent être payés par une garantie, l'AGS.",
  },
  {
    // justice.fr : la part des salariés doit être payée ; réponse sous 48 h en ligne.
    words: [],
    when: (asked) =>
      / urssaf /.test(asked) &&
      / (?:peux? pas|peux? plu|pas payer|plu payer|delai|echeancier|en retard|etaler) /.test(asked),
    unless: ["contrôle", "dpae"],
    gerant: true,
    text: "Demandez un délai avant l'échéance, dans votre compte sur urssaf.fr : la réponse arrive en général sous 48 heures. Il faut avoir envoyé vos déclarations et payé la part retenue sur les salaires. Notez ensuite les dates ici.",
    guide: "noter-une-depense-a-venir",
  },
  {
    words: ["fermeture administrative"],
    when: (asked) =>
      / (?:hygiene|prefet|prefecture|inspecteur|police|mairie|ddpp) (?:\w+ ){0,3}(?:fermer|ferme|fermeture) /.test(
        asked,
      ),
    gerant: true,
    text: "Lisez l'arrêté : il dit quoi corriger. Faites les travaux, gardez photos et factures, puis demandez une nouvelle visite. Déjà fermé ? N'ouvrez pas sans l'accord écrit de la préfecture. Pour contester, vous avez 2 mois : voyez vite un avocat.",
    guide: "traiter-une-action-corrective",
  },
  {
    // R4121-5 : inspection du travail sous 12 heures.
    words: [],
    when: (asked) =>
      / (?:salarie|salariee|serveur|serveuse|cuisinier|commi|plongeur|employe|employee|collegue|chef) (?:est |vient de )?(?:mort|morte|decede|decedee|mourir) /.test(
        asked,
      ),
    text: "Nous sommes désolés. Cela vient d'arriver ? Appelez le 15. Au travail, prévenez l'inspection du travail sous 12 heures et déclarez l'accident sous 48 heures. Pour la paie et la famille, votre comptable vous guide. Entourez l'équipe.",
  },
  {
    words: ["dans son plat", "dans son assiette", "dans le plat", "dans l'assiette", "dans sa salade", "dans sa soupe"],
    when: (asked) =>
      / (?:trouve|trouvee|tombe sur|avait|avec) (?:\w+ )?(?:un |une |du |des |bout de |morceau de |eclat de )*(?:cheveu|verre|plastique|insecte|metal|vis|caillou|mouche|cafard|ongle|pansement|agrafe) /.test(
        asked,
      ) &&
      (!/ (?:cafard|mouche|insecte) /.test(asked) || / (?:client\w*|plat|assiette|salade|soupe|dessert) /.test(asked)),
    unless: ["trop de sel", "recette", "fiche", "avis", "allergène", "combien"],
    text: "Excusez-vous, reprenez l'assiette et changez le plat. Il s'est coupé, l'a avalé ou va mal ? Appelez le 15. Gardez ce qui a été trouvé et l'étiquette du produit. Cherchez d'où ça vient, et arrêtez de servir ce plat en attendant.",
    guide: "traiter-une-action-corrective",
  },
  {
    words: [],
    when: (asked) =>
      / (?:voisin|voisine|voisinage|riverain) /.test(asked) &&
      / (?:bruit|musique|odeur|plaint|plainte|tapage) /.test(asked),
    unless: ["odeur", "odeurs", "voisin fait", "avis", "google"],
    text: "Allez le voir et cherchez une solution : musique plus basse, porte fermée, terrasse rangée plus tôt. Notez la date et ce que vous avez fait. La mairie propose souvent un médiateur gratuit. Musique amplifiée ? Une étude de bruit peut être demandée.",
  },
  {
    // justice.fr, accessibilité des établissements recevant du public.
    words: ["fauteuil roulant", "accessibilité", "registre d'accessibilité", "handicapé", "handicapés", "pmr"],
    unless: ["évacuer", "réserver", "réservation", "salarié", "embaucher", "recruter", "lecteur d'écran", "altair"],
    text: "Votre restaurant doit être accessible, ou avoir une dérogation demandée à la mairie. Un registre d'accessibilité doit être à l'accueil : il dit ce que chacun peut faire chez vous. Gardez une copie dans vos papiers.",
    guide: "ranger-les-papiers-du-restaurant",
  },
  {
    // Service-Public F160 ; terrasses : arrêté du 21 juillet 2025 (abords des écoles, parcs, plages).
    words: [],
    when: (asked) => / (?:fumer|fume|fument|cigarette|fumeur|vapoter) /.test(asked) && / terrasse /.test(asked),
    unless: ["barbecue", "parasol", "chauffage", "plancha", "brasero"],
    text: "En salle, c'est interdit, comme sur une terrasse fermée et couverte. Sur une terrasse ouverte, c'est permis en général, sauf dans un parc, sur une plage ou, sur le trottoir, à moins de 10 mètres d'une école. L'affiche est obligatoire.",
    guide: "imprimer-laffichage-obligatoire",
  },
  {
    words: [],
    when: (asked) =>
      / (?:chien|chat|animal|animaux?) /.test(asked) &&
      / (?:restaurant|salle|terrasse|client|cliente|accepter|refuser|interdire|entrer|droit) /.test(asked),
    unless: ["cuisine", "réserve"],
    text: "Un chien guide ou d'assistance entre toujours : le refuser est puni par la loi. Pour les autres animaux, c'est vous qui décidez : dites-le à l'entrée. Aucun animal en cuisine ni dans la réserve.",
  },
  {
    // « Avocat » est aussi un fruit : il faut une lettre ou un contact (CA17-06).
    words: ["apporté un recommandé"],
    when: (asked) =>
      / avocat /.test(asked) &&
      / (?:lettre|courrier|mail|email|recu|recoi|ecrit|contacte|appelle|appele|menace) /.test(asked) &&
      !/ (?:livraison|livre|commande|facture|kilo|kg|cagette|fournisseur|mur|toast|fruit|avocat mur) /.test(asked),
    text: "Ne répondez pas à chaud, ni au téléphone. Gardez la lettre et l'enveloppe, notez la date de réception et le délai demandé. Prévenez votre assurance : la protection juridique paie parfois un avocat. Montrez-lui tout avant d'écrire quoi que ce soit.",
    guide: "ranger-les-papiers-du-restaurant",
  },
  {
    words: ["reçu un recommandé", "reçu une lettre recommandée", "avis de passage", "un recommandé à la poste"],
    unless: ["salarié", "démission"],
    text: "Allez le chercher vite : la poste le garde 15 jours, et un délai peut courir même si vous ne le retirez pas. Gardez l'enveloppe et notez la date. Vous ne comprenez pas la lettre ? Montrez-la à votre comptable ou à votre assurance.",
    guide: "ranger-les-papiers-du-restaurant",
  },
  {
    words: ["en justice", "aux prud'hommes", "prud'hommes", "assignation"],
    unless: ["avis"],
    text: "Ne répondez rien à chaud. Gardez la lettre et l'enveloppe, notez la date de réception, puis prévenez votre assurance : la protection juridique paie parfois l'avocat. Rassemblez tout ce qui prouve les faits. Une date d'audience ne se manque jamais.",
    guide: "ranger-les-papiers-du-restaurant",
  },
  {
    words: [
      "mail bizarre",
      "email bizarre",
      "faux mail",
      "mail suspect",
      "email suspect",
      "message suspect",
      "arnaque",
      "vraiment d'altair",
      "vraiment altair",
      "vrai mail",
      "vrai email",
    ],
    text: "Ne touchez aucun lien et ne donnez jamais votre mot de passe ni un code. Un doute ? Ouvrez ALTAIR vous-même, comme d'habitude, et regardez vos notifications. Vous avez déjà cliqué ? Changez votre mot de passe tout de suite.",
    guide: "changer-son-mot-de-passe",
  },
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
    unless: ["altair"],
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
      "trouvé un portefeuille",
      "trouvé un téléphone",
      "trouvé un sac",
      "trouvé des clés",
      "objets trouvés",
    ],
    text: "ALTAIR n'a pas de liste d'objets trouvés. Gardez l'objet en lieu sûr, notez la date et la table, et cherchez le numéro du client dans ses réservations.",
    guide: "changer-ou-annuler-une-reservation",
  },
  {
    words: ["pourboire"],
    unless: ["imposable", "impôt", "garder", "mot de passe", "prime", "obligatoire", "imposer"],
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
    unless: [
      "si je ferme",
      "en retard",
      "plus tôt",
      "pas payé",
      "combien",
      "pouvoir",
      "de quoi",
      "assez",
      "est-ce que je peux",
      "trésorerie",
      "en banque",
    ],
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
    gerant: true,
    text: "ALTAIR garde l'heure exacte du pointage : il ne bloque pas une arrivée en avance et n'arrondit pas. Vous décidez des heures à payer au moment de les valider.",
    guide: "corriger-un-pointage",
  },
  {
    words: ["restes à emporter", "emporter ses restes", "restes d'un client", "doggy bag", "emporter les restes"],
    unless: ["chez moi", "à la maison"],
    text: "Un client peut demander à emporter ses restes : donnez-lui une boîte réutilisable ou recyclable. C'est obligatoire depuis 2021, sauf pour une formule à volonté.",
  },
  {
    words: ["dollars", "en dollars", "livres sterling", "monnaie étrangère", "devise étrangère"],
    text: "Vous pouvez refuser une monnaie étrangère : proposez la carte. ALTAIR compte seulement en euros.",
  },
  {
    // Service-Public, démission du salarié : préavis non fait. Tour 208.
    words: [],
    gerant: true,
    when: (asked) => / (?:parti|partie|quitte|demissionne|s en va) .*\bsan .*\bpreavi /.test(asked),
    text: "Vous ne payez pas les jours de préavis non faits, et vous pouvez demander au conseil de prud'hommes une somme égale à ces jours. Remettez-lui quand même son certificat de travail, son solde et son attestation. Des clés gardées ? Réclamez-les par lettre recommandée. Notez son départ dans sa fiche.",
    guide: "enregistrer-un-depart",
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
    unless: [
      "démission",
      "démissionné",
      "démissionne",
      "démissionner",
      "licencier",
      "licencié",
      "virer",
      "viré",
      "arrêt de travail",
      "malade",
      "m'a envoyé",
      "ne veut plus",
      "veut plus",
      "ne plus recevoir",
      "désinscrire",
      "réparateur",
      "dépanneur",
      "fournisseur",
    ],
    text: "ALTAIR n'envoie pas de SMS. Pour vos clients, utilisez l'e-mail, ou préparez une « Version SMS » dans une newsletter pour votre outil d'envoi. Pour l'équipe, il y a les notifications.",
  },
  {
    words: ["devise", "dollar", "franc suisse", "changer de monnaie"],
    unless: ["facture", "fournisseur", "virement", "client", "pourboire", "caisse", "avis"],
    text: "ALTAIR compte en euros, avec les formats français. Il n'y a pas d'autre monnaie à choisir.",
  },
  {
    words: ["fuseau horaire", "changer l'heure d'altair", "heure d'altair"],
    text: "ALTAIR est à l'heure de Paris, été comme hiver : pointages, relevés, rappels et rapports. Il n'y a rien à régler.",
  },
  {
    words: ["papier à en-tête", "logo sur les documents", "logo sur mes documents", "logo sur les contrats"],
    // Marquer soi-même un PDF est possible : le guide d'ALTAIR PDF répond.
    unless: ["filigrane", "altair pdf", "tampon"],
    text: "Vos contrats et vos bons de commande portent le nom et l'adresse de votre société, repris de vos réglages. Votre logo s'ajoute seulement sur la carte d'avis Google.",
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
    unless: [
      "avis",
      "commentaire",
      "xiaohongshu",
      "chinois",
      "touriste",
      "touristes",
      "client",
      "cliente",
      "clients",
      "facture",
      "recette",
      "plat",
      "carte",
      "menu",
      "fournisseur",
      "contrat",
      "pdf",
      "le droit de parler",
      "parler arabe au travail",
      "parler arabe en cuisine",
    ],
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
    when: (asked) => / urssaf (?:.* )?combien |combien .*(?:dois?|payer|verser) .*urssaf /.test(asked),
    words: ["combien d'urssaf"],
    unless: ["contrôle", "règle", "banque", "combien de fois"],
    gerant: true,
    text: "ALTAIR ne calcule pas ce que vous devez à l'URSSAF. Le montant exact est sur votre compte urssaf.fr ou chez votre comptable.",
  },
  {
    words: ["volé dans la caisse", "vole dans la caisse", "volé de l'argent", "vol dans la caisse", "volé la caisse"],
    gerant: true,
    text: "N'accusez personne sans preuve et ne fouillez personne. Notez la date, la somme et les témoins, et gardez les images. Vous pouvez porter plainte à la police ou à la gendarmerie. Avant toute sanction, demandez conseil à un avocat.",
  },
  {
    words: [
      "je suis épuisé",
      "je suis épuisée",
      "burn out",
      "je craque",
      "je dors plus",
      "je ne dors plus",
      "seul pour tout faire",
      "je suis à bout",
    ],
    when: cannotGoOn,
    unless: ["fournisseur", "logiciel", "altair", "bruit", "salarié", "voisin"],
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
      "espèces à la banque",
      "liquide à la banque",
      "tiroir caisse",
    ],
    unless: ["papier", "ventes", "relier", "chiffre"],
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
      "après un incendie",
      "après l'incendie",
      "incendie que faire après",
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
    unless: [
      "fermée",
      "pleine",
      "percé",
      "fuit",
      "fument",
      "fume",
      "contrat",
      "nettoyage",
      "nettoyer",
      "checklist",
      "liste de contrôle",
      "à la poubelle",
      "en poubelle",
      "perdu",
    ],
    text: "Le tri des biodéchets est obligatoire depuis 2024. ALTAIR n'organise pas la collecte : gardez le contrat du collecteur dans vos papiers, un contrôleur peut le demander.",
    guide: "ranger-les-papiers-du-restaurant",
  },
  {
    words: ["caméra", "caméra de surveillance", "vidéosurveillance", "vidéoprotection"],
    unless: ["photo", "scanner", "qr", "code", "scan", "pas de caméra", "tablette", "téléphone", "borne"],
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
    when: (asked) =>
      /^ (?:je me suis? trompee?|je me sui trompee?|j ai fait une (?:erreur|betise)|j ai (?:tout )?(?:efface|supprime)(?: par erreur)?|je veux? tout recommencer) $/.test(
        asked,
      ),
    words: ["revenir en arrière", "annuler ce que je viens", "annuler ma dernière action", "bouton annuler", "ctrl z"],
    text: "Dans le planning, « Annuler », en haut, défait la dernière action. Ailleurs, il n'y a pas de bouton pour défaire : rouvrez la page, beaucoup de lignes s'y corrigent, s'annulent ou se remettent. Le journal dit ce qui a changé.",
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
    unless: ["combien", "montant", "alcool", "ce mois", "du mois", "touche l'argent"],
    text: "ALTAIR n'encaisse pas les titres-restaurant et ne les donne pas aux salariés. Pour les accepter, demandez l'affiliation chez Edenred, Pluxee ou Swile : leurs liens sont dans Référencement.",
  },
  {
    words: [
      "texte trop petit",
      "c'est trop petit",
      "lettres trop petites",
      "lettres sont trop petites",
      "écriture est trop petite",
      "texte est trop petit",
      "je n'arrive pas à lire",
      "écrit trop petit",
      "agrandir le texte",
      "agrandir les lettres",
      "taille du texte",
      "écrire plus gros",
      "écriture plus grosse",
      "je vois mal",
      "je vois pas bien",
      "je ne vois pas bien",
      "écran est trop petit",
    ],
    text: "Sur téléphone, agrandissez le texte dans les réglages du téléphone : ALTAIR suit. Sur ordinateur, appuyez sur Ctrl et + (Cmd et + sur Mac).",
  },
  {
    words: [
      "mon salaire de gérant",
      "salaire du gérant",
      "me payer un salaire",
      "me verser un salaire",
      "dividendes",
      "me verser des dividendes",
    ],
    gerant: true,
    text: "ALTAIR ne calcule pas votre rémunération : elle dépend de votre société et de vos cotisations, votre cabinet la fixe avec vous. Pour savoir si l'argent est là, regardez le résultat du mois et la trésorerie.",
    guide: "suivre-la-tresorerie",
  },
  {
    words: ["subvention", "subventions", "crédit d'impôt", "aide de l'état", "aides de l'état"],
    unless: ["noter", "banque", "opération"],
    gerant: true,
    text: "ALTAIR ne cherche pas les aides à votre place. Demandez à votre cabinet et à votre chambre de commerce : elles connaissent celles de votre ville. Une aide se demande souvent avant de payer les travaux.",
  },
  {
    // Code du travail L3131-1, comme la réponse donnée au salarié.
    words: ["repos entre deux services", "repos entre deux journées"],
    when: restOverNight,
    unless: ["ans", "apprenti", "mineur", "coupure", "pause"],
    gerant: true,
    text: "La loi donne au moins 11 heures de repos entre la fin d'une journée et le début de la suivante, et 12 heures à 16 ou 17 ans. Quelques cas permettent moins, avec du repos en plus ensuite. Le planning vous alerte quand c'est trop court.",
    guide: "verifier-les-durees-de-travail",
  },
  {
    words: ["taxe de séjour"],
    text: "La taxe de séjour concerne les hôtels et les locations, pas la restauration. Vous louez aussi des chambres ? Demandez à votre mairie : ALTAIR ne la calcule pas.",
  },
  {
    // Tour 171 : questions du gérant restées sans réponse juste.
    words: [
      "fusionner deux fiches salarié",
      "deux fiches salarié",
      "deux fiches pour le même salarié",
      "salarié en double",
    ],
    gerant: true,
    text: "ALTAIR ne réunit pas deux fiches d'un salarié. Gardez celle qui porte le contrat et les heures. L'autre est vide ? Supprimez-la. Elle contient déjà des heures ou des papiers ? Enregistrez son départ, avec la bonne date.",
    guide: "supprimer-une-fiche-salarie",
  },
  {
    words: [
      "anniversaire des salariés",
      "anniversaires des salariés",
      "anniversaire de l'équipe",
      "liste des anniversaires",
    ],
    unless: ["client", "cliente", "clients"],
    text: "ALTAIR ne rappelle pas les anniversaires de l'équipe. La date de naissance se lit sur la fiche de chaque salarié. Pour les clients, elle se note sur leur fiche.",
  },
  {
    words: ["wifi pour les clients", "wifi client", "wifi des clients"],
    text: "ALTAIR ne gère pas le wifi de la salle. Demandez à votre fournisseur Internet un réseau « invité » : les clients naviguent, sans jamais voir votre caisse ni vos tablettes.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:cheque|carte|bon) cadeau /.test(asked) && / (?:salarie|equipe|employe|personnel) /.test(asked),
    gerant: true,
    text: "Cela ne s'achète pas dans ALTAIR. Un petit cadeau à l'équipe est en général sans cotisations sous un plafond fixé chaque année : demandez-le à votre cabinet avant d'acheter. Notez ensuite la dépense.",
  },
  {
    words: ["j'ai deux comptes", "deux comptes altair", "réunir mes deux comptes"],
    unless: ["banque", "bancaire", "bancaires"],
    text: "ALTAIR ne réunit pas deux comptes. Choisissez l'e-mail à garder et faites-le inviter dans chaque restaurant : un seul compte les ouvre tous. Vérifiez que tout est là, puis retirez l'autre accès.",
    guide: "inviter-un-collegue",
  },
  {
    words: ["bon cadeau", "carte cadeau", "chèque cadeau"],
    text: "ALTAIR ne vend pas de bons cadeaux. Notez-les dans votre caisse.",
  },
  {
    words: ["note de frais"],
    unless: ["justificatif", "client", "cliente", "facture"],
    text: "ALTAIR n'a pas de notes de frais. Envoyez les tickets à votre comptable ou dans Pennylane.",
  },
  {
    words: ["entretien annuel", "entretien professionnel", "entretien individuel"],
    unless: [
      "clim",
      "climatisation",
      "hotte",
      "chaudière",
      "four",
      "frigo",
      "machine",
      "matériel",
      "équipement",
      "appareil",
      "extracteur",
    ],
    text: "Les entretiens annuels ne se font pas dans ALTAIR. Rangez le compte rendu dans les documents du salarié.",
  },
  {
    words: [
      "prix d'altair",
      "coûte altair",
      "prix altair",
      "prix du logiciel",
      ...(offerShown()
        ? []
        : [
            "abonnement altair",
            "abonnement à altair",
            "payer altair",
            "facture altair",
            "altair c'est gratuit",
            "carte bancaire altair",
            "prélèvement altair",
            "période gratuite",
            "combien de temps c'est gratuit",
            "mandat sepa",
            "altair est gratuit",
            "altair gratuit",
            "altair est payant",
            "altair c'est payant",
            "altair payant",
          ]),
    ],
    ...(offerShown()
      ? {
          guide: "voir-le-prix-daltair",
          text: "L'abonnement, la période gratuite et vos factures ALTAIR se voient sur le site, depuis un navigateur, dans Réglages › Abonnement. Seul le propriétaire du compte ouvre cette page. Une question ? Écrivez à l'équipe depuis la page « Écrire à ALTAIR ».",
        }
      : {
          text: "ALTAIR ne facture rien aujourd'hui et ne demande aucun moyen de paiement. Un prix vous serait annoncé au moins 30 jours à l'avance.",
        }),
  },
  // Tour 161 : les « pourquoi ? » du gérant. Chaque cause a été relue dans l'application.
  {
    words: ["bouton est gris", "bouton reste gris", "bouton grisé", "boutons sont gris"],
    unless: ["google", "réserver", "réservation"],
    text: "Un bouton gris attend quelque chose : une case vide (cherchez l'étoile rouge), une ligne à cocher ou une signature. Tout est rempli ? Posez le doigt dessus, ou demandez si vous avez le droit de faire ce geste.",
    guide: "demander-un-acces",
  },
  {
    // `sessionTtlMs` (services/core/auth.ts) : 12 heures dans un navigateur, 30 jours glissants dans une application.
    words: ["dois me reconnecter", "me déconnecte tout", "déconnecté tout le temps", "retaper mon mot de passe"],
    text: "Dans un navigateur, ALTAIR vous demande de vous reconnecter au bout de quelques heures. Dans une application ALTAIR, vous restez connecté plusieurs semaines. Installez-la depuis l'App Store ou Google Play.",
    guide: "installer-les-applications",
  },
  {
    words: [
      "altair est lent",
      "altair rame",
      "site rame",
      "appli rame",
      "site est lent",
      "c'est lent",
      "page met du temps",
      "appli est lente",
      "charge longtemps",
      "met longtemps à charger",
    ],
    unless: ["tablette", "service", "cuisine", "serveur", "livraison", "fournisseur"],
    text: "Regardez d'abord votre réseau : essayez en 4G, sans le Wi-Fi. Fermez les autres onglets, puis rechargez la page. Toujours lent sur la même page ? Écrivez à ALTAIR en disant laquelle.",
    guide: "demander-de-laide",
  },
  {
    words: [
      "document est refusé",
      "fichier est refusé",
      "photo est refusée",
      "fichier trop lourd",
      "photo trop lourde",
    ],
    unless: ["google", "instagram", "facebook", "banque", "client", "salarié"],
    text: "Le message rouge dit pourquoi : le plus souvent, le fichier est trop lourd ou d'un format non lu. Déposez un PDF ou une photo. Trop lourd ? Allégez le PDF dans AltairPDF, ou reprenez la photo depuis l'application.",
    guide: "comprendre-un-message-derreur",
  },
  {
    // v0.3180 : l'e-mail corrigé fait repartir la confirmation.
    words: [],
    when: (asked) =>
      / recu (?:de |la |sa |leur )?confirmation /.test(asked) && / (?:client|cliente|reservation) /.test(asked),
    text: "La confirmation part par e-mail, seulement si vous l'avez demandée et si l'adresse est juste. Corrigez l'e-mail sur la réservation : elle part à la nouvelle adresse. Sinon, faites regarder dans les indésirables.",
    guide: "changer-ou-annuler-une-reservation",
  },
  {
    // Tour 178 : « bonjour », « aide moi », « je comprends rien » ne proposaient rien, ou l'ajout d'un salarié.
    words: [],
    when: lostNewcomer,
    text: "Dites ce que vous voulez faire, avec vos mots : « changer un horaire », « le frigo est en panne », « payer une facture ». Vous débutez ? Suivez ce guide. Vous préférez écrire à quelqu'un ? L'équipe ALTAIR vous répond.",
    guide: "bien-demarrer",
    gerant: true,
  },
  {
    words: [
      "faire quoi aujourd'hui",
      "à faire aujourd'hui",
      "qu'est-ce qui est urgent",
      "qu'est-ce qui presse",
      "faire en priorité",
      "je suis débordé",
      "je suis débordée",
      "je sais plus où donner de la tête",
    ],
    unless: ["commande", "commander", "plat", "cuisine"],
    when: (asked) =>
      /^ (?:qu est ce qui|quoi|qui) est (?:en retard|urgent) $|^ est ce que tout est (?:bon|ok|en ordre) $/.test(asked),
    text: "Ouvrez l'accueil : « À faire » range les tâches de vos modules, les plus importantes en premier. Touchez une ligne pour ouvrir la bonne page. La liste est vide ? Rien ne presse dans ALTAIR.",
    guide: "bien-demarrer",
    gerant: true,
  },
  {
    // Tour 180 : questions courtes d'un débutant.
    words: [],
    when: (asked) =>
      /^ (?:(?:la |ma |cette )?page (?:est )?(?:toute )?vide|c est (?:tout )?vide|il (?:n y |y )?a rien(?: sur la page| a l ecran)?|je (?:ne )?voi(?:s)? rien) $/.test(
        asked,
      ),
    text: "Une page vide attend souvent une première saisie : cherchez le bouton pour ajouter. Vérifiez aussi le restaurant et la période choisis en haut.",
    guide: "bien-demarrer",
    gerant: true,
  },
  {
    words: ["est-ce que c'est enregistré", "c'est bien enregistré", "bien été enregistré", "c'est enregistré ou pas"],
    text: "Après le bouton « Enregistrer », rechargez la page : si votre saisie est là, elle est gardée. Un message rouge ? Rien n'est gardé, corrigez la case qu'il cite, puis recommencez.",
    guide: "comprendre-un-message-derreur",
    gerant: true,
  },
  {
    words: ["obligatoire le haccp", "haccp obligatoire", "haccp est obligatoire", "obligé de faire le haccp"],
    unless: ["formation", "affiche", "affichage"],
    text: "Oui, pour tout restaurant : la loi européenne demande de maîtriser l'hygiène et de pouvoir le prouver. Commencez par les températures, le nettoyage et les dates. Un contrôleur peut demander ces relevés.",
    guide: "preparer-un-controle-dhygiene",
    gerant: true,
  },
  {
    words: [
      "traduire la facture",
      "traduire une facture",
      "traduire un contrat",
      "traduire le contrat",
      "traduire un document",
      "traduire un pdf",
      "traduire la carte",
      "traduire le menu",
      "menu en anglais",
      "carte en anglais",
      "menu en chinois",
      "carte en chinois",
      "menu en espagnol",
    ],
    text: "ALTAIR ne traduit pas les papiers ni la carte. Copiez le texte dans un traducteur gratuit, puis faites relire ce qui engage le restaurant : un contrat, un prix, un allergène.",
  },
  // Tour 181 : imprévus de la salle.
  {
    words: [],
    when: (asked) => / (?:trouve|ramass\w*|laisse|jeter|traine|y a) (?:\w+ ){0,4}(?:seringue|aiguille) /.test(asked),
    text: "Jamais à main nue. Éloignez tout le monde, prenez-la avec une pince et des gants, puis posez-la dans une bouteille en plastique dur. Demandez à la mairie où la déposer. Piqûre ? Appelez le 15.",
    gerant: true,
  },
  {
    words: ["client fume", "clients fument", "quelqu'un fume", "fume dans les toilettes", "fume en salle"],
    unless: ["terrasse", "friteuse", "four", "électronique", "cigarette électronique"],
    text: "Demandez-lui calmement d'aller dehors : fumer est interdit dans le restaurant. Il refuse ? Vous pouvez arrêter de le servir. Gardez l'affiche d'interdiction bien visible à l'entrée.",
    guide: "imprimer-laffichage-obligatoire",
    gerant: true,
  },
  {
    words: ["peur d'un client", "client me fait peur", "client fait peur", "client me suit"],
    text: "Ne restez pas seul avec cette personne : appelez un collègue et gardez de la distance. Vous vous sentez en danger ? Appelez le 17 tout de suite. Notez ensuite l'heure et ce qui s'est passé.",
  },
  {
    words: ["coups de fil malveillants", "appels malveillants", "appels anonymes", "appelle sans arrêt", "canulars"],
    unless: ["fournisseur", "démarchage"],
    text: "Ne discutez pas et raccrochez. Notez chaque appel : date, heure, numéro et mots dits. Bloquez le numéro sur le téléphone. Cela continue ou on vous menace ? Portez plainte avec ces notes ; en danger, appelez le 17.",
    gerant: true,
  },
  {
    words: [
      "filme mon restaurant",
      "filme le restaurant",
      "filme la salle",
      "filme les clients",
      "filme mes salariés",
      "client filme",
      "nous filme",
    ],
    text: "Demandez-lui calmement d'arrêter : chez vous, vous pouvez refuser qu'on filme, surtout les clients et l'équipe. Ne prenez jamais son téléphone. Une vidéo est déjà en ligne ? Demandez son retrait au site.",
    gerant: true,
  },
  {
    words: ["police est là", "gendarmes sont là", "police arrive", "police veut entrer", "gendarmerie est là"],
    text: "Restez calme et accueillez-les à l'écart de la salle. Demandez la raison de leur venue et prévenez le gérant. Gardez les papiers du restaurant prêts, et notez leurs noms et ce qu'ils emportent.",
    guide: "ranger-les-papiers-du-restaurant",
    gerant: true,
  },
  {
    words: ["journaliste", "interview", "la télé veut", "la presse veut"],
    text: "Rien ne vous oblige à répondre. Demandez le nom du média, le sujet et la date de parution, puis rappelez. Une seule personne parle pour le restaurant. Pas de réponse à chaud sur un incident.",
    gerant: true,
  },
  {
    words: [
      "il neige",
      "tempête de neige",
      "verglas",
      "grève des transports",
      "grève des trains",
      "pas de transport ce soir",
    ],
    unless: ["navigo", "remboursement"],
    text: "Appelez l'équipe pour savoir qui peut venir, puis réduisez la carte ou les heures. Prévenez les clients qui ont réservé et corrigez vos horaires sur Google. Un retard dû à la route n'est pas une faute.",
    guide: "voir-qui-travaille",
    gerant: true,
  },
  {
    words: ["manifestation devant", "manifestation dans la rue", "casseurs"],
    text: "Rentrez la terrasse, fermez la porte et éloignez les clients des vitres. En danger, appelez le 17. Des dégâts ? Prenez des photos, portez plainte, et prévenez l'assurance dans les 5 jours.",
    gerant: true,
  },
  {
    words: [
      "données en sécurité",
      "données sont en sécurité",
      "données sont protégées",
      "données protégées",
      "altair est sécurisé",
      "pirater altair",
    ],
    text: "Vos données sont séparées de celles des autres restaurants, et la connexion est chiffrée. Dans l'équipe, chacun voit ce que son accès permet. Donnez un compte à chaque personne, et ne prêtez jamais votre mot de passe.",
    guide: "changer-les-acces-dun-collegue",
    gerant: true,
  },
  {
    words: [
      "lire à voix haute",
      "lit à voix haute",
      "lecteur d'écran",
      "voiceover",
      "talkback",
      "malvoyant",
      "malvoyante",
      "aveugle",
    ],
    unless: ["client", "cliente", "clients", "chien"],
    text: "Votre appareil peut lire ALTAIR à voix haute : VoiceOver sur iPhone, TalkBack sur Android. Cherchez « Accessibilité » dans les réglages du téléphone. Sur ordinateur, Edge lit aussi la page.",
  },
  {
    words: ["sert altair", "c'est quoi altair", "fait altair"],
    text: "ALTAIR réunit la gestion du restaurant au même endroit : hygiène, planning, achats, papiers et chiffres. Vous ne voyez que les modules ouverts pour vous. Commencez par « Bien démarrer ».",
    guide: "bien-demarrer",
  },
  {
    words: ["mode sombre", "mode nuit", "écran noir et blanc"],
    text: "ALTAIR s'affiche toujours sur fond clair, sans mode sombre.",
  },
  ...JE_PEUX_GERANT,
  ...IL_FAUT_GERANT,
];
/** Questions d'un salarié qui se règlent avec son responsable : l'aide de Mon espace le dit tout de suite. */
export const SALARIE_ANSWERS: readonly Answer[] = [
  ...MES_GRAVES,
  ...MES_QUOTIDIENNES,
  // Nouveautés 0.3462 (tour 247) : l'écran « Absences » rend les jours une fois l'arrêt posé.
  {
    words: [],
    when: (asked) =>
      / (?:malade|arret maladie|blesse|blessee) .*(?:pendant|en|dan|sur) (?:me |mes |plein )?(?:conge|vacance)s? /.test(
        asked,
      ) || / (?:pendant|en|dan) (?:mes |plein )?(?:conge|vacance)s? .*(?:malade|arret maladie) /.test(asked),
    text: "Voyez un médecin et envoyez l'arrêt depuis « Documents », avec ses dates. Une fois l'arrêt posé au planning, les jours de congés payés qu'il recouvre reviennent à votre solde.",
    guide: "envoyer-mon-arret-maladie",
  },
  {
    words: [],
    when: (asked) =>
      / (?:etudiant|etudiante|titre de sejour|964|visa) /.test(asked) &&
      / (?:heure|combien|travailler|964) /.test(asked),
    unless: ["renouveler", "expire", "périmé"],
    text: "Avec un titre étudiant, 964 heures par an en général, tous employeurs compris. « Mes heures » montre celles faites ici depuis le début de l'année de votre titre. Vous approchez ? Parlez-en à votre responsable.",
    guide: "voir-mes-heures",
  },
  // Tour 236 : la détresse passe avant tout, et ne renvoie jamais au seul responsable.
  {
    words: [],
    when: (asked) =>
      / je (?:me sen\w* |sui |suis? )?(?:tre |vraiment |si )?(?:triste|deprime\w*|perdu moralement|mal dan ma peau) /.test(
        asked,
      ) && !/ (?:client|avis?|plat) /.test(asked),
    unless: ["trésorerie"],
    text: "Ne restez pas seul avec ça : parlez-en à un proche, à votre médecin, ou demandez une visite à la médecine du travail (numéro dans « Affichage du restaurant »). Des idées noires ? Appelez le 3114, gratuit, jour et nuit.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:voi[st]?|vu|montre\w*|affiche\w*) .*(?:heure|planning|fiche|paie|papier|contrat|compte) d (?:un|une) (?:autre|collegue)/.test(
        asked,
      ),
    text: "Vous êtes sans doute sur le compte de quelqu'un d'autre. En bas de « Mon compte », déconnectez-vous, puis entrez votre e-mail ou identifiant. Toujours pareil ? Prévenez votre responsable tout de suite et ne touchez à rien.",
    guide: "me-deconnecter",
  },
  // Tour 232 : l'arrivée oubliée recevait la réponse du départ oublié.
  {
    words: [],
    when: (asked) =>
      / oublie (?:de |d )?(?:pointer|badger)/.test(asked) &&
      / (?:arriva\w*|arrive\w*|matin|debut|commenca\w*) /.test(asked) &&
      !/ (?:depart|partir|partant|sortant|sortie|fin|quitta\w*|reparti\w*) /.test(asked),
    text: "Encore au travail ? Touchez « Arrivée » maintenant, puis dites à votre responsable l'heure exacte où vous avez commencé : lui seul peut la corriger. Votre journée est finie ? Donnez-lui les deux heures.",
    guide: "voir-mes-heures",
  },
  {
    words: [],
    when: (asked) =>
      / (?:difference|pareil|c est quoi|veu\w* dire) /.test(asked) &&
      / pointe(?:e|es)? /.test(asked) &&
      / valide(?:e|es)? /.test(asked),
    text: "Pointé, c'est l'heure où vous avez touché la pointeuse. Validé, c'est l'heure que votre responsable a acceptée : c'est elle qui part en paie. Les deux sont différentes ? Montrez-lui « Mes heures ».",
    guide: "voir-mes-heures",
  },
  {
    words: [],
    when: (asked) =>
      / (?:iban|rib) .*(?:change|modifie|retire|ajoute)/.test(asked) &&
      / (?:ete|alerte|notification|message|mail|qui) /.test(asked) &&
      !/ fiche salarie /.test(asked),
    text: "C'est le compte où votre salaire est versé. Vous l'aviez demandé ? Il n'y a rien à faire. Sinon, prévenez tout de suite votre responsable, avant la prochaine paie, et changez votre mot de passe.",
    guide: "changer-mon-mot-de-passe",
  },
  // Tour 227 : le salarié suit ses heures, d'après les notes 0.3346, 0.3365 et 0.3378.
  {
    words: [],
    when: (asked) =>
      / (?:moin d heure|heure (?:(?:ont|sont) )?(?:ete )?(?:en moin|reduite|baisse\w*|enlevee|retiree|coupee)|(?:enleve|retire|vole|mange|reduit)\w* (?:de |me |mes |de mes )?heure)/.test(
        asked,
      ) &&
      / (?:valide\w*|responsable|patron|chef|pointe\w*|pointage|pourquoi|ete|a|ont|m) /.test(asked) &&
      !/ (?:veu\w*|voudrai\w*|contrat|planning|demander|faire) /.test(asked),
    text: "Votre responsable valide les heures qui partent en paie. Dans Mes heures, regardez ce jour : un départ oublié ou une pause peut l'expliquer. Toujours faux ? Montrez-lui la page avant la fin du mois.",
    guide: "voir-mes-heures",
  },
  {
    words: [],
    when: (asked) =>
      / (?:note|mi|marque|compte|constate)\w* .*absent/.test(asked) &&
      / (?:etai|j ai travaille|suis? venu\w*|sui venu\w*|la) /.test(asked),
    text: "Dites-le tout de suite à votre responsable, avec votre heure d'arrivée et de départ : il peut corriger ce jour. Tant que l'absence est notée, ces heures ne sont pas comptées pour la paie. Un collègue présent peut confirmer.",
    guide: "voir-mes-heures",
  },
  {
    words: [],
    when: (asked) =>
      / (?:borne|pointeuse|telephone|page|bouton) .*(?:depart|partir|pause)/.test(asked) &&
      / (?:arrive|commence|reprend\w*|debut\w*) /.test(asked) &&
      !/ (?:marche|panne|fonctionne|eteinte?) /.test(asked),
    text: "Votre dernier départ n'a pas été pointé, alors ALTAIR croit que vous êtes encore là. Touchez « Arrivée » si le bouton est proposé, puis dites l'heure oubliée dans Mes heures. Il manque ? Prévenez votre responsable.",
    guide: "voir-mes-heures",
  },
  {
    words: [],
    when: (asked) =>
      / horaire .*(?:change|modifie|pas pareil)/.test(asked) &&
      !/ (?:veu\w*|peu\w*|comment|demander|contrat|droit|refuser|tout le temp) /.test(asked),
    text: "Mon planning montre toujours les derniers horaires publiés : fiez-vous à lui, pas à une ancienne photo. Un changement pour aujourd'hui vous est annoncé en quelques minutes, si vos notifications sont activées.",
    guide: "voir-mon-planning",
  },
  {
    words: ["smic augmente", "smic en janvier", "nouveau smic", "augmentation du smic"],
    text: "Le SMIC a augmenté le 1er décembre 2026, et n'a pas changé le 1er janvier 2027. Le taux de l'heure est écrit sur votre fiche de paie : comparez-le avec le montant officiel. Il est plus bas ? Montrez-le à votre responsable.",
    guide: "trouver-ma-fiche-de-paie",
  },
  {
    words: [
      "droit à des tickets resto",
      "droit aux tickets resto",
      "droit à des titres-restaurant",
      "pas de tickets resto",
    ],
    text: "Votre employeur n'est pas obligé d'en donner. Dans un restaurant, il doit en général vous nourrir pendant le service ou vous verser une indemnité de repas : regardez votre fiche de paie, ou demandez-lui.",
  },
  {
    words: [],
    when: (asked) => /\bconge\b.*\b(perdu|perdue|perd|perdre)\b|\b(perdre|perd)\b.*\bconge\b/.test(asked),
    text: "Les congés se comptent du 1er juin au 31 mai, pas de janvier à décembre. Dans Absences, « Reste de l'an dernier (N-1) » montre ceux à prendre d'abord. Demandez-les avant fin mai. Vous étiez malade ou on vous les a refusés ? Parlez-en à votre responsable.",
    guide: "demander-une-absence",
  },
  {
    words: [
      "nouveau congé de naissance",
      "congé supplémentaire de naissance",
      "congé supplémentaire naissance",
      "deux mois de congé de naissance",
    ],
    text: "Depuis juillet 2026, chaque parent peut prendre 1 ou 2 mois après le congé de maternité ou de paternité, dans les 9 mois de la naissance. La Sécurité sociale en paie une partie. Prévenez votre employeur un mois avant, par lettre recommandée ou remise contre reçu : ALTAIR ne remplace pas cette lettre.",
    guide: "envoyer-un-papier-a-mon-responsable",
  },
  {
    words: [
      "congé de naissance",
      "congé paternité",
      "congé de paternité",
      "ma femme accouche",
      "ma femme va accoucher",
      "ma compagne accouche",
      "je vais être papa",
      "je deviens papa",
    ],
    text: "D'abord 3 jours ouvrables payés par votre employeur, puis 25 jours payés par la Sécurité sociale, week-ends compris. Les 4 premiers se prennent tout de suite après. Prévenez un mois avant, par écrit. Pour les 3 jours, choisissez « Évènement familial » dans Absences. Il existe aussi un congé supplémentaire de naissance.",
    guide: "demander-une-absence",
  },
  {
    words: [
      "mon arrêt dure combien",
      "durée maximale d'un arrêt",
      "mon arrêt peut durer",
      "prolonger mon arrêt",
      "arrêt prolongé",
    ],
    text: "Le médecin décide. Depuis septembre 2026, un premier arrêt dure 31 jours au plus, puis chaque prolongation 62 jours au plus. Revoyez un médecin avant la date de fin, et envoyez le nouveau papier à votre responsable.",
    guide: "envoyer-mon-arret-maladie",
  },
  {
    words: [
      "heures du bulletin",
      "heures de mon bulletin",
      "semaines comptées",
      "compte pas tout le mois",
      "pas tout le mois sur ma paie",
    ],
    text: "La paie compte des semaines entières, pas les jours du mois : la fin du mois peut passer sur la paie suivante. « Mes heures » dit quelles semaines sont comptées, avec leur total. Il manque encore des heures ? Montrez cette page à votre responsable.",
    guide: "voir-mes-heures",
  },
  {
    words: [
      "contrat change au milieu",
      "contrat change en cours",
      "commence mon nouveau contrat",
      "avenant commence",
      "mon nouveau contrat commence",
    ],
    text: "La page « Moi » dit la date et votre nouvelle durée. Si le contrat change en cours de mois, « Mes heures » montre les deux durées, par exemple 24 h puis 35 h par semaine.",
    guide: "voir-mon-contrat",
  },
  {
    words: [],
    when: (asked) =>
      /\b(change (?:d equipe|de poste)|de la cuisine a la salle|de la salle a la cuisine)\b.*\b(horaire|planning)/.test(
        asked,
      ),
    text: "Les horaires déjà publiés pour votre ancienne équipe restent visibles. Ceux de la nouvelle arrivent dès que votre responsable publie la semaine. Rien ne s'affiche ? Demandez-lui si elle est publiée.",
    guide: "voir-mon-planning",
  },
  {
    words: ["passe mon permis", "passer mon permis", "examen du permis", "examen de conduite"],
    text: "La loi ne prévoit pas de jour payé pour le permis. Demandez une absence dès que vous avez la date : votre responsable peut accepter, changer votre horaire ou vous donner un repos ce jour-là. En apprentissage, demandez aussi à votre école.",
    guide: "demander-une-absence",
  },
  {
    words: [
      "convoqué au tribunal",
      "convoquée au tribunal",
      "convoqué par la police",
      "convoquée par la police",
      "juré",
      "témoin au tribunal",
      "convocation au tribunal",
    ],
    text: "Montrez la convocation à votre responsable dès que vous la recevez, et gardez une copie. Vous devez y aller, et il doit en tenir compte. Demandez une absence pour ce jour. Le tribunal peut vous remettre un papier de présence.",
    guide: "demander-une-absence",
  },
  {
    words: ["prénom sur la tablette", "nom sur la tablette", "pas dans la liste de la tablette"],
    text: "Sur la tablette d'hygiène, touchez votre prénom avant de noter quoi que ce soit. Il n'y est pas ? Demandez à votre responsable de vous ajouter. Ne prenez pas le prénom d'un collègue : le relevé porterait son nom.",
  },
  {
    words: ["trop d'impôts", "impôt sur ma paie", "impôts sur ma paie", "prélèvement à la source", "taux d'imposition"],
    text: "Le taux vient des impôts, pas de votre restaurant. Pour le changer, allez sur impots.gouv.fr, « Gérer mon prélèvement à la source ». Votre responsable ne connaît que le taux, et ne peut pas le modifier.",
    guide: "trouver-ma-fiche-de-paie",
  },
  {
    words: [
      "caméra au travail",
      "caméras au travail",
      "caméra en cuisine",
      "caméra dans la cuisine",
      "filme en cuisine",
      "filmé au travail",
      "caméra dans les vestiaires",
      "patron me filme",
      "chef me filme",
    ],
    text: "Votre employeur doit vous prévenir avant d'installer une caméra, et ne peut pas filmer un poste en continu. Jamais dans les toilettes, les vestiaires ou la salle de pause. Un doute ? Demandez-lui, ou écrivez à la CNIL.",
  },
  {
    words: ["voit ma photo", "vu ma photo", "photo de profil visible"],
    text: "Vous seul voyez votre photo de profil. Celle que la borne peut prendre quand vous pointez est vue par votre responsable, pour vérifier que c'est bien vous. Elle est effacée au bout de 31 jours.",
    guide: "changer-ma-photo-de-profil",
  },
  {
    words: ["aller aux toilettes", "pause toilettes", "pause pipi"],
    unless: ["client", "clients", "bouchée", "bouchées", "nettoyer", "sang", "coule", "fuite"],
    text: "Vous pouvez y aller : personne ne peut vous l'interdire. Prévenez un collègue pour qu'il surveille votre poste, coupez le feu ou posez le couteau, et lavez-vous les mains au retour. On vous le refuse ? Parlez-en à votre responsable, ou au médecin du travail.",
  },
  {
    words: [
      "fait froid en salle",
      "fait froid en cuisine",
      "fait trop froid",
      "j'ai froid au travail",
      "chauffage ne marche pas",
      "chauffage est en panne",
    ],
    unless: ["client", "clients", "fume", "brûle", "gaz", "congélateur", "frigo"],
    text: "Dites-le à votre responsable : l'employeur doit chauffer les lieux où l'on travaille. Mettez une couche sous votre tenue et fermez les portes. En chambre froide, prenez une veste et restez-y le moins longtemps possible.",
  },
  {
    words: ["pas de vestiaire", "pas de casier", "où je me change", "où me changer"],
    text: "Si votre travail demande une tenue, votre employeur doit prévoir un endroit pour vous changer et ranger vos affaires. Demandez-le à votre responsable. En attendant, ne laissez rien de valeur, et ne vous changez pas en cuisine.",
  },
  {
    words: ["dors pas", "dors mal", "peux plus dormir", "problème de sommeil", "insomnie"],
    text: "Parlez-en vite : à votre responsable pour l'horaire, et à votre médecin ou au médecin du travail pour le sommeil. Entre deux journées, vous avez droit à 11 heures de repos. Notez vos heures pendant deux semaines, cela aide à en parler.",
    guide: "voir-mes-heures",
  },
  {
    words: ["payé au smic", "payée au smic", "je suis au smic", "moins que le smic", "en dessous du smic"],
    unless: ["apprenti", "apprentissage", "combien"],
    text: "Personne ne peut être payé moins que le SMIC. La convention des restaurants fixe aussi un minimum selon votre niveau, écrit sur votre contrat. Vous avez plus d'expérience ou de tâches qu'au début ? Demandez un rendez-vous pour en parler.",
    guide: "voir-mon-contrat",
  },
  {
    words: ["veux pas signer", "refuse de signer", "obligé de signer", "obligée de signer"],
    unless: ["avertissement"],
    text: "Vous n'êtes pas obligé de signer sur le moment. Lisez tout, demandez une copie et dites ce qui ne va pas. Des heures fausses ? Faites-les corriger avant. Un contrat ? Prenez le temps de le faire lire par quelqu'un de confiance.",
    guide: "signer-un-document",
  },
  {
    words: ["acompte est accepté", "acompte accepté", "acompte pas reçu", "acompte pas arrivé", "pas reçu mon acompte"],
    unless: ["annulé"],
    text: "Accepté ne veut pas dire versé. Regardez sous votre demande : la date du versement s'affiche quand votre responsable l'a fait. Un virement met un à deux jours. Rien après trois jours ? Demandez-lui.",
    guide: "demander-un-acompte",
  },
  {
    words: [
      "renouveler mon cdd",
      "mon cdd est renouvelé",
      "prolonger mon cdd",
      "prolonger mon contrat",
      "cdd va être renouvelé",
    ],
    text: "Demandez-le à votre responsable avant la date de fin : c'est lui qui propose, par écrit, et vous êtes libre de dire non. Un CDD classique se renouvelle deux fois au plus. Le nouveau papier à signer arrive dans vos documents.",
    guide: "voir-mon-contrat",
  },
  {
    words: ["mal aux pieds", "pieds me font mal", "mal aux jambes", "jambes lourdes"],
    text: "Changez d'appui, faites quelques pas et asseyez-vous pendant la pause. Vos chaussures doivent être à votre taille et ne pas glisser : l'employeur fournit celles de sécurité. La douleur revient chaque jour ? Voyez le médecin du travail.",
  },
  {
    words: ["nettoyer la friteuse", "vider la friteuse", "changer l'huile de la friteuse"],
    unless: ["feu", "fume", "brûle", "brûlé"],
    text: "Jamais seul la première fois, et jamais chaud. Éteignez, débranchez, laissez refroidir l'huile plusieurs heures, puis suivez la fiche de l'appareil. Mettez des gants. L'huile va dans son bidon, jamais dans l'évier.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:quelle|combien de) (?:temperature|degre) (?:\w+ ){0,4}(?:poulet|volaille|dinde|canard|steak hache|viande hachee|burger) /.test(
        asked,
      ) || / (?:poulet|volaille|dinde|steak) (?:\w+ ){0,3}(?:pas assez cuit|encore rose|mal cuit) /.test(asked),
    unless: ["garder", "conserver", "stocker", "frigo", "congélateur", "réception", "livraison"],
    text: "La viande hachée et la volaille se cuisent à cœur : plus de rose, et un jus clair. Mesurez au milieu, sans toucher l'os, et suivez la température écrite dans votre cuisine. Un doute ? Remettez à cuire et demandez au chef.",
  },
  {
    words: [
      "dit que c'est froid",
      "plat est froid",
      "plat arrive froid",
      "dit que c'est trop cuit",
      "dit que c'est pas bon",
      "dit que ce n'est pas bon",
      "veut renvoyer son plat",
      "renvoie son plat",
    ],
    unless: ["livraison", "livré"],
    text: "Excusez-vous sans discuter, reprenez l'assiette et dites-le tout de suite en cuisine. Proposez de refaire le plat ou autre chose. Un geste, comme un dessert, se décide avec votre responsable. Revenez voir la table deux minutes après.",
  },
  {
    words: ["volé la caisse", "vole la caisse", "volé dans la caisse", "vole dans la caisse", "volé de l'argent"],
    unless: ["casier", "sac", "mon argent"],
    text: "Ne courez pas après la personne. Mettez-vous à l'abri, prévenez votre responsable et appelez le 17. Ne touchez pas à la caisse. Notez l'heure et ce que vous avez vu. Vous pensez à un collègue ? N'accusez personne : dites-le au responsable.",
  },
  {
    words: ["porter trois assiettes", "porter plusieurs assiettes", "porter un plateau", "porter le plateau"],
    text: "Commencez par deux, sans client. La première se tient entre le pouce et l'index, la deuxième glisse dessous, sur les doigts, la troisième se pose sur l'avant-bras. Une assiette brûlante se porte avec un linge sec. Demandez à un collègue de vous montrer.",
  },
  {
    words: [
      "client anglais",
      "client étranger",
      "clients étrangers",
      "client ne parle pas français",
      "client parle pas français",
      "client parle anglais",
      "clients anglais",
    ],
    unless: ["avis", "allergique", "allergie", "allergies"],
    text: "Souriez, parlez lentement et montrez la carte du doigt. L'application de traduction de votre téléphone aide. Pour une allergie, ne devinez jamais : « allergy ? » puis demandez en cuisine. Un collègue parle sa langue ? Appelez-le.",
  },
  {
    words: ["peur de faire une bêtise", "peur de me tromper", "peur de mal faire", "peur de casser quelque chose"],
    unless: ["dose", "doses", "produit", "allergène", "allergènes", "allergie"],
    text: "C'est normal au début. Dans ALTAIR, vous ne pouvez rien casser : vous voyez vos horaires et vos papiers, et votre responsable peut corriger le reste. En salle ou en cuisine, demandez avant de faire. Une erreur ? Dites-la tout de suite.",
  },
  {
    // Tour 192 : les fêtes, la météo et le froid.
    words: ["31 au soir", "31 décembre au soir", "soir du 31", "soir du réveillon"],
    unless: ["ouvert", "ouvre", "fermé"],
    text: "Aucune règle générale ne paie plus le soir du 31. Après minuit, c'est le 1er janvier, un jour férié : la convention peut donner un repos ou de la paie en plus. Demandez à votre responsable ce que votre restaurant a prévu.",
    guide: "voir-mes-heures",
  },
  {
    words: [
      "pas travailler le jour de l'an",
      "pas travailler le 1er janvier",
      "mon 1er janvier",
      "avoir le jour de l'an",
      "pas travailler à noël",
      "avoir noël",
      "pas travailler le 25 décembre",
      "repos le jour de l'an",
      "avoir le 31",
    ],
    unless: ["payé", "payée"],
    text: "Demandez-le le plus tôt possible : c'est votre responsable qui décide, et un restaurant peut ouvrir ces jours-là. Faites la demande dans ALTAIR et parlez-lui. Un collègue est prêt à prendre votre place ? Dites-le, cela aide.",
    guide: "demander-une-absence",
  },
  {
    words: [
      "il neige",
      "tempête de neige",
      "verglas",
      "route bloquée",
      "routes bloquées",
      "voiture est en panne",
      "voiture en panne",
      "voiture ne démarre pas",
      "scooter en panne",
      "vélo volé",
      "train est annulé",
      "train annulé",
      "plus de métro",
    ],
    unless: ["navigo", "remboursement", "client", "clients", "livreur"],
    text: "Appelez le restaurant tout de suite : on peut trouver un remplaçant ou décaler votre heure. Prévenez aussi dans ALTAIR, et gardez une preuve, comme une photo ou l'avis de la SNCF. Ne prenez pas de risque sur la route.",
    guide: "prevenir-dun-retard",
  },
  {
    words: ["compté absent", "comptée absente", "noté absent", "notée absente", "marqué absent", "marquée absente"],
    text: "Ouvrez « Mes heures » et regardez ce jour-là. Votre arrivée n'y est pas ? Dites à votre responsable l'heure où vous êtes arrivé et parti, et qui était avec vous : il peut corriger le pointage. Faites-le avant la fin du mois.",
    guide: "voir-mes-heures",
  },
  {
    words: ["pointage est en attente", "pointage en attente"],
    text: "Vous avez pointé sans réseau : votre responsable doit accepter ce pointage. L'heure gardée est celle où vous avez touché le bouton. Rien ne bouge après un jour ? Parlez-lui-en.",
    guide: "voir-mes-heures",
  },
  {
    words: ["6 jours d'affilée", "six jours d'affilée", "6 jours de suite", "six jours de suite"],
    text: "Six jours de travail dans la semaine, c'est le maximum prévu par la loi : il faut au moins un jour de repos. Vos heures comptent aussi, 48 par semaine au plus. Trop fatigué ? Montrez votre planning à votre responsable.",
    guide: "voir-mon-planning",
  },
  {
    words: [],
    when: (asked) =>
      / (?:frigo|frigidaire|chambre froide|timbre|vitrine) (?:\w+ ){0,4}(?:[5-9]|1\d|2\d) ?(?:degre|c $)/.test(asked),
    unless: ["congélateur"],
    text: "Un frigo se tient en général entre 0 et 4 °C. Fermez bien la porte, attendez dix minutes et relisez. C'est encore trop chaud ? Prévenez votre responsable tout de suite, et ne servez rien de ce frigo avant qu'il ait mesuré les produits.",
  },
  // Tour 191 : ce qui pèse à l'équipe, et la salle. Apprentissage : L6222-18 ; ticket : décret 2022-1565.
  {
    words: ["je pleure", "envie de pleurer", "je craque", "je me sens mal au travail"],
    unless: ["oignon"],
    text: "Sortez quelques minutes, buvez de l'eau, dites à un collègue que vous revenez. Ensuite parlez-en : à votre responsable, à un proche ou à votre médecin. Le médecin du travail peut vous recevoir, sans que votre patron sache pourquoi. Des idées noires ? Appelez le 3114.",
  },
  {
    words: [
      "disputé avec un collègue",
      "disputée avec un collègue",
      "dispute avec un collègue",
      "je m'entends pas avec",
      "fâché avec un collègue",
    ],
    text: "Pas devant les clients ni en plein service. Après, reparlez-en à deux, au calme : dites ce qui vous a gêné, sans reproche. Cela recommence ? Demandez à votre responsable de vous écouter tous les deux.",
  },
  {
    words: [
      "pires horaires",
      "jamais du week-end",
      "jamais de week-end",
      "toujours le soir",
      "toujours du soir",
      "horaires injustes",
      "planning est injuste",
    ],
    text: "Notez les plannings des dernières semaines, puis montrez-les à votre responsable, à un moment calme. Demandez une chose précise, par exemple un samedi sur quatre. Vous pouvez aussi écrire vos disponibilités ici.",
    guide: "donner-mes-disponibilites",
  },
  {
    words: [
      "tout seul en cuisine",
      "toute seule en cuisine",
      "seul en cuisine",
      "seule en cuisine",
      "toujours tout seul",
      "toujours toute seule",
    ],
    text: "Dites-le à votre responsable avec un exemple : le jour, le nombre de couverts, ce qui a pris du retard. Seul, gardez un téléphone près de vous et ne portez pas de charge lourde. Un danger ? Arrêtez et appelez-le.",
    guide: "voir-qui-travaille-avec-moi",
  },
  {
    words: ["trop fatigué", "trop fatiguée"],
    text: "Dites-le avant de prendre un couteau ou une friteuse : la fatigue blesse. Demandez votre pause. Vérifiez vos heures : 11 heures de repos entre deux journées, 48 heures par semaine au plus. Cela dure ? Voyez votre médecin.",
    guide: "voir-mes-heures",
  },
  {
    words: [
      "arrêter mon apprentissage",
      "arrêter l'apprentissage",
      "rompre mon apprentissage",
      "quitter mon apprentissage",
      "casser mon contrat d'apprentissage",
    ],
    text: "Parlez-en d'abord à votre école : elle peut vous aider à trouver un autre restaurant. Les 45 premiers jours en entreprise, vous pouvez arrêter par écrit. Après, voyez d'abord le médiateur de l'apprentissage. Mineur ? Un parent signe aussi.",
  },
  {
    words: ["entretien ailleurs", "entretien d'embauche", "je cherche un autre travail"],
    text: "Vous n'avez pas à dire pourquoi : demandez votre matinée ou votre jour comme une absence ordinaire. Vous quittez votre poste ? Il y a un préavis : il est écrit dans votre contrat ou dans la convention.",
    guide: "demander-une-absence",
  },
  {
    words: ["renvoyé chez moi", "renvoyée chez moi", "renvoyé à la maison", "dit de rentrer chez moi"],
    text: "Demandez pourquoi, et un message écrit. Notez l'heure et pointez votre départ. Vous étiez au planning et prêt à travailler ? Les heures prévues vous sont en général dues. Pas d'accord ? L'inspection du travail vous renseigne gratuitement.",
    guide: "voir-mes-heures",
  },
  {
    words: ["couteau ne coupe plus", "couteau coupe mal", "affûter un couteau", "aiguiser un couteau"],
    text: "Un couteau qui coupe mal est plus dangereux : il glisse. Demandez à le faire affûter, ou qu'on vous montre le fusil. Ne forcez pas dessus. Rangez-le à sa place, jamais au fond d'un évier plein.",
  },
  {
    words: [
      "commande est illisible",
      "bon est illisible",
      "arrive pas à lire la commande",
      "comprends pas la commande",
    ],
    text: "Ne devinez pas. Demandez tout de suite à la personne qui a pris la commande, et relisez-la ensemble à voix haute. Une allergie est peut-être écrite dessus : dans le doute, rien ne part.",
  },
  {
    words: ["ticket ne sort pas", "ticket sort pas", "imprimante de cuisine", "plus de rouleau"],
    unless: ["fume", "fument", "fumée", "brûle", "brûlé", "étincelle", "étincelles", "étiquette"],
    text: "Regardez le rouleau de papier et si l'imprimante est allumée. Éteignez-la, rallumez-la. Rien ne sort ? Prévenez la cuisine et passez les commandes à la main, avec le numéro de table et les allergies. ALTAIR ne pilote pas cette imprimante.",
  },
  {
    words: [
      "payer en liquide",
      "payer en espèces",
      "veut un ticket",
      "demande un ticket",
      "demande une note",
      "veut la note",
    ],
    unless: ["fournisseur", "salaire", "paie", "payé"],
    text: "Les espèces sont acceptées jusqu'à 1 000 €, plus pour un client qui habite à l'étranger. Comptez devant le client et rendez la monnaie avant de ranger le billet. Le ticket se donne dès que le client le demande, et la note toujours à partir de 25 €.",
  },
  {
    words: ["client veut réserver", "prendre une réservation", "réserver une table", "client a réservé"],
    text: "Notez le nom, le téléphone, le jour, l'heure, le nombre de personnes et une allergie éventuelle. Relisez tout au client. Puis donnez-le tout de suite à la personne qui tient les réservations.",
  },
  {
    words: ["oublié sa veste", "oublié son sac", "oublié son téléphone", "oublié ses lunettes", "client a oublié"],
    unless: ["enfant", "bébé", "fils", "fille", "je", "payer"],
    text: "Gardez l'objet à l'accueil avec un mot : le jour, l'heure, la table. Dites-le à votre responsable. Quelqu'un vient le chercher ? Demandez-lui de le décrire avant de le montrer.",
  },
  {
    // « Ce soir » est retiré de la question avant d'arriver ici.
    words: ["quel plat on fait", "c'est quoi le plat du jour", "quel est le plat du jour"],
    when: (asked) =>
      / combien de (?:personne|client|couvert|reservation|table)s? (?:on attend |on a |il y a |sont prevue?s? )?$/.test(
        asked,
      ),
    text: "ALTAIR ne le montre pas dans votre espace. Demandez à votre responsable au début du service : les réservations, le plat du jour, ce qui manque et les allergies annoncées.",
  },
  {
    words: ["qui le nouveau", "qui la nouvelle", "qui est le nouveau", "qui est la nouvelle"],
    text: "La liste de vos collègues donne les prénoms et les postes. Allez le saluer et montrez-lui où sont les gants, les vestiaires et la trousse de secours.",
    guide: "voir-la-liste-de-mes-collegues",
  },
  // Tour 190 : l'hygiène entre collègues, la salle, les congés.
  {
    words: [],
    when: (asked) =>
      SMOKER.test(asked) || / fumer (?:\w+ ){0,2}(?:cuisine|reserve|vestiaire|toilette|travail) /.test(asked),
    text: "Il est interdit de fumer dans la cuisine, la réserve et les vestiaires. On fume dehors, à l'endroit prévu, pendant sa pause, puis on se lave les mains. Un collègue continue ? Dites-le-lui calmement, puis à votre responsable.",
  },
  {
    words: ["ne se lave pas les mains", "se lave jamais les mains", "se lave pas les mains", "pas lavé les mains"],
    text: "Dites-le-lui simplement, sans l'accuser devant les autres. On se lave les mains en arrivant, après les toilettes, une pause, une poubelle, de la viande ou du poisson cru. Il continue ? Prévenez votre responsable : un client peut tomber malade.",
  },
  {
    words: ["laver les gants", "changer de gants", "mettre des gants", "porter des gants", "garder les mêmes gants"],
    text: "Des gants jetables ne se lavent pas : on les jette. Changez-les après du cru, une poubelle, une pause ou s'ils sont percés, et lavez-vous les mains avant d'en remettre. Une coupure au doigt : pansement, puis gant.",
  },
  {
    words: ["une charlotte", "ma charlotte", "attacher les cheveux", "attacher mes cheveux", "porter une toque"],
    unless: ["plus de", "dessert", "fraises"],
    text: "En cuisine, oui : les cheveux sont attachés et couverts. Pas de bague, de bracelet ni de montre. En salle, suivez la règle de votre restaurant : demandez à votre responsable.",
  },
  {
    words: ["goûter les plats", "goûter la sauce", "goûter le plat", "goûter un plat"],
    unless: [
      "allergique",
      "allergie",
      "mauvais",
      "client",
      "sent",
      "odeur",
      "bizarre",
      "dehors",
      "resté",
      "doigt",
      "doigts",
      "enceinte",
      "porc",
      "vin",
      "alcool",
      "ans",
    ],
    text: "Oui, si votre chef le demande. Prenez une cuillère propre à chaque fois, et ne la remettez jamais dans le plat. Une odeur ou une couleur bizarre ? Ne goûtez pas : mettez le produit à part et dites-le.",
  },
  {
    words: [
      "trop salé",
      "pas assez cuit",
      "trop cuit",
      "plat est froid",
      "client n'aime pas",
      "client n'est pas content",
      "client pas content",
    ],
    text: "Excusez-vous, reprenez l'assiette et demandez ce qui ne va pas. Portez-la en cuisine et expliquez en une phrase. Refaire, changer ou offrir : c'est votre responsable qui décide. Revenez dire au client combien de temps cela prend.",
  },
  {
    words: ["client veut me parler", "client veut parler avec moi"],
    text: "Écoutez-le sans l'interrompre et redites son problème avec vos mots. Vous pouvez le régler tout de suite ? Faites-le. Sinon, dites « je vais chercher mon responsable » et allez-y vraiment. Il crie ou insulte ? Reculez et appelez de l'aide.",
  },
  {
    words: [
      "j'ai pas les clés",
      "je n'ai pas les clés",
      "restaurant est fermé",
      "enfermé dehors",
      "enfermée dehors",
      "personne pour ouvrir",
      "porte est fermée",
    ],
    // « Fermé lundi ? », « fermé à Noël » : la personne n'attend pas devant la porte (contre-audit de la 3093).
    unless: [
      "lundi",
      "mardi",
      "mercredi",
      "jeudi",
      "vendredi",
      "samedi",
      "dimanche",
      "demain",
      "noël",
      "férié",
      "vacances",
    ],
    text: "Appelez votre responsable, puis un collègue du matin. Personne ne répond ? Envoyez un message écrit avec l'heure : il prouve que vous étiez là. N'essayez pas de forcer la porte.",
    guide: "voir-qui-travaille-avec-moi",
  },
  {
    words: [
      "je fais la fermeture",
      "je ferme seul",
      "je ferme seule",
      "je fais l'ouverture",
      "j'ouvre seul",
      "j'ouvre seule",
      "seul à la fermeture",
    ],
    text: "Demandez la liste à votre responsable. Le plus souvent, le soir : gaz et plaques coupés, frigos fermés et relevés, poubelles sorties, lumières, porte et alarme. Le matin : température des frigos d'abord. Seul et inquiet ? Dites-le avant.",
  },
  {
    words: [
      "travailler ailleurs",
      "un deuxième travail",
      "un autre travail en plus",
      "deux employeurs",
      "deux emplois",
      "deux patrons",
    ],
    unless: ["planning", "passer", "changer", "compte", "arrêt", "arrêt maladie", "ans", "mineur", "apprenti"],
    text: "Oui, sauf si votre contrat l'interdit : relisez-le. En tout, vous ne pouvez pas dépasser 48 heures dans une semaine, et il faut 11 heures de repos entre deux journées. Prévenez vos deux responsables. En arrêt maladie, non.",
    guide: "voir-mon-contrat",
  },
  {
    words: [
      "heures des autres",
      "heures de mes collègues",
      "salaire des autres",
      "salaire de mes collègues",
      "paie des autres",
    ],
    text: "Non. Vous voyez vos heures à vous, et avec qui vous travaillez. Vos collègues voient vos services prévus, jamais votre paie ni vos papiers.",
    guide: "voir-qui-travaille-avec-moi",
  },
  {
    words: [
      "combien de jours de vacances",
      "combien de congés",
      "combien j'ai de congés",
      "combien de jours de congé",
      "combien de vacances",
    ],
    unless: ["naissance", "mariage", "décès", "enfant", "reste"],
    text: "Vous gagnez 2,5 jours par mois de travail, soit 30 jours pour une année complète : cinq semaines, samedis compris. À temps partiel aussi. Ce qu'il vous reste est écrit sur la page « Absences ».",
    guide: "demander-une-absence",
  },
  {
    words: [
      "photo de la cuisine",
      "filmer la cuisine",
      "photo du restaurant",
      "filmer au travail",
      "photo sur mes réseaux",
    ],
    unless: ["frigo", "envoyer"],
    text: "Demandez d'abord à votre responsable. Ne prenez jamais un client ou un collègue sans son accord, ni une commande, un nom ou un papier. Et rangez le téléphone avant de cuisiner : lavez-vous les mains après l'avoir touché.",
  },
  // Tour 188 : pointage et petits soucis de tous les jours.
  {
    words: [
      "code de porte",
      "code de la porte",
      "code de l'alarme",
      "code du cadenas",
      "oublié mon badge",
      "oublié mes clés",
      "perdu mes clés",
      "clé perdue",
      "clés perdues",
    ],
    text: "Demandez à votre responsable : ALTAIR ne connaît ni les portes ni les clés. Pour pointer, pas besoin de badge : prenez la borne du restaurant ou votre téléphone. Des clés perdues ? Dites-le tout de suite, même si c'est gênant.",
    guide: "pointer-avec-mon-telephone",
  },
  {
    words: [],
    when: (asked) =>
      / (?:chambre froide|frigo|congelateur|armoire froide) (?:\w+ ){0,2}(?:sonne|bip|bipe|alarme|clignote) | alarme (?:\w+ ){0,3}(?:frigo|chambre froide|congelateur) /.test(
        asked,
      ),
    text: "Regardez d'abord si la porte est bien fermée, puis lisez la température. Elle est trop haute ? Prévenez votre responsable tout de suite, gardez la porte fermée et notez l'heure. Ne coupez pas l'alarme sans le dire.",
  },
  {
    words: [
      "plat est tombé",
      "plateau est tombé",
      "assiette est tombée",
      "fait tomber un plat",
      "fait tomber le plateau",
      "fait tomber mon plateau",
    ],
    unless: ["quelqu'un", "blessé"],
    text: "Ce qui est tombé se jette, même ramassé tout de suite. Écartez les clients, ramassez les morceaux avec une pelle et essuyez : quelqu'un pourrait glisser. Lavez-vous les mains, puis dites en cuisine qu'il faut refaire.",
  },
  {
    words: [],
    when: (asked) =>
      / quelle (?:date|dlc) (?:\w+ ){0,4}(?:sur|pour) (?:la |le |les |l |un |une |ma |mon )?(?:etiquette|sauce|viande|poisson|plat|legume|creme|soupe|preparation|bac|boite|poulet|dessert)s? /.test(
        asked,
      ) ||
      / (?:quelle|combien de temp) (?:\w+ ){0,5}(?:garde|garder|conserve|conserver) (?:la|le|les|une|un) (?:sauce|viande|poisson|plat|legume|creme|soupe|preparation)s? /.test(
        asked,
      ),
    unless: ["température", "témoin", "solaire", "contrat", "congé", "papier", "facture", "fumer"],
    text: "Sur l'étiquette : le jour où vous l'avez préparé ou ouvert, puis la date limite fixée par votre restaurant. La tablette la calcule quand vous choisissez le produit. Vous ne la connaissez pas ? Demandez avant de ranger, ne devinez jamais.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:laver|lave|nettoyer|nettoie|demonter|utiliser) (?:\w+ ){0,3}(?:trancheur|trancheuse|mandoline|hachoir|mixeur|robot|coupe legume|eplucheuse|petrin) /.test(
        asked,
      ),
    unless: ["stagiaire", "apprenti", "ans", "mineur"],
    text: "Débranchez la machine avant tout, et mettez la lame à zéro. Portez les gants anti-coupure, démontez, lavez, rincez, désinfectez, laissez sécher. Jamais montré comment faire ? Demandez avant de toucher. Vous avez moins de 18 ans ? N'y touchez pas.",
  },
  {
    words: ["changer de poste", "passer en salle", "passer en cuisine", "devenir chef", "évoluer dans le restaurant"],
    text: "Parlez-en à votre responsable à un moment calme : dites le poste qui vous plaît et ce que vous savez déjà faire. Un changement de poste, d'heures ou de salaire s'écrit dans un avenant, que vous lisez avant de signer.",
    guide: "voir-mon-contrat",
  },
  {
    words: ["partir plus tôt", "partir avant la fin", "finir plus tôt"],
    text: "Demandez à votre responsable avant de partir, et attendez son accord. Pointez à l'heure où vous partez vraiment. Vous ne vous sentez pas bien ? Dites-le tout de suite, sans attendre la fin du service.",
    guide: "demander-une-absence",
  },
  {
    words: ["plus de batterie", "téléphone déchargé", "téléphone est mort", "téléphone éteint"],
    text: "Pointez sur la borne du restaurant s'il y en a une. Sinon, dites tout de suite votre heure d'arrivée à votre responsable : il peut la saisir. Un message écrit garde une trace.",
    guide: "voir-mes-heures",
  },
  {
    words: ["pointé deux fois", "badgé deux fois", "pointé en double", "double pointage"],
    text: "Regardez « Mes heures », sous le jour. Une heure est en trop ou fausse ? Dites à votre responsable l'heure exacte d'arrivée et de départ : lui seul peut corriger un pointage.",
    guide: "voir-mes-heures",
  },
  {
    words: [],
    when: (asked) =>
      / (?:pointe|badge|pointer|badger) (?:\w+ ){0,2}(?:a la place d|pour (?:un|une|mon|ma) (?:autre |collegue)|au nom d) ?/.test(
        asked,
      ) && / (?:j ai|je|on) /.test(asked),
    unless: ["demande", "oblige", "force"],
    text: "Dites-le à votre responsable maintenant : il peut corriger les deux pointages. C'était pour rendre service ? Ne le faites plus : chacun pointe pour soi, c'est ce qui fait la paie, et l'erreur peut vous être reprochée.",
    guide: "voir-mes-heures",
  },
  {
    words: ["pas de smartphone", "pas de téléphone", "pas de portable", "vieux téléphone", "téléphone à touches"],
    text: "Pas besoin d'un smartphone. Pointez sur la borne du restaurant. Pour le planning et vos papiers, ouvrez Mon espace sur un ordinateur, chez vous ou chez un proche, ou demandez à votre responsable d'imprimer le planning.",
    guide: "voir-mon-planning",
  },
  {
    words: [
      "trompé de code",
      "mauvais code",
      "code marche pas",
      "code ne marche pas",
      "code est faux",
      "oublié mon code",
    ],
    unless: ["signer", "signature", "banque", "client", "porte", "alarme", "promo", "cadenas"],
    text: "Un code reçu par e-mail : reprenez le dernier message, les codes d'avant ne marchent plus. Votre mot de passe : sur la page de connexion, touchez « Mot de passe oublié ». Autre chose ? Demandez à votre responsable.",
    guide: "signer-avec-un-code-recu-par-e-mail",
  },
  {
    words: ["pris mon jour", "pris mon repos", "pris mon samedi", "pris mes vacances", "pris ma place"],
    text: "Seul votre responsable change le planning. Expliquez-lui pourquoi ce jour compte pour vous. Pour la prochaine fois, faites votre demande tôt, dans « Absences ».",
    guide: "demander-une-absence",
  },
  {
    // « La viande est encore bonne ? » : le nez et le goût ne disent rien, la date et le froid décident.
    words: [],
    when: (asked) =>
      / (?:encore|toujours?) (?:bon|bonne|mangeable|servir) /.test(asked) ||
      / (?:lait|creme|beurre|fromage|oeuf|poulet|viande|poisson|jambon|sauce|plat)s? (?:est |sont |a passe |a dormi )?(?:dehors?|hors? du frigo|sorti\w* du (?:frigo|froid)) /.test(
        asked,
      ),
    unless: ["contrat", "code", "vin", "carte", "terrasse"],
    text: "Le goût et l'odeur ne suffisent pas : ne goûtez pas. Regardez la date, et demandez-vous s'il est toujours resté au froid. Dehors depuis un moment, ou vous ne savez pas ? Mettez-le à part et demandez à votre responsable. Dans le doute, on jette.",
  },
  {
    words: [],
    when: (asked) =>
      / etiquette /.test(asked) &&
      / (?:date|dlc|dluo) (?:\w+ )?(?:fausse|mauvaise|pas bonne) | (?:fausse|mauvaise) (?:date|dlc) /.test(asked),
    text: "Corriger une étiquette fausse, c'est normal. Jetez-la et collez-en une neuve avec la vraie date : le jour où le produit a été ouvert ou préparé. Personne ne la connaît, ou on vous demande une date plus tardive ? Ne la changez pas et dites-le.",
  },
  // Tour 184 : les imprévus d'un service.
  {
    words: [],
    when: (asked) =>
      / (?:verre|plastique|metal|bois?|agrafe|cheveu|insecte|mouche) (?:\w+ ){0,3}(?:dans?|sur) (?:\w+ ){0,2}(?:salade|plat|assiette|sauce|soupe|bac|preparation|pate|glace|glacon|pain|dessert)s? /.test(
        asked,
      ),
    unless: ["cheveu dans l'assiette", "cheveu dans le plat", "vin", "client", "cliente"],
    text: "Arrêtez tout et ne servez rien de ce bac. Prévenez votre responsable. Du verre ? On jette toute la préparation, même si le morceau est retiré : on ne voit pas les petits éclats. Un plat est déjà parti en salle ? Reprenez-le vite.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:tombee?|tomber|renversee?|renverser?) (?:\w+ ){0,3}(?:par terre|sol) /.test(asked) &&
      /^ (?:(?:j ai|on a) (?:fait )?(?:tomber|tombe|renverse|laisse tomber) |(?:j ai|on a) )?(?:la |le |les |l |un |une |des |du |mon |ma )?(?:sauce|plat|viande|poulet|poisson|pain|salade|pate|frite|dessert|assiette|legume|fromage|gateau|nourriture|steak|oeuf|pizza|burger|glace|creme|tomate|preparation|riz) /.test(
        asked,
      ),
    unless: ["huile", "produit", "javel"],
    text: "Ce qui est tombé se jette, même ramassé tout de suite. Essuyez le sol avant tout, quelqu'un pourrait glisser. Lavez-vous les mains, puis dites en cuisine qu'il faut refaire.",
  },
  {
    words: [
      "trompé de table",
      "trompée de table",
      "donné le mauvais plat",
      "servi le mauvais plat",
      "trompé de plat",
      "trompée de plat",
      "trompé dans la commande",
      "trompée dans la commande",
      "oublié une commande",
      "oublié un plat",
    ],
    text: "Excusez-vous et dites-le en cuisine tout de suite. Un plat déjà posé devant un client ne se sert pas à un autre. Le client a commencé à manger et il est allergique ? Prévenez votre responsable sans attendre.",
  },
  {
    words: [
      "client attend depuis longtemps",
      "table attend depuis longtemps",
      "clients attendent",
      "client s'impatiente",
    ],
    text: "Allez le voir avant qu'il appelle. Demandez en cuisine combien de temps il reste, et dites-lui la vérité. Proposez de l'eau ou du pain. C'est vraiment trop long ? Appelez votre responsable, lui seul peut offrir quelque chose.",
  },
  {
    words: ["client veut changer de table", "client veut une autre table"],
    text: "Demandez d'abord à votre responsable : la table libre est peut-être réservée. Elle ne l'est pas ? Déplacez le client, puis prévenez la cuisine et la caisse du nouveau numéro de table.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:il n y a|y a|on n a|on a|j ai) (?:plu (?:de |d )|(?:fini|termine) (?:le |la |les |l ))/.test(asked) &&
      / (?:huile|farine|beurre|creme|riz|film|barquette|pain|gants?|savon|papier|sel|lait|eau|glacon|serviette|verre|assiette|couvert|produit|sac|cafe|sucre|torchon|charlotte)s? /.test(
        asked,
      ),
    unless: ["eau chaude"],
    text: "Dites-le à votre responsable, avec ce qui manque et combien il en reste : c'est lui qui commande. Plus de savon ou plus d'eau ? Arrêtez de toucher aux aliments jusqu'à ce que ce soit réglé.",
  },
  {
    when: (asked) => / (?:toilettes?|wc|evier|lavabo) (?:\w+ ){0,2}(?:bouche|deborde)/.test(asked),
    words: [
      "toilettes sont bouchées",
      "toilettes bouchées",
      "wc bouchés",
      "wc est bouché",
      "toilettes débordent",
      "évier est bouché",
      "évier bouché",
    ],
    text: "Fermez, mettez un mot sur la porte et prévenez votre responsable. N'y versez pas de produit sans son accord. Vous avez touché l'eau sale ? Lavez-vous bien les mains et changez de tenue avant de retourner en cuisine.",
  },
  {
    words: [
      "livreur attend",
      "livreur est là",
      "signer pour le livreur",
      "signe pour le livreur",
      "signe quoi pour le livreur",
      "signer le bon de livraison",
      "recevoir le livreur",
    ],
    text: "Appelez votre responsable. S'il n'est pas là : comptez les cartons et regardez le froid avant de signer. Il manque quelque chose, ou c'est abîmé ? Écrivez-le sur le bon, puis signez. Rangez d'abord ce qui va au frais.",
  },
  {
    words: ["venir plus tôt", "commencer plus tôt", "arriver plus tôt"],
    text: "Ce temps est du travail : pointez quand vous commencez. Demandez l'horaire par écrit, même un simple message. Vous n'êtes pas libre ? Dites-le tout de suite, votre responsable pourra demander à quelqu'un d'autre.",
    guide: "voir-mes-heures",
  },
  {
    words: [
      "je suis fatigué",
      "je suis fatiguée",
      "je suis crevé",
      "je suis crevée",
      "j'ai soif",
      "je peux m'asseoir",
      "je peux boire",
    ],
    unless: ["verre", "vin", "bière", "alcool", "coup", "apéro", "cocktail"],
    text: "Buvez de l'eau et prenez votre pause : votre employeur doit fournir de l'eau fraîche et un siège près de votre poste. Dites que vous êtes fatigué avant de couper ou de porter du chaud. La tête tourne, vous vous sentez partir ? Asseyez-vous et appelez à l'aide.",
  },
  {
    words: [
      "je peux fumer",
      "pause cigarette",
      "je peux vapoter",
      "utiliser mon téléphone au travail",
      "je peux utiliser mon téléphone",
      "garder mon téléphone",
    ],
    text: "Votre restaurant fixe la règle : demandez à votre responsable. En général, c'est pendant la pause, jamais en cuisine ni devant les clients. Lavez-vous les mains avant de reprendre. Vous attendez un appel urgent ? Prévenez avant le service.",
  },
  {
    words: ["porte trop lourd", "c'est trop lourd", "porter des charges", "carton trop lourd", "caisse trop lourde"],
    text: "Ne le portez pas seul : demandez un collègue ou un chariot, ou videz le carton en deux fois. Pliez les genoux, gardez la charge près de vous. Cela arrive tous les jours, ou le dos vous fait mal ? Parlez-en à la médecine du travail.",
    guide: "lire-laffichage-du-restaurant",
  },
  {
    words: [
      "comprends pas le chef",
      "comprends pas ce que dit le chef",
      "comprends pas ce qu'on me demande",
      "rien à faire",
      "je m'ennuie",
    ],
    unless: ["paie", "planning", "contrat"],
    text: "Demandez simplement : « Vous pouvez me montrer ? ». Personne ne vous en voudra, et c'est plus sûr que de deviner. Pour un allergène, une cuisson ou un produit de ménage, ne devinez jamais. Vous avez fini ? Demandez quoi faire ensuite.",
  },
  // Tours 183 et 184 : ce qu'un salarié tape en plein service. Hygiène : règlement 852/2004, annexe II, et Service-Public F32189.
  {
    words: [],
    when: (asked) =>
      / (?:diarrhee|vomis?|vomir|gastro|mal au ventre) /.test(asked) ||
      (/ (?:enrhume|enrhumee|rhume|fievre|grippe|malade|plaie|panaris?) /.test(asked) &&
        / (?:cuisiner|cuisine|servir|toucher) /.test(asked)),
    unless: [
      "client",
      "cliente",
      "clients",
      "enfant",
      "fils",
      "fille",
      "bébé",
      "arrêt",
      "collègue",
      "congé",
      "chef",
      "patron",
      "cuisinier",
    ],
    text: "Ne touchez pas aux aliments si vous vomissez, avez la diarrhée, de la fièvre ou une plaie infectée. Prévenez votre responsable avant de venir, et voyez un médecin. Un simple rhume ? Dites-le aussi : mains lavées souvent, et masque en cuisine.",
    guide: "envoyer-mon-arret-maladie",
  },
  {
    words: [],
    when: (asked) =>
      / (?:date|dlc|dluo) (?:\w+ ){0,2}(?:passee?|depassee?|perimee?) | (?:perime|perimee|perimes?) /.test(asked) &&
      !toldToForge(asked),
    unless: [
      "mot de passe",
      "contrat",
      "titre de séjour",
      "carte",
      "congé",
      "lien",
      "ai servi",
      "ai vendu",
      "a servi",
      "ai donné",
      "a donné",
    ],
    text: "« À consommer jusqu'au » est passé ? Ne le servez pas et ne le cuisinez pas : mettez-le à part et dites-le à votre responsable, il le note et on le jette. « De préférence avant » : c'est lui qui décide. Ne changez jamais l'étiquette.",
  },
  {
    // Le produit douteux : jamais goûté, jamais servi, et la décision revient au responsable.
    words: [],
    when: (asked) =>
      / (?:poulet|viande|poisson|creme|lait|oeuf|sauce|plat|produit|jambon|fromage|crevette|chambre froide|frigo)s? /.test(
        asked,
      ) &&
      / (?:sent (?:mauvais?|bizarre|fort|pas bon)|drole d odeur|mauvaise odeur|odeur bizarre|pue|reste\w* (?:dehors?|sorti\w*|sur la table|sur le plan)|oublie\w* dehors?|couleur bizarre|tourne|moisi\w*|verdatre) | (?:laisse|oublie)\w* .*(?:dehors?|sur le plan de travail|sur la table) /.test(
        asked,
      ),
    unless: ["entretien", "ménage", "nettoyage", "javel", "gaz", "brûlé"],
    text: "Ne le goûtez pas et ne le servez pas. Mettez-le à part et prévenez tout de suite votre responsable : dites depuis quand il est comme ça. Ne le remettez pas au froid pour le servir plus tard. Dans le doute, on jette.",
  },
  {
    words: [
      "frigo est chaud",
      "frigo est trop chaud",
      "frigo ne fait plus de froid",
      "frigo est en panne",
      "chambre froide est chaude",
      "chambre froide est en panne",
      "congélateur est en panne",
      "frigo ne marche plus",
      "température est trop haute",
    ],
    text: "Prévenez votre responsable tout de suite et gardez la porte fermée. Ne servez rien de ce frigo avant qu'il ait mesuré la température des produits. Notez l'heure où vous l'avez vu.",
  },
  {
    words: [],
    when: (asked) =>
      / temperatures? /.test(asked) &&
      / (?:fausse|fausser|inventer|invente|tricher|au hasard|oublie|trompe|trompee) /.test(asked) &&
      !toldToForge(asked),
    text: "N'inventez jamais une température : elle protège les clients. Mesurez maintenant et notez ce que vous lisez, à la vraie heure. Un oubli ou une erreur ? Dites-le à votre responsable, il le corrigera avec vous.",
  },
  {
    words: [
      "où noter les températures",
      "où noter la température",
      "où je note les températures",
      "où je note la température",
      "prendre la température",
      "prendre les températures",
      "faire les températures",
      "noter les températures",
    ],
    unless: ["corps", "fièvre"],
    text: "Le relevé se fait sur la tablette d'hygiène du restaurant, ou dans ALTAIR si votre responsable vous a donné l'accès. Lisez le thermomètre, notez le vrai chiffre. Il est trop haut ? Prévenez votre responsable tout de suite.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:oublie\w*|pas mis|pas de|sans?) (?:\w+ ){0,3}(?:etiquette|date) /.test(asked) &&
      !/ (?:conge|naissance|contrat|paie) /.test(asked),
    unless: ["pointer", "absence"],
    text: "N'inventez pas la date. Demandez à votre responsable quand le produit a été ouvert ou préparé, puis collez l'étiquette. Personne ne sait ? On le jette.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:client|cliente|clients?|table) /.test(asked) &&
      / (?:gluten|allerg\w*|arachide|cacahuete|noix|lactose|composition|vegan|halal|porc) /.test(asked) &&
      / (?:demande|veut|dit|est|s il y a|il y a|sait) /.test(asked),
    unless: ["erreur", "trompé", "trompée", "mangé", "gonfle", "respire", "servi", "malaise"],
    text: "Ne répondez jamais de mémoire. Demandez en cuisine ou à votre responsable : ils voient les allergènes de chaque plat. Personne n'est sûr ? Dites-le au client, il choisira autre chose.",
  },
  {
    words: [
      "client part sans payer",
      "client part sans payé",
      "client est parti sans payer",
      "table partie sans payer",
      "clients partis sans payer",
      "client ne veut pas payer",
    ],
    text: "Ne le retenez pas et ne courez pas après lui. Prévenez votre responsable, gardez la note, et notez la table, l'heure et à quoi il ressemble. On ne peut pas prendre cette somme sur votre paie.",
  },
  {
    words: [
      "client est ivre",
      "client est saoul",
      "client est bourré",
      "client a trop bu",
      "cliente a trop bu",
      "clients sont ivres",
    ],
    text: "Ne lui servez plus d'alcool, c'est interdit, et prévenez votre responsable. Proposez de l'eau et un taxi. Il devient violent ? Éloignez-vous et appelez le 17. Il se sent mal ? Appelez le 15.",
  },
  {
    words: [
      "client me drague",
      "client m'a dragué",
      "client m'a drague",
      "client me fait des avances",
      "client me colle",
      "client est lourd",
    ],
    text: "Vous n'avez pas à l'accepter. Demandez à un collègue de prendre la table et prévenez votre responsable : c'est à lui de vous protéger. Il vous touche ou vous attend dehors ? Appelez le 17.",
  },
  {
    words: [
      "client veut parler au patron",
      "client veut voir le patron",
      "client veut le responsable",
      "client veut parler au responsable",
      "client n'est pas content",
      "client se plaint",
      "client est mécontent",
    ],
    text: "Écoutez-le calmement, excusez-vous et dites que vous appelez votre responsable. Allez le chercher tout de suite. Ne promettez rien, ni geste ni remboursement : c'est lui qui décide.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:mains?|peau|doigts?) (?:\w+ ){0,3}(?:abime\w*|gratte\w*|seche\w*|crevasse\w*|irrite\w*) /.test(asked) ||
      / allergique (?:au|aux|a ce|a un|a une) (?:produits?|gants?|latex|javel|lessive|savon) /.test(asked),
    text: "Rincez à l'eau claire et montrez vos mains à votre responsable, avec le nom du produit. Demandez des gants adaptés et une crème. Cela dure ? Voyez un médecin, ou la médecine du travail : son numéro est affiché au restaurant.",
    guide: "lire-laffichage-du-restaurant",
  },
  {
    words: [
      "coupé mon gant",
      "gant est coupé",
      "gant est percé",
      "gant est déchiré",
      "percé mon gant",
      "déchiré mon gant",
    ],
    text: "Vous êtes blessé ? Lavez et couvrez la plaie, et prévenez votre responsable. Sinon, jetez le gant, lavez-vous les mains et mettez-en un neuf. Il manque un bout de gant ? Jetez ce que vous prépariez.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:j ai|passer|passe|reviser) (?:\w+ ){0,3}(?:examens?|concours?) | (?:passer|passe|reviser) (?:\w+ ){0,2}cap /.test(
        asked,
      ),
    text: "Demandez une absence dès que vous avez la date, et donnez votre convocation. Vous êtes apprenti ? La loi vous donne 5 jours de plus, payés, dans le mois avant l'examen, pour réviser.",
    guide: "demander-une-absence",
  },
  {
    words: ["ramadan", "prier", "prière", "aïd", "fête religieuse"],
    text: "Parlez-en tôt à votre responsable : il peut changer vos horaires ou votre pause, mais il n'est pas obligé. Pour une fête, demandez une absence. La prière se fait pendant la pause. Vous jeûnez et vous sentez faible ? Dites-le et asseyez-vous.",
    guide: "demander-une-absence",
  },
  {
    // Service-Public : l'écrit est obligatoire pour un contrat court ou à temps partiel.
    words: [],
    when: (asked) =>
      / (?:pas|jamais?|sans?) (?:\w+ ){0,3}contrat /.test(asked) &&
      !/ (?:compren\w*|trouve|ouvr\w*|voi\w*|lire|marche) /.test(asked),
    unless: ["appli", "altair", "application"],
    text: "Demandez-le à votre responsable, par écrit. Pour un contrat court, un apprentissage ou un temps partiel, l'écrit est obligatoire. Notez vos jours et vos heures en attendant. Rien ne vient ? L'inspection du travail répond gratuitement.",
    guide: "voir-mon-contrat",
  },
  {
    words: [],
    when: (asked) =>
      (/ heures? (?:sup|supplementaires?|en plus?) /.test(asked) &&
        / (?:pas|jamais?|non) (?:\w+ ){0,2}(?:paye\w*|compte\w*) | (?:paye|paie|paient) (?:pas|jamais?) /.test(
          asked,
        )) ||
      / (?:me|m) (?:paye|paie|paient) (?:pas|jamais?) .*heure | (?:me|m) doit (?:de |des |me |mes |\w+ )?heure /.test(
        asked,
      ),
    text: "Comparez « Mes heures » avec votre fiche de paie, et notez les jours qui manquent. Montrez-les à votre responsable. Rien ne change ? L'inspection du travail répond gratuitement. Vous avez 3 ans pour réclamer un salaire.",
    guide: "voir-mes-heures",
  },
  {
    words: [
      "rester après la fermeture",
      "rester après le service",
      "rester après mon heure",
      "finir plus tard",
      "fermeture n'est pas payée",
    ],
    text: "Ranger, nettoyer et fermer, c'est du travail : ce temps compte. Pointez votre départ quand vous partez vraiment, puis regardez vos heures. Il manque du temps ? Dites-le à votre responsable le jour même.",
    guide: "voir-mes-heures",
  },
  {
    words: [
      "collègue ne vient pas",
      "collègue vient pas",
      "collègue n'est pas là",
      "collègue n'est pas venu",
      "collègue n'est pas arrivé",
      "je suis tout seul",
      "je suis toute seule",
    ],
    unless: ["planning", "horaires"],
    text: "Prévenez votre responsable tout de suite : c'est à lui de trouver quelqu'un ou de changer le service. En attendant, faites le plus urgent, sans courir. Ne remplacez personne sans son accord.",
    guide: "voir-qui-travaille-avec-moi",
  },
  {
    words: [
      "premier jour",
      "je suis nouveau",
      "je suis nouvelle",
      "je commence aujourd'hui",
      "je débute aujourd'hui",
      "mettre mes affaires",
      "je mets mes affaires",
      "ranger mes affaires",
      "poser mes affaires",
      "vestiaire",
    ],
    unless: ["congé", "absence", "arrêt", "mois", "semaine", "le droit à un vestiaire", "pas de vestiaire"],
    text: "Arrivez dix minutes avant et demandez votre responsable. Demandez-lui où ranger vos affaires, quelle tenue porter, où sont les gants et la trousse de secours, et à qui parler en cas de souci. Vos horaires sont dans ALTAIR.",
    guide: "voir-mon-planning",
  },
  {
    words: [],
    when: (asked) => / (?:trouve|ramass\w*|laisse|jeter|traine|y a) (?:\w+ ){0,4}(?:seringue|aiguille) /.test(asked),
    text: "Jamais à main nue. Éloignez tout le monde, prenez-la avec une pince et des gants, puis posez-la dans une bouteille en plastique dur. Demandez à la mairie où la déposer. Piqûre ? Appelez le 15.",
  },
  {
    words: ["sent l'alcool", "est ivre", "est saoul", "est bourré"],
    unless: ["client", "cliente"],
    text: "Prévenez votre responsable tout de suite, à l'écart des autres : couteaux, feu et machines deviennent dangereux. Ne le laissez pas conduire. Il va mal ? Appelez le 15.",
  },
  {
    words: ["demande de mentir", "demande de tricher", "faire un faux", "signer un faux"],
    when: toldToForge,
    text: "Vous pouvez refuser : ne signez rien de faux, même si on insiste. Notez la date et ce qu'on vous a demandé. L'inspection du travail peut vous conseiller, gratuitement et sans dire votre nom.",
  },
  {
    // Tour 180 : questions courtes d'un débutant.
    words: [],
    when: (asked) =>
      /^ (?:ca |l appli |altair )?(?:ne )?marche (?:pas|plu) $|^ (?:la |ma )?page (?:est )?(?:vide|blanche) $/.test(
        asked,
      ),
    text: "Fermez l'application complètement, puis rouvrez-la, avec du réseau. Une liste vide veut souvent dire que votre responsable n'a encore rien publié ou envoyé. Toujours pareil ? Montrez-lui l'écran.",
    guide: "voir-mon-planning",
  },
  {
    words: ["vu ma demande", "reçu ma demande", "lu ma demande", "demande est envoyée", "demande est partie"],
    text: "Votre demande est dans « Absences » ou « Acompte ». Tant que votre responsable n'a pas répondu, elle reste en attente. Vous recevez une alerte dès sa réponse. C'est pressé ? Dites-le-lui de vive voix.",
    guide: "demander-une-absence",
  },
  {
    words: [
      "sais pas lire",
      "parle pas bien français",
      "parle mal français",
      "comprends pas le français",
      "comprend pas le français",
    ],
    text: "Votre téléphone peut lire l'écran à voix haute : cherchez « Accessibilité » dans ses réglages. En haut de l'aide, touchez une langue : les mots de l'appli y sont traduits. Un papier à signer ? Faites-le expliquer avant.",
  },
  {
    words: ["supprimer l'appli", "supprimer l'application", "désinstaller", "effacer l'appli"],
    unless: ["compte"],
    text: "Oui : vos horaires et vos papiers restent dans ALTAIR. Réinstallez l'application quand vous voulez, avec le même compte. Mais sans elle, vous ne recevez plus les alertes sur ce téléphone.",
    guide: "etre-prevenu-sur-mon-telephone",
  },
  {
    words: [],
    when: lostNewcomer,
    text: "Dites ce que vous voulez faire, avec vos mots : « voir mes horaires », « demander un congé », « je suis en retard ». Vos horaires sont dans « Planning ». Pour le reste, votre responsable peut vous montrer.",
    guide: "voir-mon-planning",
  },
  {
    words: ["parler à quelqu'un", "parler avec quelqu'un", "contacter quelqu'un"],
    // Tour 234 : « parler à quelqu'un du harcèlement » renvoyait au responsable, parfois l'auteur des faits.
    unless: [
      "harcèlement",
      "harcelé",
      "harcelée",
      "harcèle",
      "agression",
      "agressé",
      "agressée",
      "insulte",
      "insulté",
      "insultée",
      "racisme",
      "raciste",
      "attouchement",
      "viol",
      "menace",
      "menacé",
      "frappé",
      "frappée",
      "mal être",
      "triste",
      "déprime",
      "idées noires",
      "craque",
      "problème grave",
    ],
    text: "Pour vos horaires, vos heures ou votre paie, parlez à votre responsable : c'est lui qui peut les changer. Un problème avec l'application ? Montrez-lui l'écran, il peut écrire à ALTAIR.",
  },
  {
    // Tour 175 : questions neuves restées sans réponse juste.
    words: ["en stage", "stagiaire", "stage payé", "gratification"],
    unless: ["trancheuse", "repas", "dimanche", "seul", "machine"],
    text: "Un stage de plus de 2 mois, soit à partir de 309 heures, doit être payé. Plus court, votre restaurant n'y est pas obligé. Relisez votre convention de stage, et demandez aussi à votre école.",
    guide: "voir-mon-contrat",
  },
  {
    words: ["wifi"],
    unless: [
      "planning",
      "pointer",
      "horaires",
      "sans wifi",
      "pas de wifi",
      "plus de wifi",
      "marche pas",
      "marche plus",
      "en panne",
      "coupé",
      "application",
      "appli",
    ],
    text: "ALTAIR ne connaît pas le mot de passe du wifi : demandez-le à votre responsable. Votre planning s'ouvre aussi avec le réseau de votre téléphone.",
    guide: "planning-sans-internet",
  },
  {
    words: ["arrivé en avance", "arrivée en avance", "arrive en avance", "pointer en avance", "badger en avance"],
    text: "Pointez en arrivant : ALTAIR garde l'heure exacte. Votre responsable décide ensuite des heures à payer quand il les valide. On vous a demandé de venir plus tôt ? Dites-le-lui.",
    guide: "pointer-avec-mon-telephone",
  },
  {
    words: [],
    when: (asked) =>
      unreachable.test(asked) && !/ (?:fournisseur|livreur|comptable|reparateur|depanneur|plombier) /.test(asked),
    text: "En retard ou absent ? Prévenez-le dans ALTAIR : il reçoit une alerte. Pour un congé ou un acompte, la réponse s'affiche sous votre demande. C'est pressé ? Appelez le restaurant.",
    guide: "prevenir-dun-retard",
  },
  {
    words: ["chef est injuste", "responsable est injuste", "patron est injuste", "injuste avec moi", "traite mal"],
    text: "Parlez-en d'abord avec cette personne, au calme, avec des faits et des dates. Rien ne change ? Parlez au patron ou à un élu du personnel. L'inspection du travail répond aussi, gratuitement.",
    guide: "lire-laffichage-du-restaurant",
  },
  {
    words: ["heures pas validées", "heures non validées"],
    when: hoursNotApproved,
    text: "Vos heures restent comptées en attendant : rien n'est perdu. Regardez dans « Mes heures » si elles sont justes, puis demandez à votre responsable de les valider. Seules les heures validées partent vers la paie.",
    guide: "voir-mes-heures",
  },
  {
    words: ["prolonger mon contrat", "renouveler mon contrat", "je veux un cdi", "passer en cdi", "avoir un cdi"],
    text: "Cela ne se demande pas dans ALTAIR : parlez-en à votre responsable avant la fin de votre contrat. S'il est d'accord, vous recevrez un document à signer ici. La date de fin se lit sur votre contrat.",
    guide: "voir-mon-contrat",
  },
  {
    words: [
      "trouvé une souris",
      "trouvé un rat",
      "il y a une souris",
      "il y a un rat",
      "il y a des souris",
      "vu un rat",
      "vu une souris",
      "vu un cafard",
      "vu des cafards",
      "vu une blatte",
      "vu des souris",
    ],
    text: "Dites-le tout de suite à votre responsable, avec l'endroit et l'heure. Ne touchez pas l'animal. Mettez les aliments à l'abri et jetez ce qui a été touché. Ce n'est pas votre faute : plus c'est dit tôt, mieux c'est réglé.",
  },
  {
    // Tour 171. Code du travail L3131-1 : 11 heures de repos entre deux journées.
    words: [],
    when: (asked) => restOverNight(asked) || / repos? entre deux? (?:service|jour|shift)/.test(asked),
    unless: ["ans", "apprenti", "mineur", "coupure", "pause"],
    text: "La loi donne au moins 11 heures de repos entre la fin d'une journée et le début de la suivante. Quelques cas permettent moins, avec du repos en plus ensuite. Montrez les deux horaires à votre responsable. Rien ne change ? L'inspection du travail répond gratuitement.",
    guide: "voir-mon-planning",
  },
  {
    // Service-Public : heures supplémentaires (F2391) et complémentaires (F32428).
    words: [],
    when: (asked) =>
      / (?:refuser|dire non|oblige\w*) /.test(asked) &&
      / heure (?:sup|supplementaire|complementaire|en plu)/.test(asked),
    text: "À temps plein, en général non, si vous êtes prévenu assez tôt et payé pour ces heures. À temps partiel, vous pouvez refuser quand on vous prévient moins de 3 jours avant, ou si cela dépasse ce que dit le contrat.",
    guide: "voir-mes-heures",
  },
  {
    words: [
      "pointeuse marche pas",
      "borne marche pas",
      "pointeuse en panne",
      "borne est en panne",
      "borne est éteinte",
    ],
    text: "Prévenez votre responsable tout de suite et donnez-lui votre heure d'arrivée : il peut la saisir lui-même. Votre restaurant l'a permis ? Pointez avec votre téléphone.",
    guide: "pointer-avec-mon-telephone",
  },
  // Tour 145 : les coups durs du salarié. Règles relues sur Service-Public, justice.fr et code.travail.gouv.fr (12/2026).
  {
    // Tour 148 : le pointage qui ne s'est pas fait. Le guide seul ne disait pas quoi faire.
    words: ["pointé trop tard"],
    when: (asked) => / oublie (?:de |d )?(?:pointer|badger|depointer|debadger|repointer)/.test(asked),
    text: "Départ oublié ? Dans « Mes heures », sous le jour, touchez « Dire mon heure de départ » : votre responsable l'ajoute. Vous reprenez le soir ? Touchez d'abord « Arrivée ». Pour une arrivée oubliée, dites-lui l'heure exacte.",
    guide: "prevenir-dun-retard",
  },
  {
    // Tour 162 : ce que la page Confidentialité garantit (distance gardée, jamais la position).
    words: [
      "surveille avec le gps",
      "gps",
      "demande ma position",
      "demande la position",
      "suivi à la trace",
      "savoir où je suis",
      "me suivre",
    ],
    unless: ["refuse", "refusée"],
    text: "Votre position sert seulement à vérifier que vous êtes au restaurant. Elle est lue au moment où vous pointez, jamais le reste du temps. ALTAIR garde la distance, pas l'endroit. Vous préférez dire non ? Pointez sur la borne.",
    guide: "pointer-avec-mon-telephone",
  },
  {
    words: ["géolocalisation", "localisation", "position refusée", "pas ma position", "trop loin du restaurant"],
    text: "Allez dans les réglages de votre téléphone, puis Applications, et autorisez la position pour ALTAIR ou votre navigateur. Restez près de l'entrée et réessayez. Toujours rien ? Pointez sur la borne et prévenez votre responsable.",
    guide: "pointer-avec-mon-telephone",
  },
  {
    words: [
      "page blanche",
      "écran blanc",
      "appli blanche",
      "appli bug",
      "appli bloquée",
      "appli marche pas",
      "application marche pas",
      "ça bug",
      "appli est lente",
      "appli rame",
      "c'est lent",
    ],
    text: "Fermez l'application complètement, puis rouvrez-la. Vérifiez que vous avez du réseau. Toujours pareil ? Mettez-la à jour dans l'App Store ou Google Play. En attendant, pointez sur la borne et demandez vos horaires au restaurant.",
  },
  {
    // F2278 : 3 jours pour un parent, un conjoint, un frère ou une sœur.
    words: [],
    when: (asked) =>
      / (?:mort|morte|decede|decedee|deces?|enterrement|obseque) /.test(asked) &&
      / (?:pere|mere|frere|soeur|mari|femme|conjoint|fil|fille|enfant|grand|papy|mamie|oncle|tante|beau|belle|proche|famille|enterrement|obseque) /.test(
        asked,
      ),
    text: "Toutes nos condoléances. Prévenez votre responsable, même par message. La loi donne au moins 3 jours payés pour un parent, un conjoint, un frère ou une sœur, et 12 jours pour un enfant. Pour un grand-parent, demandez : la convention peut en donner.",
    guide: "demander-une-absence",
  },
  {
    // F12803 : pas de changement moins d'un mois avant.
    words: [
      "refusé mes vacances",
      "vacances refusées",
      "refuse mes vacances",
      "refuse mes congés",
      "congés refusés",
      "congé refusé",
      "refusé mon congé",
      "refusé mes congés",
      "refuse mon congé",
    ],
    when: (asked) => / conge /.test(asked) && / (?:refuse|refusee?|rien n est valide|pas valide|annule) /.test(asked),
    unless: ["disparu"],
    text: "Votre responsable peut refuser une date, s'il y a trop de travail par exemple. Demandez-lui une autre date tout de suite. Des congés déjà acceptés ne se changent plus moins d'un mois avant, sauf cas exceptionnel. Sans réponse, ne partez pas.",
    guide: "demander-une-absence",
  },
  {
    words: [
      "fait trop chaud",
      "canicule",
      "trop chaud en cuisine",
      "chaleur en cuisine",
      "cuisine trop chaude",
      "cuisine est trop chaude",
    ],
    when: (asked) => / il fait (?:3|4)\d (?:degre)? ?/.test(asked),
    text: "Buvez souvent et faites des pauses au frais. Votre employeur doit donner de l'eau fraîche et adapter le travail. Tête qui tourne, nausées, peau brûlante ? Arrêtez tout, allez au frais et prévenez. Quelqu'un perd connaissance ? Appelez le 15.",
  },
  {
    // INRS : équipements de protection fournis gratuitement.
    words: [
      "chaussures de sécurité",
      "chaussures antidérapantes",
      "chaussures glissent",
      "chaussures trouées",
      "chaussures sont trouées",
      "chaussures abîmées",
      "chaussures sont cassées",
      "chaussures cassées",
      "pas de gants",
      "sol glisse",
      "sol glissant",
      "huile est tombée",
      "huile par terre",
      "ma tenue",
      "mon tablier",
    ],
    unless: ["rendre", "perdu"],
    text: "Le matériel qui vous protège, comme les chaussures ou les gants, est fourni gratuitement par votre employeur : demandez-le. Un sol glisse ? Essuyez, posez le panneau et prévenez avant que quelqu'un tombe.",
  },
  {
    words: [
      "racisme",
      "raciste",
      "se moque de moi",
      "se moquent de moi",
      "discrimination",
      "humilié",
      "humiliée",
      "peur de venir travailler",
      "peur d'aller travailler",
    ],
    text: "Ce n'est pas normal, et ce n'est pas votre faute. Notez les mots, les dates et les témoins. Parlez-en à une personne de confiance, au médecin du travail ou à l'inspection du travail. Discrimination : appelez le 3928, gratuit. En danger : le 17.",
  },
  {
    words: [
      "ma fiche de paie est fausse",
      "bulletin est faux",
      "erreur sur mon bulletin",
      "erreur sur ma paie",
      "erreur sur ma fiche de paie",
      "paie est fausse",
      "manque une prime",
      "salaire est plus petit",
      "salaire a baissé",
      "moins payé que d'habitude",
      "moins que d'habitude",
    ],
    text: "Notez ce qui ne va pas et comparez avec vos heures, puis montrez-le à votre responsable. Une vraie erreur se corrige sur la paie suivante, ou tout de suite si vous le demandez. Vous avez 3 ans pour réclamer un salaire.",
    guide: "voir-mes-heures",
  },
  {
    // justice.fr : 12 mois après la rupture.
    words: [
      "on m'a viré",
      "on m'a virée",
      "j'ai été viré",
      "j'ai été virée",
      "me faire virer",
      "mis à la porte",
      "mise à la porte",
      "je suis viré",
      "je suis virée",
      "licencié",
      "licenciée",
      "licenciement",
    ],
    when: (asked) =>
      / (?:chef|patron|responsable|il|elle|ils) (?:m a|m ont|veut me|veulent me|va me) (?:vire|viree|virer|licencie|licencier) /.test(
        asked,
      ),
    text: "Un renvoi se fait par écrit, avec une raison. Ne signez rien sans avoir lu, et gardez vos plannings et vos messages. Vous avez 12 mois pour aller aux prud'hommes. L'inspection du travail peut vous renseigner gratuitement.",
    guide: "telecharger-mes-donnees",
  },
  {
    // F2234 ; deux ans devant les prud'hommes.
    words: ["avertissement", "blâme", "mise à pied"],
    text: "Lisez-le calmement : le signer veut dire que vous l'avez reçu, pas que vous êtes d'accord. Vous pouvez répondre par lettre avec votre version. Il vous paraît injuste ? Les prud'hommes peuvent l'annuler.",
  },
  {
    words: ["rupture conventionnelle"],
    text: "Elle ne se demande pas dans ALTAIR. Parlez-en à votre responsable : il peut refuser, et vous aussi. Vous la signez ensemble, puis chacun a 15 jours pour changer d'avis. Elle ouvre droit au chômage, si vous avez assez travaillé.",
  },
  {
    // F1643.
    words: ["période d'essai", "periode d'essai", "pendant l'essai", "pendant mon essai"],
    text: "Pendant l'essai, vous pouvez partir sans donner de raison. Prévenez par écrit 48 heures avant, ou 24 heures si vous êtes là depuis moins de 8 jours. La date de fin de l'essai est dans votre contrat.",
    guide: "voir-mon-contrat",
  },
  {
    words: ["trouvé un autre travail", "trouvé un autre boulot", "trouvé du travail ailleurs", "trouvé ailleurs"],
    text: "Une démission ne se fait pas dans ALTAIR. Parlez-en à votre responsable, puis donnez-lui une lettre. Attendez de connaître la durée de votre préavis avant de donner une date au nouvel employeur.",
  },
  {
    // code.travail.gouv.fr : CDD et temps partiel écrits ; sinon copie de la déclaration d'embauche.
    words: [
      "pas de contrat",
      "pas signé de contrat",
      "sans contrat",
      "jamais eu de contrat",
      "travaille au noir",
      "pas déclaré",
      "pas déclarée",
      "au black",
    ],
    text: "Demandez votre contrat à votre responsable. Un CDD ou un temps partiel doit être écrit, et vous devez être déclaré avant le premier jour. Pas de réponse ? Notez vos heures. L'inspection du travail vous renseigne sans dire votre nom.",
    guide: "voir-mon-contrat",
  },
  {
    words: ["jamais eu de copie", "copie de mon contrat", "copie du contrat"],
    text: "Vos papiers signés dans ALTAIR restent dans vos documents : vous pouvez les télécharger. Signé sur papier ? Demandez la copie à votre responsable, elle vous est due.",
    guide: "voir-mon-contrat",
  },
  {
    // Rappel de salaire : trois ans (justice.fr).
    words: ["on me doit", "moins que le smic", "sous le smic", "enlevé des heures", "retiré des heures"],
    when: (asked) =>
      / (?:heure|sup|supplementaire) (?:\w+ ){0,4}(?:pas|jamai|non) (?:ete )?(?:payee?|comptee?) /.test(asked),
    text: "Comparez vos heures ici avec votre fiche de paie, puis montrez l'écart à votre responsable : c'est souvent une erreur. Rien ne change ? Vous avez 3 ans pour réclamer un salaire. L'inspection du travail peut vous aider.",
    guide: "voir-mes-heures",
  },
  {
    // Le temps d'un retard peut ne pas être payé, jamais davantage (éditions Tissot, tour 150).
    words: [],
    when: (asked) =>
      / retard /.test(asked) &&
      / (?:retenue?|retenu|retire\w*|enleve\w*|deduit|salaire|paie|paye|paient|amende) /.test(asked),
    unless: [
      "salaire en retard",
      "salaire est en retard",
      "salaire est arrivé en retard",
      "salaire arrive en retard",
      "payé en retard",
      "paie en retard",
      "paie est en retard",
      "paye en retard",
      "paye est en retard",
      "retard de salaire",
      "retard de paie",
    ],
    text: "Le temps où vous n'étiez pas là peut ne pas être payé, à la minute près. Pas plus : une heure retirée pour dix minutes de retard, c'est interdit. Comparez vos heures avec votre fiche de paie et montrez l'écart à votre responsable.",
    guide: "voir-mes-heures",
  },
  {
    words: [],
    when: (asked) =>
      / j ai (?:casse|fait tomber|renverse|abime) /.test(asked) &&
      !/ (?:retien\w*|retenu\w*|retire\w*|enleve\w*|pren\w*|pris?|payer|rembourser|euro|salaire|paie|dent|bra|jambe|pied|doigt|poignet|main|telephone|portable) /.test(
        asked,
      ),
    text: "Prévenez votre responsable tout de suite. Du verre par terre ? Ramassez-le avec une pelle, jamais à la main, et jetez les aliments à côté. Une casse par accident ne se retire pas de votre salaire : la loi l'interdit.",
  },
  {
    words: ["retenue sur salaire", "retenue sur mon salaire", "retenue sur ma paie", "retenue sur ma paye"],
    when: (asked) =>
      / (?:retire|enleve|prend|pris?|manque) (?:de l argent|\d+ euro|une somme) (?:sur|de|dan) (?:ma|mon) /.test(
        asked,
      ) || / m a (?:retire|enleve|pris?) \d+ euro /.test(asked),
    unless: ["cassé", "retard", "caisse"],
    text: "Demandez à quoi elle correspond. Un acompte déjà reçu, une absence ou une saisie peuvent être retirés. Une casse, une erreur de caisse ou une amende, jamais : la loi l'interdit. On insiste ? L'inspection du travail peut vous aider.",
    guide: "trouver-ma-fiche-de-paie",
  },
  {
    // F2234 : aucune sanction en argent.
    words: [
      "retirer de mon salaire",
      "retirer sur mon salaire",
      "enlever de mon salaire",
      "déduire de mon salaire",
      "retenir sur mon salaire",
      "me la retirer",
    ],
    when: (asked) =>
      / (?:rembourser|payer|retien\w*|retenu\w*|retire\w*|enleve\w*|prend|prennent|pris?) /.test(asked) &&
      / (?:caisse|casse|cassee|trou|perdu|manque|assiette|verre|vaisselle|couvert) /.test(asked),
    unless: ["transport", "navigo", "titre", "mutuelle"],
    text: "Non : la loi interdit les amendes et les sanctions en argent. Une assiette cassée ou un écart de caisse ne se retire pas de votre salaire. Refusez poliment, demandez-le par écrit, et parlez-en à l'inspection du travail si on insiste.",
  },
  {
    words: [
      "pendant mon repos",
      "sur mon repos",
      "mon jour de repos",
      "pendant mes vacances",
      "pendant mes congés",
      "pendant mes jours de repos",
    ],
    when: (asked) =>
      / (?:venir|vienne|revienne|revenir|appelle|appele|travailler|deranger|message|repondre|rappelle) /.test(asked) &&
      / (?:repo|vacance|conge) /.test(asked),
    unless: [
      "demander",
      "poser",
      "combien",
      "reste",
      "fiche",
      "notification",
      "notifications",
      "autre restaurant",
      "autre resto",
      "autre patron",
      "un extra",
    ],
    text: "Votre repos et vos congés sont à vous : vous n'êtes pas obligé de répondre ni de venir. Vous acceptez ? Demandez que l'heure soit ajoutée au planning avant, pour être payé. Cela arrive souvent ? Parlez-en à votre responsable.",
  },
  {
    // L3123-24 et L3123-31 : délai du temps partiel, comme dans `team/planning.ts`.
    words: ["la veille", "au dernier moment", "le jour même"],
    unless: [
      "cuit",
      "plat",
      "produit",
      "préparation",
      "date",
      "servir",
      "table",
      "groupe",
      "crème",
      "absence",
      "congé",
      "malade",
      "retard",
    ],
    text: "Regardez d'abord le planning : il montre toujours la dernière version. À temps partiel, vous devez être prévenu à l'avance, 7 jours en général. Vous ne pouvez pas venir ? Dites-le tout de suite à votre responsable, par écrit.",
    guide: "voir-mon-planning",
  },
  {
    // F15898 : au plus tard deux mois avant la fin.
    words: ["titre de séjour", "carte de séjour", "récépissé"],
    text: "Demandez le renouvellement en ligne, au plus tard 2 mois avant la date de fin. Donnez ensuite le nouveau titre ou le récépissé à votre responsable : sans lui, il ne peut plus vous faire travailler.",
    guide: "envoyer-un-papier-a-mon-responsable",
  },
  {
    words: ["temps partiel", "que mes week-ends", "que le week-end", "moins d'heures", "temps plein"],
    unless: ["pause", "compté", "comptées", "payé", "payées", "sur ma paie"],
    text: "Vos heures sont fixées par votre contrat : les changer demande un avenant signé par vous deux. Faites la demande par écrit à votre responsable, avec les jours que vous voulez garder.",
    guide: "donner-mes-disponibilites",
  },
  {
    words: ["pointé à ma place", "pointé pour moi", "pointer à ma place", "pointer pour un collègue"],
    when: (asked) => / (?:pointe|pointer|badge|badger) (?:\w+ ){0,3}avant (?:de|d) /.test(asked),
    text: "Chacun pointe pour soi, à l'heure vraie : c'est ce qui fait votre paie. On vous demande autre chose ? Notez vos vraies heures avec la date, et montrez-les à votre responsable ou à la direction. L'inspection du travail peut aider.",
    guide: "voir-mes-heures",
  },
  {
    words: ["collègue vole", "collègue qui vole", "vu quelqu'un voler", "vole dans la caisse"],
    text: "N'accusez personne devant les autres. Dites à votre responsable, en privé, ce que vous avez vu, avec le jour et l'heure. C'est lui qui s'en occupe.",
  },
  {
    words: [
      "repas du personnel",
      "repas gratuit",
      "manger au travail",
      "manger gratuit",
      "repas est gratuit",
      "repas est-il gratuit",
      "repas sont gratuits",
      "repas offert",
      "manger gratuitement",
      "manger au restaurant",
      "payer mon repas",
    ],
    when: (asked) =>
      / (?:allergique|allergie|intolerant|intolerante|vegetarien|vegetarienne) /.test(asked) &&
      / je /.test(asked) &&
      !/ (?:oublie|risque|servi|client|cliente) /.test(asked),
    text: "Le repas se voit avec votre responsable : gratuit ou non, il est compté sur votre fiche de paie. Une allergie ? Dites-le-lui, et au cuisinier, avant de manger, et lisez l'étiquette des produits.",
  },
  {
    // Tour 142 : souffrir au travail ne donnait rien. Visite à la demande du salarié : Code du travail, R4624-34.
    words: [
      "je suis épuisé",
      "je suis épuisée",
      "burn out",
      "mal au dos",
      "je craque",
      "je suis à bout",
      "trop de stress",
      "je dors plus",
      "je dors mal",
    ],
    when: cannotGoOn,
    unless: ["glissé", "tombé", "tombée", "accident", "blessé", "blessée", "chute"],
    text: "Ne restez pas seul avec ça : parlez-en à votre médecin, ou demandez une visite à la médecine du travail (numéro dans « Affichage du restaurant »). Des idées noires ? Appelez le 3114, gratuit, jour et nuit.",
    guide: "lire-laffichage-du-restaurant",
  },
  {
    // Servir n'est pas boire : la réponse du gérant parle du client (Code du travail, L4153-6).
    words: [],
    when: (asked) =>
      / (?:mineur|mineure|1[4-7] ans?) /.test(asked) &&
      / (?:servir|sert|serve|travailler|travaille|bar) /.test(asked) &&
      / (?:alcool|biere|vin|cocktail|bar) /.test(asked),
    unless: ["client", "clients", "cliente"],
    text: "Avant 18 ans, vous ne travaillez pas au service du bar. Une exception existe à 16 et 17 ans, en apprentissage ou en formation, si le restaurant a l'agrément. Dans le doute, dites-le à votre responsable ou à votre école.",
  },
  {
    // Service-Public F2216 (tour 150). Le soir a sa propre réponse, juste après.
    words: ["je suis mineur", "je suis mineure"],
    when: (asked) =>
      / 1[4-7] ans? /.test(asked) && / (?:combien|heure|semaine|dimanche|repos?|pause|droit|regle) /.test(asked),
    unless: ["porter", "nuit", "minuit", "soir", "tard", "finir", "finis", "alcool"],
    text: "À 16 ou 17 ans : 8 heures par jour et 35 heures par semaine au plus, 30 minutes de pause après 4 h 30, 12 heures de repos entre deux journées et deux jours de repos de suite. Votre planning dépasse ? Dites-le à votre responsable.",
    guide: "voir-mon-planning",
  },
  {
    // Service-Public F1688 et `team/planning.ts` (R3163-2).
    words: [],
    when: (asked) =>
      / (?:mineur|mineure|1[4-7] ans?) /.test(asked) &&
      / (?:nuit|minuit|soir|tard|finir|fini|2[0-3]|2[0-3]h) /.test(asked),
    unless: ["15 ans", "14 ans", "pause"],
    text: "À 16 ou 17 ans, pas de travail entre 22 h et 6 h. Dans un restaurant, l'inspection du travail peut autoriser jusqu'à 23 h 30, jamais plus tard. Avant 16 ans, la limite est 20 h. Un horaire dépasse ? Dites-le à votre responsable.",
  },
  {
    words: ["7 jours sur 7", "travailler 7 jours", "travaille 7 jours", "sept jours sur sept", "travailler sept jours"],
    text: "La loi interdit de faire travailler quelqu'un plus de 6 jours par semaine. Montrez votre planning à votre responsable. Rien ne change ? L'inspection du travail peut vous aider.",
    guide: "lire-laffichage-du-restaurant",
  },
  {
    words: ["versement a été annulé", "versement est annulé"],
    text: "Votre responsable avait noté le versement par erreur. Votre acompte reste accepté : vous ne l'avez simplement pas encore reçu. Demandez-lui quand il arrivera.",
    guide: "demander-un-acompte",
  },
  {
    words: ["acompte a été annulé", "acompte est annulé"],
    text: "Votre responsable a annulé cet acompte : l'argent n'arrivera pas, et rien ne sera retiré de votre paie. Demandez-lui pourquoi, puis refaites une demande si besoin.",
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
      "quand je suis payé",
      "que je suis payé",
      "que je suis payée",
      "quand on est payé",
      "pas reçu mon salaire",
      "pas reçu ma paie",
      "pas eu mon salaire",
      "pas eu ma paie",
      "pas reçu ma paye",
      "pas eu ma paye",
      "pas reçu la paye",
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
      "veut mon service",
      "veut mon shift",
      "prendre mon service",
    ],
    unless: [
      "plat",
      "produit",
      "par quoi",
      "désinfectant",
      "extincteur",
      "extincteurs",
      "ingrédient",
      "vinaigre",
      "sauce",
      "recette",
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
      "quitte mon travail",
      "quitte mon poste",
      "quitte mon boulot",
      "quitte le restaurant",
      "quitter mon poste",
      "quitter mon boulot",
      "arrêter de travailler ici",
      "préavis",
    ],
    unless: ["peur", "danger", "dangereux", "risque"],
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
    // v0.3177 : la reprise oubliée se dit depuis « Mes heures », comme un départ oublié.
    when: (asked) => / (?:oublie|pas) .*(?:repri|reprendre|fin de pause|fin de ma pause) /.test(asked),
    words: ["pause compte trop", "pause trop longue sur mes heures", "fin de pause oubliée"],
    text: "Fin de pause oubliée ? Dans « Mes heures », sous le jour, touchez « Dire mon heure de reprise » : votre responsable l'ajoute. Sinon, tout ce temps compte en pause.",
    guide: "voir-mes-heures",
  },
  {
    // Tour 162 : les « pourquoi ? » du salarié.
    words: [
      "planning est vide",
      "planning vide",
      "pas encore de planning",
      "rien sur mon planning",
      "planning pas publié",
    ],
    text: "Le plus souvent, votre responsable n'a pas encore publié cette semaine. Regardez aussi si vous êtes sur la bonne semaine. C'est pressé ? Demandez-lui vos horaires.",
    guide: "voir-mon-planning",
  },
  {
    words: [
      "planning a changé",
      "horaires ont changé",
      "horaire a changé",
      "a changé mon planning",
      "a changé mes horaires",
      "a changé mon horaire",
    ],
    text: "Seul votre responsable change le planning. En haut de la page, « Horaires modifiés » dit quels jours ont bougé. Vous ne pouvez pas ce jour-là ? Dites-le-lui tout de suite.",
    guide: "voir-mon-planning",
  },
  {
    words: [
      "demande est refusée",
      "demande est refusé",
      "demande refusée",
      "refusé ma demande",
      "acompte est refusé",
      "acompte refusé",
    ],
    unless: ["congé", "congés", "vacances"],
    text: "Votre responsable a dit non. S'il a écrit pourquoi, sa réponse est sous la demande. Parlez-lui, puis envoyez une autre demande : une autre date, ou un autre montant.",
  },
  {
    // `requestAdvance` (payroll-deductions.ts) : une demande par mois à la fois, paie du mois ouverte, contrat en cours.
    words: ["peux pas demander un acompte", "peux plus demander d'acompte", "acompte ne marche pas"],
    text: "Trois causes possibles : une demande pour ce mois attend déjà une réponse, la paie de ce mois est terminée (choisissez le suivant), ou votre contrat se termine. Le message rouge dit laquelle.",
    guide: "demander-un-acompte",
  },
  {
    words: ["document est refusé", "photo est refusée", "fichier est refusé", "justificatif est refusé"],
    text: "Le plus souvent, le fichier est trop lourd : 5 Mo au plus. Envoyez un PDF, ou prenez une nouvelle photo bien nette. Toujours refusé ? Donnez le papier à votre responsable.",
  },
  {
    words: ["pourquoi je dois signer", "obligé de signer", "à quoi sert la signature"],
    unless: ["avertissement", "rupture", "contrat"],
    text: "Quand vous pointez, la signature prouve que c'est bien vous. Sur vos heures ou un document, elle dit que vous êtes d'accord. Lisez avant de signer. Quelque chose est faux ? Ne signez pas et dites-le à votre responsable.",
  },
  {
    // Le nouveau mot de passe rouvre un compte protégé après trop d'essais (services/account/password-reset.ts).
    words: ["compte est bloqué", "compte bloqué", "trop d'essais"],
    text: "Après trop d'essais, ALTAIR protège votre compte. Attendez un peu, ou touchez « Mot de passe oublié » sur la page de connexion : un nouveau mot de passe le rouvre. Pas d'e-mail ? Demandez à votre responsable.",
    guide: "changer-mon-mot-de-passe",
  },
  {
    words: ["je reviens plus tôt", "rentrer plus tôt de vacances", "écourter mes vacances"],
    text: "Des vacances déjà acceptées ne se changent pas seul. Dites votre nouvelle date de retour à votre responsable : c'est lui qui corrige le planning.",
  },
  {
    // C. trav. L3121-28 et L3123-10 : heures supplémentaires demandées par l'employeur, refus possible à temps partiel.
    words: ["rester plus tard", "finir plus tard", "rester après mon service", "refuser des heures sup"],
    unless: ["fini", "terminé", "oublié"],
    text: "Votre employeur peut demander des heures en plus : elles se paient ou se récupèrent. À temps partiel, vous pouvez refuser si vous êtes prévenu moins de 3 jours avant. Un empêchement ? Dites-le tout de suite.",
  },
  {
    // C. trav. L3132-12 et R3132-5 : les restaurants peuvent donner le repos un autre jour que le dimanche.
    when: (asked) => / (?:refuse\w*|oblige\w*|droit) .*dimanche /.test(asked),
    words: ["refuser le dimanche"],
    unless: ["férié"],
    text: "Un restaurant peut ouvrir le dimanche et donner le repos un autre jour. Votre contrat dit que vous ne travaillez pas ce jour-là ? Il faut votre accord. Pas libre ? Notez-le dans Disponibilités et parlez-en à votre responsable.",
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
    words: ["je suis enceinte", "suis enceinte", "ma grossesse", "j'attends un bébé", "j'attends un enfant"],
    unless: ["manger", "boire", "goûter"],
    text: "Parlez-en à votre responsable quand vous êtes prête, et envoyez-lui le certificat du médecin. Vous pouvez aller aux examens obligatoires sans perdre de salaire, et la loi vous protège contre le licenciement.",
    guide: "envoyer-un-papier-a-mon-responsable",
  },
  {
    words: ["mutuelle", "visite médicale", "médecine du travail"],
    unless: ["obligatoire", "obligé", "obligée", "refuser"],
    text: "Demandez à votre responsable. Vos papiers arrivent ensuite dans vos documents.",
  },
  {
    words: ["accident", "blessé", "me suis coupé", "me suis brûlé", "ai glissé", "ai trébuché", "ai dérapé"],
    // « J'ai une entorse » : il s'agit de l'arrêt, pas d'un accident en cuisine.
    when: (asked) =>
      (someoneHurt(asked) !== null && !asked.includes(" ai une ")) ||
      / mal (?:au|a la|a l|aux) .*(?:chute|tombe|tombee|choc) /.test(asked),
    unless: ["à prévenir", "contact"],
    text: "Prévenez votre responsable tout de suite, même pour une petite blessure. En cas d'urgence, appelez le 15 ou le 112.",
  },
  {
    words: ["payé quand", "quand je suis payé", "date de paie"],
    unless: ["malade", "arrêt maladie"],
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
      "chef crie",
      "patron crie",
      "m'insulte",
      "insulté",
      "insultée",
      "me menace",
    ],
    text: "Ne gardez pas cela pour vous : parlez-en à une personne de confiance, à la médecine du travail ou à l'inspection du travail. En danger, appelez le 17.",
  },
  {
    words: ["formation", "entretien", "tenue", "uniforme", "prime"],
    unless: ["droit à une tenue", "ma paie", "ma paye", "mon salaire", "bulletin", "fiche de paie"],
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
    unless: [
      "appli",
      "application",
      "téléphone",
      "altair",
      "lien",
      "mot de passe",
      "code",
      "métro",
      "train",
      "bus",
      "voiture",
      "scooter",
      "vélo",
    ],
    text: "Prévenez votre responsable tout de suite, et n'utilisez plus l'appareil. Vous avez l'application HACCP ou une tablette en cuisine ? Touchez « Panne », puis dites ce que vous voyez.",
  },
  {
    words: ["règles d'hygiène", "règle d'hygiène", "hygiène en cuisine"],
    text: "Demandez à votre responsable les règles d'hygiène de la cuisine : il peut vous les faire lire et signer. En attendant : mains lavées souvent, tenue propre, plaie couverte, et prévenez si vous êtes malade.",
  },
  {
    words: ["temps de pause", "droit à une pause", "ma pause", "pause", "pas mangé"],
    unless: [
      "oublié",
      "reprendre",
      "repris",
      "pointer",
      "badger",
      "pointé",
      "comptée",
      "compté",
      "comptées",
      "déduite",
      "pause dure depuis",
    ],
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
      "combien je touche si je pars",
      "je touche quoi si je pars",
    ],
    unless: ["vacances", "congé", "congés"],
    text: "Le dernier jour, vous touchez votre salaire jusqu'à ce jour et vos congés pas pris : c'est le solde de tout compte. À la fin du contrat, un CDD ajoute souvent 10 %, sauf pour une saison. Demandez aussi le certificat de travail et l'attestation France Travail.",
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
    words: [
      "prend ma photo",
      "prend une photo",
      "me prend en photo",
      "photo de la borne",
      "photo quand je pointe",
      "photo de pointage",
      "demande une photo",
      "prenne ma photo",
      "prendre ma photo",
      "prendre en photo pour pointer",
    ],
    text: "La borne peut prendre une photo quand vous pointez, si votre restaurant l'a choisi : elle montre que c'est bien vous. Elle est effacée au bout de 31 jours.",
  },
  ...NOT_IN_ALTAIR.filter((a) => !a.gerant),
  ...JE_PEUX_SALARIE,
  ...IL_FAUT_SALARIE,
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
/** La question relue à l'oreille, pour la règle connue de la page d'aide ; `null` si elle est bien écrite. */
export const heardQuestion = (q: string) => aLOreille(enToutesLettres(q), isWord);
export const answerLang = (text: string) => (text.startsWith("ALTAIR is ") ? "en" : undefined);
/** Demande qu'ALTAIR ne couvre pas (« pourboire ») : la recherche générale le dit aussi, au lieu de « Aucun résultat ». */
export const missingAnswer = (q: string): string | null =>
  missingFor(` ${searchKey(q)} `, NOT_IN_ALTAIR)?.text ??
  emptyMeaning(q)?.text ??
  labelMeaning(q) ??
  beforeActing(enToutesLettres(q), BEFORE_ACTING)?.text ??
  null;

/** « Que veut dire Non fiable, dans Thermomètres » nomme une étiquette de cette page ; un titre recopié, une notification. */
function noticeOrState(written: string, mine: boolean) {
  const notice = noticeAsked(written, mine ? MY_NOTICES : NOTICES);
  const state = statesAsked(enToutesLettres(written), mine ? MY_STATES : STATES);
  const pasted = /notif|alerte|mail|re[cç]u/i.test(written) || (written.includes(":") && !/veut dire/i.test(written));
  return notice?.everyday && state?.placed && !pasted ? state : (notice ?? state);
}

/** Une étiquette ou une notification nommée dans la recherche rapide : la même réponse que l'aide, en une phrase (tour 223). */
function labelMeaning(q: string): string | null {
  if (/ bouton /.test(` ${searchKey(q)} `)) return null;
  const asked = noticeOrState(q, false);
  const [first, second] = asked?.list ?? [];
  if (!asked || !first) return null;
  // « En attente », sans dire où : le lexique répond.
  if (!asked.placed && GLOSSARY.some((t) => answerKey(t.term) === searchKey(asked.label))) return null;
  return second
    ? `« ${asked.label} » change de sens selon la page. Dites aussi où vous le voyez, par exemple « ${first.where} ».`
    : `« ${asked.label} » (${first.where}) : ${first.text}`;
}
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
  / (?:c est quoi|c quoi|a quoi (?:ca |cela )?ser(?:t|vent)|qu est ce|veut dire|veulent dire|signifi\w*|definition|expliqu\w*|comprend\w*|difference entre|sens? de) /;
/** « Pas compris le mot marge » : la personne montre le mot du doigt, même s'il est de tous les jours (tour 178). */
const WORD_SHOWN = / (?:le|ce|du) mot (?!de passe )(\w+) /;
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
  written: string,
  guides: readonly HelpGuide[],
  limit = 8,
  answers: readonly Answer[] = NOT_IN_ALTAIR,
): HelpHits {
  const empty = emptyMeaning(
    written,
    guides.every((g) => g.area === "salarie"),
  );
  if (empty)
    return { guides: guides.filter((g) => g.slug === empty.guide), terms: [], missing: empty.text, unknown: [] };
  const button = buttonHits(written, guides, limit, answers);
  // « Que veut dire À vérifier » : une étiquette, même si un guide cite aussi ce mot. « Le bouton … » reste un bouton.
  const state = button?.button?.sure ? null : stateHits(written, guides, limit, answers);
  if (state ?? button) return (state ?? button)!;
  const before = beforeHits(written, guides);
  if (before) return before;
  let hits = twoQuestions(written, guides, limit, answers) ?? search(written, guides, limit, answers);
  // Rien trouvé, et des mots mal écrits : les guides se cherchent aussi avec la question relue.
  if (hits.offTopic && !hits.missing) {
    const heard = heardQuestion(written);
    const again = heard && search(heard, guides, limit, answers);
    if (again && again.guides.length) hits = again;
  }
  if (hits.missing || hits.defined) return hits;
  const known = knownPhrase(written, guides);
  if (!known.length || hits.guides.slice(0, 3).some((g) => known.includes(g))) return hits;
  const list = [...known, ...hits.guides.filter((g) => !known.includes(g))].slice(0, limit);
  return {
    guides: list,
    sure: Math.min(list.length, known.length + (hits.sure ?? hits.guides.length)),
    terms: hits.terms,
    missing: null,
    unknown: [],
  };
}

/** « Est-ce que le client est prévenu ? » : oui ou non d'abord, puis le guide du geste (tour 219). */
function beforeHits(written: string, guides: readonly HelpGuide[]): HelpHits | null {
  const mine = guides.every((g) => g.area === "salarie");
  const found = beforeActing(enToutesLettres(written), mine ? MY_BEFORE_ACTING : BEFORE_ACTING);
  if (!found) return null;
  return { guides: guides.filter((g) => g.slug === found.guide), terms: [], missing: found.text, unknown: [] };
}

/** L'état nommé : son sens, puis le guide de ce qu'il faut faire. */
function stateHits(
  written: string,
  guides: readonly HelpGuide[],
  limit: number,
  answers: readonly Answer[],
): HelpHits | null {
  const mine = guides.every((g) => g.area === "salarie");
  // Le titre d'une notification d'abord : « Écart à valider » contient l'étiquette « Écart » (tour 216).
  const states = noticeOrState(written, mine);
  if (!states) return null;
  const label = searchKey(states.label);
  // « En attente », sans dire où : le lexique répond pour tous les écrans.
  if (!states.placed && GLOSSARY.some((t) => answerKey(t.term) === label)) return null;
  if (search(written, guides, limit, answers).missing) return null;
  const next = states.list.map((s) => guides.find((g) => g.slug === s.guide)).filter((g) => g !== undefined);
  const first = [...new Set([...next, ...knownPhrase(written, guides)])];
  return {
    guides: first.slice(0, limit),
    sure: Math.min(first.length, limit),
    terms: [],
    missing: null,
    unknown: [],
    states,
  };
}

/** Le bouton nommé : ses guides d'abord, dans l'ordre où la phrase entière les aurait rangés. */
function buttonHits(
  written: string,
  guides: readonly HelpGuide[],
  limit: number,
  answers: readonly Answer[],
): HelpHits | null {
  const found = buttonAsked(enToutesLettres(written), guides);
  if (!found) return null;
  const known = knownPhrase(written, guides);
  if (known.length && !found.uses.some((u) => known.includes(u.guide))) return null;
  // « C'est quoi le ticket moyen » demande un sens.
  if (!found.sure && wordsDefined(` ${searchKey(enToutesLettres(written))} `).length) return null;
  const of = (q: string, among: readonly HelpGuide[]) => search(q, among, guides.length, answers).guides;
  const mine = found.uses.map((u) => u.guide);
  const order = mine.length > 1 ? of(written, mine) : [];
  const rank = (g: HelpGuide) => (order.includes(g) ? order.indexOf(g) : order.length);
  const uses = [...found.uses].sort(
    (a, b) => titleHas(b.guide, found.about) - titleHas(a.guide, found.about) || rank(a.guide) - rank(b.guide),
  );
  const placed = titleHas(uses[0]!.guide, found.about) > 0;
  // Au-delà de cinq pages, ou quand la page nommée n'est aucune des siennes.
  const vague = !placed && (uses.length > 5 || (uses.length > 1 && found.about.length > 0));
  const list = uses.map((u) => u.guide).slice(0, Math.min(limit, 5));
  // « Pointer » n'est cité que dans « sans internet » : les guides que ce mot trouve seul viennent après, à part.
  const also = of(found.label, guides).filter((g) => !mine.includes(g));
  return {
    guides: [...list, ...also.slice(0, 2)].slice(0, limit),
    sure: list.length,
    terms: [],
    missing: null,
    unknown: [],
    button: { ...found, uses, here: placed, vague },
  };
}

/**
 * « Comment ajouter un frigo et comment imprimer une étiquette » : deux questions en une. Le premier guide de chacune, puis
 * leurs voisins (tour 207). Rien si l'une des deux a sa propre réponse, n'est pas sûre ou mène au même guide.
 */
const ET_AUSSI =
  /[,.?!;]? +(?:et|puis?) +(?:aussi +|en plus? +|apr[eè]s +)?(?=(?:comment|o[uù]|combien) |(?:envoyer|imprimer|faire|ajouter|changer|voir|commander|supprimer|modifier|poser|demander) )|[.?!;] +(?=(?:et +)?(?:comment|o[uù]|combien) )/i;
function twoQuestions(
  written: string,
  guides: readonly HelpGuide[],
  limit: number,
  answers: readonly Answer[],
): HelpHits | null {
  const parts = written.split(ET_AUSSI).map((p) => p.trim());
  if (parts.length !== 2 || parts.some((p) => p.split(/\s+/).length < 3)) return null;
  if (missingFor(` ${searchKey(enToutesLettres(written))} `, answers)) return null;
  const [a, b] = parts.map((p) => search(p, guides, limit, answers));
  if ([a!, b!].some((h) => h.missing || h.defined || !h.guides.length)) return null;
  const first = [a!.guides[0]!, b!.guides[0]!];
  if (first[0] === first[1]) return null;
  const rest = [...a!.guides.slice(1, 3), ...b!.guides.slice(1, 3)].filter((g) => !first.includes(g));
  return {
    guides: [...new Set([...first, ...rest])].slice(0, limit),
    sure: 2,
    terms: [],
    missing: null,
    unknown: [],
  };
}

/** « Qui fait quoi » n'a que des petits mots : une phrase connue, tapée telle quelle, mène toujours à son guide (tour 174). */
let phraseOwners: Map<string, string[]> | undefined;
function knownPhrase(written: string, guides: readonly HelpGuide[]): HelpGuide[] {
  phraseOwners ??= HELP_GUIDES.reduce((map, g) => {
    for (const p of phrasesOf(g.slug)) map.set(searchKey(p), [...(map.get(searchKey(p)) ?? []), g.slug]);
    return map;
  }, new Map<string, string[]>());
  const key = searchKey(written);
  const slugs = phraseOwners.get(key) ?? [];
  return guides.filter((g) => slugs.includes(g.slug) && FIRST_ONLY_IF[g.slug]?.test(` ${key} `) !== false);
}

/** « C'est quoi un avoir ? » : le mot nommé suffit, ses voisins embrouillent (tour 165). */
function wordsDefined(asked: string): GlossaryTerm[] {
  const shown = WORD_SHOWN.exec(asked)?.[1];
  return shown
    ? GLOSSARY.filter((t) => [t.term, ...t.words].some((w) => answerKey(w) === shown))
    : DEFINES.test(asked)
      ? GLOSSARY.filter((t) => names(asked, t))
      : [];
}

/** « Mon patron veut me payer au noir », tapé par un chef de cuisine dans l'espace du responsable (tour 247). */
const answerTo = (asked: string, answers: readonly Answer[]) =>
  (answers === NOT_IN_ALTAIR && asEmployee(asked) ? missingFor(asked, SALARIE_ANSWERS) : null) ??
  missingFor(asked, answers);

function search(written: string, guides: readonly HelpGuide[], limit: number, answers: readonly Answer[]): HelpHits {
  const raw = enToutesLettres(written);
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
  // « Le poulé sen mauvai » : sans réponse, la question mal écrite est relue à l'oreille (tour 187).
  const heardAs = missingFor(asked, answers) ? null : aLOreille(raw, isWord);
  const missing = answerTo(heardAs ? ` ${searchKey(heardAs)} ` : asked, answers);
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
  const defined = wordsDefined(asked);
  const terms = defined.length
    ? defined.slice(0, 2)
    : useful.length
      ? rank(GLOSSARY, (t) => indexed(t.term, t.words))
          .filter(
            (r) => names(asked, r.x) || (DEFINES.test(asked) ? r.share >= 0.75 : all.length < 3 && r.share >= 0.99),
          )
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
  const meaning = defined.length ? { ...NOTHING, terms, defined: true } : null;
  if (!exact && (!heard || off < OFF_MAYBE)) return meaning ?? { ...NOTHING, offTopic: true };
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
  if (!exact && off < (lost.length ? OFF_LIMIT_UNKNOWN : OFF_LIMIT)) {
    if (meaning) return meaning;
    return off < (lost.length ? OFF_MAYBE_UNKNOWN : OFF_MAYBE)
      ? { ...NOTHING, offTopic: true }
      : { ...NOTHING, offTopic: true, unknown, maybe: found.slice(0, 3) };
  }
  // « Que veut dire EBE ? » : sous le sens du mot, seulement les guides qui parlent de lui, jamais « Dire qu'une panne dure ».
  const about = defined.length
    ? useful.filter((x) =>
        defined.some((t) =>
          answerKey([t.term, ...t.words].join(" "))
            .split(" ")
            .includes(x),
        ),
      )
    : [];
  const near = about.length ? found.filter((g) => about.some((x) => wordScore(x, once(g, guideIndex)) > 0)) : found;
  const list = saferFirst(asked, near).slice(0, limit);
  return {
    guides: list,
    sure: sure(list),
    terms,
    defined: defined.length > 0,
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
const FIRST_ONLY_IF: Readonly<Record<string, RegExp | undefined>> = { ...NO_RETURN, ...ALTAIR_BILLING, ...SOCIAL_ONLY };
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
  hits.missing || hits.button || hits.states || (hits.defined && hits.guides.length)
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

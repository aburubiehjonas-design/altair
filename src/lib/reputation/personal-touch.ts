/**
 * Phrase personnalisée d'une réponse d'avis (v0.569, demande du porteur du 18/12/2026 : « que les réponses soient
 * personnalisées par rapport à l'avis laissé par le client »). Entièrement déterministe, sans IA payante : ALTAIR repère
 * dans le texte de l'avis ce dont parle le client (service, plats, attente…) et si chaque passage est un compliment ou un
 * reproche, puis écrit une phrase qui y répond. La tournure change d'un avis à l'autre (choisie à partir du texte), pour
 * que deux réponses ne se ressemblent pas mot pour mot.
 */
import type { ReviewTheme } from "./rules";

type Lang = "fr" | "en";

/** Ce qu'on remercie, quand ce n'est pas le même mot que ce qu'on regrette (« ravis que l'attente vous ait plu »). */
const PRAISE_PHRASE: Record<Lang, Partial<Record<ReviewTheme, string>>> = {
  fr: { attente: "la rapidité" },
  en: { attente: "the prompt service" },
};

const PHRASE: Record<Lang, Record<ReviewTheme, string>> = {
  fr: {
    service: "le service",
    attente: "l'attente",
    cuisine: "les plats",
    prix: "les prix",
    quantite: "les portions",
    ambiance: "l'ambiance",
    proprete: "la propreté",
    reservation: "la réservation",
  },
  en: {
    service: "the service",
    attente: "the wait",
    cuisine: "the food",
    prix: "the prices",
    quantite: "the portions",
    ambiance: "the atmosphere",
    proprete: "cleanliness",
    reservation: "the booking",
  },
};

/** Mots des thèmes (sans accents), repris de la liste des thèmes : un passage qui en contient un parle de ce thème. */
const THEME_WORDS: Record<ReviewTheme, readonly string[]> = {
  service: [
    "service",
    "serveur",
    "serveuse",
    "accueil",
    "accueillant",
    "personnel",
    "equipe",
    "aimable",
    "souriant",
    "sympathique",
    "desagreable",
    "impoli",
    "staff",
    "waiter",
    "friendly",
    "rude",
  ],
  attente: [
    "attente",
    "attendu",
    "attendre",
    "long",
    "longue",
    "lent",
    "lente",
    "lenteur",
    "rapide",
    "rapidement",
    "retard",
    "oublie",
    "slow",
    "wait",
    "waited",
  ],
  cuisine: [
    "salee",
    "plat",
    "plats",
    "cuisine",
    "delicieux",
    "delicieuse",
    "savoureux",
    "gout",
    "fade",
    "tiede",
    "repas",
    "froid",
    "froide",
    "cuisson",
    "cuit",
    "frais",
    "fraiche",
    "dessert",
    "entree",
    "viande",
    "poisson",
    "food",
    "tasty",
    "delicious",
  ],
  prix: ["prix", "cher", "chere", "addition", "tarif", "tarifs", "abordable", "expensive", "price", "cheap"],
  quantite: ["portion", "portions", "quantite", "copieux", "copieuse", "genereux", "genereuse", "faim"],
  ambiance: [
    "ambiance",
    "cadre",
    "decor",
    "deco",
    "bruit",
    "bruyant",
    "bruyante",
    "musique",
    "calme",
    "chaleureux",
    "terrasse",
    "atmosphere",
    "noisy",
    "cosy",
  ],
  proprete: ["proprete", "propre", "sale", "sales", "salete", "toilettes", "wc", "hygiene", "dirty", "clean"],
  // « table » et « complet » seuls (« une bonne table », « petit déjeuner complet ») ne parlent pas de la réservation.
  reservation: ["reservation", "reserve", "booking"],
};

/** Mots de négation ou d'excès : seuls, ils ne font pas un reproche (« pas d'attente », « je n'ai pas attendu »). */
const NEGATION = ["pas", "ne", "n", "trop", "jamais", "rien", "not", "never"];

const NEGATIVE = [
  "decu",
  "decue",
  "decus",
  "decues",
  "decevant",
  "decevante",
  "dommage",
  "mauvais",
  "mauvaise",
  "froid",
  "froide",
  "long",
  "longue",
  "lent",
  "lente",
  "lenteur",
  "sale",
  "sales",
  "bruyant",
  "bruyante",
  "moyen",
  "moyenne",
  "fade",
  "tiede",
  "oublie",
  "oubliee",
  "impoli",
  "desagreable",
  "horrible",
  "nul",
  "nulle",
  "retard",
  "cher",
  "chere",
  "regret",
  "helas",
  "malheureusement",
  "bemol",
  "deception",
  "catastrophique",
  "infect",
  "infecte",
  "immangeable",
  "minuscule",
  "minuscules",
  "bad",
  "slow",
  "cold",
  "rude",
  "dirty",
  "noisy",
  "expensive",
  "disappointed",
  "disappointing",
  "poor",
];
const POSITIVE = [
  "bon",
  "bonne",
  "bons",
  "bonnes",
  "excellent",
  "excellente",
  "super",
  "top",
  "delicieux",
  "delicieuse",
  "parfait",
  "parfaite",
  "genial",
  "geniale",
  "adore",
  "aime",
  "merci",
  "aimable",
  "chaleureux",
  "chaleureuse",
  "rapide",
  "rapidement",
  "copieux",
  "copieuse",
  "genereux",
  "genereuse",
  "frais",
  "fraiche",
  "sympa",
  "sympathique",
  "accueillant",
  "accueillante",
  "souriant",
  "souriante",
  "recommande",
  "bravo",
  "magnifique",
  "joli",
  "jolie",
  "beau",
  "belle",
  "charmant",
  "charmante",
  "savoureux",
  "savoureuse",
  "incroyable",
  "ravi",
  "ravie",
  "agreable",
  "propre",
  "calme",
  "abordable",
  "good",
  "great",
  "excellent",
  "perfect",
  "delicious",
  "tasty",
  "friendly",
  "lovely",
  "amazing",
  "clean",
  "cosy",
  "fast",
  "quick",
  "nice",
];
/** Tournures négatives qui veulent dire du bien (en plus de « pas cher », « jamais déçu », reconnues par `NOT_BAD`). */
const POSITIVE_PHRASES = [
  " pas mal ",
  " rien a redire ",
  " rien a reprocher ",
  " pas d attente ",
  " sans attente ",
  " aucune attente ",
  " pas attendu ",
  " sans attendre ",
  " no wait ",
  " aucun bemol ",
  " sans bemol ",
  " pas de bemol ",
];
/** Excès et manques : un vrai reproche, même dans un avis de 4 ou 5 étoiles. */
const NEGATIVE_PHRASES = [
  " trop salee ",
  " trop cuit ",
  " trop cuite ",
  " trop cuits ",
  " trop de bruit ",
  " trop d attente ",
  " trop attendu ",
  " pas mal d attente ",
  " pas assez ",
  " trop peu ",
];

const ADVERB = "(?:(?:tres|trop|si|assez|aussi|vraiment|du tout|ete|etait|des plus|very|so|that|too|at all) )*";
/** « pas bon », « pas très aimable » : un compliment nié est un reproche. */
const NOT_GOOD = new RegExp(` (?:pas|ni|not) ${ADVERB}(?:${POSITIVE.join("|")}) `);
/** « pas trop long », « jamais déçus » : un reproche nié est un compliment. */
const NOT_BAD = new RegExp(` (?:pas|jamais|aucunement|not|never) ${ADVERB}(?:${NEGATIVE.join("|")}) `);

/** Un plat « trop sale » tapé sans accent parle du sel, sauf quand le passage parle vraiment de propreté. */
const DIRT =
  / (?:toilettes?|wc|sols?|tables?|salles?|verres?|assiettes?|couverts?|vaisselle|nappes?|hygiene|proprete) /;

/**
 * Texte d'un avis pour la recherche de mots : minuscules sans accents, entouré d'espaces. « salé » devient « salee »
 * (cuisine) avant de perdre son accent, pour ne jamais être lu comme « sale » (propreté) ; « au long de » est retiré
 * (« tout au long du repas » ne parle pas d'attente).
 */
export function reviewPlain(s: string): string {
  const p = ` ${s
    .toLowerCase()
    .normalize("NFC")
    .replace(/(?<!\p{L})salé(?:e|s|es)?(?!\p{L})/gu, "salee")
    .replace(/œ/g, "oe")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `.replace(/ au long /g, " ");
  return DIRT.test(p) ? p : p.replace(/ trop sales? /g, " trop salee ");
}

const has = (p: string, words: readonly string[]) => words.some((w) => p.includes(` ${w} `));
const count = (p: string, words: readonly string[]) => words.filter((w) => p.includes(` ${w} `)).length;

/**
 * Passages de l'avis : phrases, coupées aussi sur « mais » / « but » (« plats délicieux mais service lent ») et avant
 * « seul bémol », « dommage », « malheureusement » (« très bon repas, seul bémol le bruit »).
 */
function clauses(text: string): string[] {
  return text
    .normalize("NFC")
    .replace(/(?<!\p{L})dommage,? (?:car|parce qu(?:e |['’]))/giu, " ; ")
    .split(
      /[.!?;\n]+|\s(?:mais|but|par contre|cependant|however)\s|(?<!(?:pas de|aucun|sans|zéro)\s)(?<!\p{L})(?=(?:(?:seul|petit|unique)\s+)*b[ée]mol(?!\p{L})|(?:dommage|hélas|malheureusement)(?!\p{L}))/iu,
    )
    .map((c) => c.trim())
    .filter(Boolean);
}

export type ReviewFeel = { praised: ReviewTheme[]; regretted: ReviewTheme[] };

/**
 * Un passage de l'avis : compliment, reproche, ou rien de sûr (null, on n'en parle pas dans la réponse). Un passage neutre
 * suit la note (4-5 ★ : aimé, 1-2 ★ : regretté). Une simple négation ne suffit jamais à y voir un reproche dans un bon
 * avis, ni un compliment dans un avis de 3 ★ ou moins.
 */
function feelOf(p: string, rating: number): "good" | "bad" | null {
  if (NEGATIVE_PHRASES.some((x) => p.includes(x))) return "bad";
  const goodPhrase = POSITIVE_PHRASES.some((x) => p.includes(x)) || NOT_BAD.test(p);
  if (!goodPhrase && NOT_GOOD.test(p)) return "bad";
  const neg = goodPhrase ? 0 : count(p, NEGATIVE);
  const pos = count(p, POSITIVE) + (goodPhrase ? 1 : 0);
  const negation = !goodPhrase && has(p, NEGATION);
  if (neg > pos) return "bad";
  if (rating >= 4) return pos > neg || !negation ? "good" : null;
  if (pos > neg && !negation) return "good";
  return rating <= 2 ? "bad" : null;
}

/** « Long comptoir en zinc », « froid dehors mais chaleureux dedans » : ni attente, ni plat froid. */
const WAITING =
  / (?:service|attente|attendu|attendre|temps|delai|commande|servis?|trop|tres|peu|minutes?|heures?|plats?) /;
const COLD_WEATHER = / (?:dehors|exterieur|hiver|terrasse|salle|faisait|fait) /;
const COLD_FOOD = / (?:plats?|viande|poisson|cuisine|assiettes?|repas|entrees?|desserts?|servie?s?) /;
function withoutFalseFriends(p: string, rating: number): string {
  let out = p;
  if (rating >= 4 && !WAITING.test(out)) out = out.replace(/ long(?:ue)? /g, " ");
  if (COLD_WEATHER.test(out) && !COLD_FOOD.test(out)) out = out.replace(/ froide? /g, " ");
  return out;
}
/** On ne remercie pour la rapidité que si le client en parle : « un peu d'attente » n'est pas un compliment. */
const FAST = / (?:rapides?|rapidement|rapidite|vite|prompt|promptly|fast|quick|quickly) /;
const NO_WAIT = / (?:pas|sans|aucune|no|peu) (?:d )?(?:attente|attendu|attendre|wait) /;
const SOME_WAIT = / un peu (?:trop )?(?:d attente|attendu|long|longue|lent|lente) /;
const EASY = / (?:facile|facilement|simple|pratique|easy) /;
const QUIET = / (?:sans|pas de|peu de|aucun) bruit /;
const PLEASANT_PLACE = THEME_WORDS.ambiance.filter((w) => !["bruit", "bruyant", "bruyante", "noisy"].includes(w));
function reallyPraised(t: ReviewTheme, p: string): boolean {
  if (t === "attente") return !SOME_WAIT.test(p) && (FAST.test(p) || NO_WAIT.test(p) || NOT_BAD.test(p));
  if (t === "reservation") return EASY.test(p);
  if (t === "ambiance") return has(p, PLEASANT_PLACE) || QUIET.test(p) || NOT_BAD.test(p);
  return true;
}

/** Ce que le client a aimé et regretté, thème par thème. */
export function reviewFeel(text: string | null, rating: number): ReviewFeel {
  const praised = new Set<ReviewTheme>(),
    regretted = new Set<ReviewTheme>();
  if (!text?.trim()) return { praised: [], regretted: [] };
  for (const c of clauses(text)) {
    const p = withoutFalseFriends(reviewPlain(c), rating);
    const themes = (Object.keys(THEME_WORDS) as ReviewTheme[]).filter((t) => has(p, THEME_WORDS[t]));
    if (!themes.length) continue;
    const feel = feelOf(p, rating);
    for (const t of themes) {
      if (t === "attente" && SOME_WAIT.test(p)) regretted.add(t);
      else if (feel === "good") {
        if (reallyPraised(t, p)) praised.add(t);
      } else if (feel === "bad") regretted.add(t);
    }
  }
  for (const t of regretted) praised.delete(t);
  return { praised: [...praised].slice(0, 3), regretted: [...regretted].slice(0, 3) };
}

const joinFr = (xs: string[]) =>
  xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} et ${xs[xs.length - 1]}`;
const joinEn = (xs: string[]) =>
  xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

/** Choix stable d'une tournure à partir du texte de l'avis (même avis : même phrase). */
function pick<T>(variants: readonly T[], seed: string): T {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return variants[h % variants.length]!;
}

/**
 * Phrase personnalisée (vide si l'avis n'a pas de texte ou ne parle d'aucun thème reconnu) : un remerciement sur ce que
 * le client a aimé, et des excuses sur ce qu'il a regretté.
 */
export function personalTouch(r: { rating: number; text: string | null }, lang: Lang = "fr"): string {
  const { praised, regretted } = reviewFeel(r.text, r.rating);
  if (!praised.length && !regretted.length) return "";
  const seed = r.text ?? "";
  const P = PHRASE[lang];
  const out: string[] = [];
  if (praised.length) {
    const x = (lang === "en" ? joinEn : joinFr)(praised.map((t) => PRAISE_PHRASE[lang][t] ?? P[t]));
    const plural = praised.length > 1 || /^(les|the) /.test(x);
    out.push(
      lang === "en"
        ? pick(
            [
              `We are delighted you enjoyed ${x}.`,
              `Your comments about ${x} mean a lot to us.`,
              `It means a lot that ${x} stood out for you.`,
            ],
            seed,
          )
        : pick(
            [
              `Nous sommes ravis que ${x} vous ${plural ? "aient" : "ait"} plu.`,
              `Vos mots sur ${x} nous touchent beaucoup.`,
              `Cela nous fait très plaisir que vous ayez apprécié ${x}.`,
            ],
            seed,
          ),
    );
  }
  if (regretted.length) {
    const x = (lang === "en" ? joinEn : joinFr)(regretted.map((t) => P[t]));
    out.push(
      lang === "en"
        ? pick(
            [
              `We are sorry about ${x}: it has been noted and we are working on it.`,
              `Your comment about ${x} has been passed on to the team so we can do better.`,
              `Thank you for telling us about ${x}; we are taking it seriously.`,
            ],
            `${seed}!`,
          )
        : pick(
            [
              `Nous sommes désolés pour ${x} : c'est noté et nous y travaillons.`,
              `Votre remarque sur ${x} est bien transmise à l'équipe pour faire mieux.`,
              `Merci de nous avoir signalé ce qui n'allait pas pour ${x} : nous le prenons très au sérieux.`,
            ],
            `${seed}!`,
          ),
    );
  }
  return out.join(" ");
}

/**
 * Glisse la phrase personnalisée dans une réponse type : à la place du marqueur {perso} s'il est présent, sinon après le
 * premier paragraphe (ou la première phrase quand la réponse tient en un paragraphe).
 */
export function insertTouch(body: string, touch: string): string {
  if (body.includes("{perso}"))
    return body
      .split("{perso}")
      .join(touch)
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  if (!touch) return body;
  const paras = body.split(/\n\s*\n/);
  if (paras.length > 1) return [paras[0], touch, ...paras.slice(1)].join("\n\n");
  const m = /[.!?…](\s+)/.exec(body);
  if (!m) return `${body} ${touch}`;
  const at = m.index + 1;
  return `${body.slice(0, at)} ${touch}${body.slice(at)}`;
}

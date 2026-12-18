/**
 * Phrase personnalisée d'une réponse d'avis (v0.569, demande du porteur du 18/12/2026 : « que les réponses soient
 * personnalisées par rapport à l'avis laissé par le client »). Entièrement déterministe, sans IA payante : ALTAIR repère
 * dans le texte de l'avis ce dont parle le client (service, plats, attente…) et si chaque passage est un compliment ou un
 * reproche, puis écrit une phrase qui y répond. La tournure change d'un avis à l'autre (choisie à partir du texte), pour
 * que deux réponses ne se ressemblent pas mot pour mot.
 */
import type { ReviewTheme } from "./rules";

type Lang = "fr" | "en";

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
  reservation: ["reservation", "reserve", "table", "complet", "booking"],
};

const NEGATIVE = [
  "pas",
  "ne",
  "n",
  "trop",
  "decu",
  "decue",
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
  "jamais",
  "rien",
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
  "bad",
  "not",
  "slow",
  "cold",
  "rude",
  "dirty",
  "noisy",
  "expensive",
  "disappointed",
  "disappointing",
  "poor",
  "never",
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
/** « pas mal », « pas cher », « jamais déçu » : tournures négatives qui veulent dire du bien. */
const POSITIVE_PHRASES = [
  " pas mal ",
  " pas cher ",
  " pas chere ",
  " jamais decu ",
  " jamais decue ",
  " rien a redire ",
  " not bad ",
];

const plain = (s: string) =>
  ` ${s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;

const has = (p: string, words: readonly string[]) => words.some((w) => p.includes(` ${w} `));
const count = (p: string, words: readonly string[]) => words.filter((w) => p.includes(` ${w} `)).length;

/** Passages de l'avis : phrases, coupées aussi sur « mais » / « but » (« plats délicieux mais service lent »). */
function clauses(text: string): string[] {
  return text
    .split(/[.!?;\n]+|\s(?:mais|but|par contre|cependant|however)\s/i)
    .map((c) => c.trim())
    .filter(Boolean);
}

export type ReviewFeel = { praised: ReviewTheme[]; regretted: ReviewTheme[] };

/** Ce que le client a aimé et regretté, thème par thème. Un passage neutre suit la note (4-5 ★ : aimé, 1-2 ★ : regretté). */
export function reviewFeel(text: string | null, rating: number): ReviewFeel {
  const praised = new Set<ReviewTheme>(),
    regretted = new Set<ReviewTheme>();
  if (!text?.trim()) return { praised: [], regretted: [] };
  for (const c of clauses(text)) {
    const p = plain(c);
    const themes = (Object.keys(THEME_WORDS) as ReviewTheme[]).filter((t) => has(p, THEME_WORDS[t]));
    if (!themes.length) continue;
    const goodPhrase = POSITIVE_PHRASES.some((x) => p.includes(x));
    const neg = goodPhrase ? 0 : count(p, NEGATIVE);
    const pos = count(p, POSITIVE) + (goodPhrase ? 1 : 0);
    const feel = neg > pos ? "bad" : pos > neg ? "good" : rating >= 4 ? "good" : rating <= 2 ? "bad" : null;
    for (const t of themes) {
      if (feel === "good") praised.add(t);
      else if (feel === "bad") regretted.add(t);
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
    const x = (lang === "en" ? joinEn : joinFr)(praised.map((t) => P[t]));
    const plural = praised.length > 1 || /^(les|the) /.test(x);
    out.push(
      lang === "en"
        ? pick(
            [
              `We are delighted you enjoyed ${x}.`,
              `Thank you for your kind words about ${x}: the whole team will be happy to read them.`,
              `It means a lot that ${x} stood out for you.`,
            ],
            seed,
          )
        : pick(
            [
              `Nous sommes ravis que ${x} vous ${plural ? "aient" : "ait"} plu.`,
              `Merci pour vos mots sur ${x} : toute l'équipe sera heureuse de les lire.`,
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

/**
 * Sécurité des réponses publiées sans relecture (v0.611.4, audit Marketing du 19/12/2026, MKX-01 à 04).
 * Fonctions pures, sans dépendance : utilisables côté serveur (publication automatique, enregistrement des modèles)
 * comme côté client.
 *
 * - Marqueur non remplacé (« @[Prénom] », « [Nom] », « {{prenom}} », « {prenom} ») : jamais publié.
 * - Réponse qui cite une autre note que celle de l'avis (« 3 étoiles » sur un avis 2 ★) : jamais publiée.
 * - Avis 1 à 3 ★ sensible (facturation, hygiène, intoxication, allergie, malaise, discrimination, menace juridique) : à relire.
 * - Avis écrit dans une autre langue que la réponse : à relire (ou réponse ALTAIR écrite dans la langue de l'avis).
 */

/** Marqueurs restés tels quels : @[…], […] avec des lettres, {{…}}, {…}. */
const MARKER_RE = /@\[[^\]\n]{0,40}\]|\[[^\]\n]*[A-Za-zÀ-ÿ][^\]\n]{0,38}\]|\{\{[^}\n]{0,40}\}\}|\{[^{}\n]{0,40}\}/g;

export function leftoverMarkers(text: string | null | undefined): string[] {
  if (!text) return [];
  return [...new Set(text.match(MARKER_RE) ?? [])];
}
export const hasLeftoverMarker = (text: string | null | undefined) => leftoverMarkers(text).length > 0;

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/[\u2018\u2019\u02BC]/g, "'");

const NUM: Record<string, number> = {
  un: 1,
  une: 1,
  one: 1,
  deux: 2,
  two: 2,
  trois: 3,
  three: 3,
  quatre: 4,
  four: 4,
  cinq: 5,
  five: 5,
};

/** Notes citées dans un texte (« 3 étoiles », « cinq étoiles », « 5 stars », « 4★ », « 4/5 »). */
export function citedRatings(text: string | null | undefined): number[] {
  if (!text) return [];
  const t = norm(text);
  const out = new Set<number>();
  const re =
    /(?:^|[^a-z0-9])([1-5]|un|une|one|deux|two|trois|three|quatre|four|cinq|five)\s*(?:-\s*)?(?:etoiles?|stars?|★|\/\s*5)(?![a-z])/g;
  for (const m of t.matchAll(re)) {
    const v = /^\d$/.test(m[1]!) ? Number(m[1]) : NUM[m[1]!];
    if (v) out.add(v);
  }
  return [...out].sort();
}

/** Notes citées qui ne sont pas celle de l'avis. */
export function ratingMismatch(text: string | null | undefined, rating: number): number[] {
  return citedRatings(text).filter((n) => n !== Math.round(rating));
}

/**
 * Sujets qui demandent toujours une personne (jamais de réponse automatique). `words` : débuts de mot, sans accents ;
 * `patterns` : tournures où le début du mot ne suffit pas (« volé » mais pas « volaille »). Dans le doute, l'avis est retenu.
 */
export const SENSITIVE_TOPICS: { code: string; label: string; words: string[]; patterns?: RegExp[] }[] = [
  {
    code: "facturation",
    label: "facturation",
    words: [
      "surfactur",
      "factur",
      "facture deux fois",
      "debite deux fois",
      "trop paye",
      "arnaque",
      "escroc",
      "rembourse",
      "overcharg",
      "charged twice",
      "charged us",
      "double charg",
      "refund",
      "scam",
      "rip off",
      "ripoff",
      "rip-off",
      "the bill",
      "our bill",
      "trop percu",
      "double debit",
      "double paiement",
      "double prelevement",
    ],
    // « débité 2 fois », sans retenir « payer deux fois plus cher ».
    patterns: [
      /\b(?:debit|prelev|pay|encaiss|compt|charged)\w* (?:\w+ ){0,3}(?:2|3|deux|trois|two|plusieurs) (?:fois|times)\b(?! (?:plus|moins|trop|more|the))/,
    ],
  },
  {
    code: "hygiene",
    label: "hygiène ou santé",
    words: [
      "intoxi",
      "malade",
      "vomi",
      "diarrh",
      "gastro",
      "cafard",
      "blatte",
      "souris",
      "insecte",
      "cheveu dans",
      "poil dans",
      "hygien",
      "food poisoning",
      "poisoning",
      "sick",
      "vomit",
      "cockroach",
      "roach",
      "mouse",
      "mice",
      "rat ",
      "hair in",
      "insect",
      "hygiene",
      "unhygien",
      "filthy",
      "asticot",
      "moucheron",
      "punaise",
      "moisi",
      "perime",
      "avarie",
      "mouldy",
      "moldy",
      "maggot",
    ],
    patterns: [
      /\brats?\b/,
      /(?<!bateau[x]?[ -])\bmouches?\b/,
      /\b(?:cheveux?|poils?|hairs?)\b[^.]{0,20}\b(?:dans|sur|in|on)\b/,
      /\b(?:trouve|decouvert|avait|avec|found)\b[^.]{0,20}\b(?:cheveux?|poils?|hairs?)\b/,
      /\b(?:fly|flies|bugs?) in\b/,
      /\b(?:bouts?|morceaux?|eclats?) d[e'] ?(?:verre|plastique|metal|ferraille)\b/,
    ],
  },
  {
    code: "allergie",
    label: "allergie",
    words: [
      "allerg",
      "anaphyla",
      "arachide",
      "cacahuete",
      "coeliaque",
      "celiac",
      "peanut",
      "epipen",
      "gluten",
      "intoleran",
      "lactose",
    ],
  },
  {
    code: "malaise",
    label: "malaise ou urgence",
    words: [
      "malaise",
      "ambulance",
      "urgences",
      "hopital",
      "pompiers",
      "samu",
      "hospital",
      "emergency",
      "fainted",
      "evanoui",
      "etrangle",
      "choked",
      "choking",
    ],
    // « s'est étouffée », sans retenir « une chaleur étouffante » ni un plat « à l'étouffée ».
    patterns: [/(?<!a l')\betouff(?:er|ee?s?)\b/],
  },
  {
    code: "conflit",
    label: "conflit, discrimination ou plainte",
    words: [
      "racis",
      "discrimin",
      "insult",
      "agress",
      "harcel",
      "menace",
      "violence",
      "police",
      "avocat",
      "plainte",
      "dgccrf",
      "harass",
      "threat",
      "lawyer",
      "assault",
      "rude",
      "insulted",
      "homophob",
      "transphob",
      "xenophob",
      "islamophob",
      "grossophob",
      "antisemit",
      "sexis",
      "misogyn",
      "attouchement",
      "tribunal",
      "huissier",
      "mise en demeure",
      "pickpocket",
      "stolen",
      "stole ",
    ],
    // Vol : « on m'a volé mon sac », « c'est du vol », sans retenir « volaille » ni « à la volée ».
    patterns: [
      /(?<!a la )\bvol(?:ee?s?|eurs?|euses?)\b/,
      /\bfai(?:t|re|sait) voler\b/,
      /\b(?:du|le|un) vol\b(?! au vent|-au-vent)/,
    ],
  },
];

export function sensitiveTopics(reviewText: string | null | undefined): { code: string; label: string }[] {
  if (!reviewText) return [];
  const t = ` ${norm(reviewText)
    .replace(/[^a-z0-9'/ -]+/g, " ")
    .replace(/\s+/g, " ")} `;
  return SENSITIVE_TOPICS.filter(
    (s) => s.words.some((w) => t.includes(` ${w}`)) || s.patterns?.some((p) => p.test(t)),
  ).map(({ code, label }) => ({
    code,
    label,
  }));
}

const FR_WORDS = new Set(
  "le la les un une des et est tres pas pour avec nous vous il elle mais tout bien bon tres plat service etait sont plus que qui dans au aux du ce cette c'est j'ai on".split(
    " ",
  ),
);
const EN_WORDS = new Set(
  "the and was is very not for with we you it but all good great food service were are more than that which in of this it's i we've i've our my they had".split(
    " ",
  ),
);

/**
 * Langue d'un avis (français ou anglais) d'après ses mots courants. Un texte traduit par Google garde l'original après
 * « (Original) ». null : trop court ou indécis.
 */
export function reviewLanguage(text: string | null | undefined): "fr" | "en" | null {
  if (!text) return null;
  const original = text.split(/\(Original\)/i).pop() ?? text;
  const words = norm(original)
    .replace(/[^a-z' ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length < 4) return null;
  let fr = 0,
    en = 0;
  for (const w of words) {
    if (FR_WORDS.has(w)) fr++;
    if (EN_WORDS.has(w)) en++;
  }
  if (fr + en < 2) return null;
  if (en >= 2 * Math.max(1, fr)) return "en";
  if (fr >= 2 * Math.max(1, en)) return "fr";
  return null;
}

export interface AutoReplyCheck {
  /** Raisons de ne pas publier sans relecture (vide : publiable). */
  hold: string[];
  markers: string[];
  wrongRatings: number[];
  topics: string[];
  language: "fr" | "en" | null;
}

/** Contrôles d'une réponse avant publication sans relecture. */
export function checkAutoReply(
  review: { rating: number; text: string | null },
  reply: string,
  replyLanguage: "fr" | "en",
): AutoReplyCheck {
  const markers = leftoverMarkers(reply);
  const wrongRatings = ratingMismatch(reply, review.rating);
  // Un avis positif qui parle d'allergie bien gérée n'a pas besoin d'être retenu : seuls les avis 1 à 3 ★ le sont.
  const topics = review.rating <= 3 ? sensitiveTopics(review.text).map((t) => t.label) : [];
  const language = reviewLanguage(review.text);
  const hold: string[] = [];
  if (markers.length) hold.push(`marqueur non remplacé (${markers.slice(0, 2).join(", ")})`);
  if (wrongRatings.length)
    hold.push(
      `la réponse parle de ${wrongRatings[0]} étoile${wrongRatings[0]! > 1 ? "s" : ""} sur un avis ${review.rating} ★`,
    );
  if (topics.length) hold.push(`avis sensible (${topics.join(", ")}) : à relire`);
  if (language && language !== replyLanguage)
    hold.push(
      `avis en ${language === "en" ? "anglais" : "français"}, réponse en ${replyLanguage === "en" ? "anglais" : "français"}`,
    );
  return { hold, markers, wrongRatings, topics, language };
}

/**
 * Réponse déjà publiée avec un marqueur non remplacé : le marqueur devient le prénom du client (ou disparaît), sans
 * espace ni virgule orphelins. null si rien à corriger.
 */
export function repairMarkers(text: string, firstName: string | null): string | null {
  if (!hasLeftoverMarker(text)) return null;
  const out = text
    .replace(MARKER_RE, (m) => (/pr[eé]nom|name|nom|client|first/i.test(m) && firstName ? firstName : ""))
    .replace(/[ \t]+([,.])/g, "$1")
    .replace(/,(?=[,.])/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/^[ \t]+|[ \t]+$/gm, "")
    // Marqueur en tête de phrase : pas de virgule orpheline (« , merci » → « Merci »).
    .replace(/^,[ \t]*(\p{L}?)/gmu, (_, c: string) => c.toLocaleUpperCase("fr-FR"))
    .trim();
  return out;
}

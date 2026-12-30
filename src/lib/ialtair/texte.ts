/**
 * Lecture d'une question tapée (IA.LTAIR, v0.907) : règles pures, sans service d'IA.
 * Tout est comparé sans accents, sans majuscules et sans ponctuation ; une faute de frappe sur un mot connu est corrigée.
 */
import { nearWord } from "@/lib/search/pages";

/** Longueur maximale d'une question. */
export const QUESTION_MAX = 500;
/** Dit sous chaque conversation et sur chaque PDF : aucune IA ne répond. */
export const HONNETE = "Réponses calculées par ALTAIR avec vos données, sans service d'intelligence artificielle.";

const ABREGES: Record<string, string> = {
  auj: "aujourd hui",
  ajd: "aujourd hui",
  aujourdhui: "aujourd hui",
  daujourdhui: "d aujourd hui",
  ojourdhui: "aujourd hui",
  aujourdui: "aujourd hui",
  sem: "semaine",
  aprem: "apres midi",
  dern: "dernier",
  ya: "il y a",
  yaura: "il y aura",
  kombien: "combien",
  kouver: "couverts",
  kouvers: "couverts",
  kouverts: "couverts",
  kestion: "question",
  resulta: "resultat",
  compri: "compris",
  dem: "demain",
  st: "saint",
  ste: "sainte",
  previ: "prevision",
  previs: "previsions",
  treso: "tresorerie",
  ms: "masse salariale",
  benef: "benefice",
  benefs: "benefices",
  renta: "rentabilite",
  fe: "fait",
  trim: "trimestre",
  ytd: "depuis le debut de l annee",
  resto: "restaurant",
  cb: "carte bancaire",
  qd: "quand",
  pr: "pour",
  tx: "taux",
  koi: "quoi",
  kel: "quel",
  kelle: "quelle",
  kels: "quels",
  ki: "qui",
  "2main": "demain",
  dmain: "demain",
  dier: "d hier",
  jai: "j ai",
  jveux: "je veux",
  jvoudrais: "je voudrais",
  cmb: "combien",
  cbien: "combien",
  cbn: "combien",
  cb1: "combien",
  slt: "bonjour",
  bjr: "bonjour",
  fai: "fait",
  bcp: "beaucoup",
  chifre: "chiffre",
  chifres: "chiffres",
  // Écrit comme cela se prononce.
  hie: "hier",
  salair: "salaire",
  pa: "pas",
  voi: "vois",
  jveu: "je veux",
  jve: "je veux",
  esque: "est ce que",
  eske: "est ce que",
  ques: "qu est ce",
  keske: "qu est ce que",
  tro: "trop",
  doi: "dois",
  fau: "faut",
  avi: "avis",
  vandeur: "vendeur",
  hab: "habitude",
  tau: "taux",
  vacance: "vacances",
  ouver: "ouvert",
  jfe: "je fais",
  jfais: "je fais",
  jpeux: "je peux",
  jpeu: "je peux",
  jcrois: "je crois",
  kelkun: "quelqu un",
  quelkun: "quelqu un",
  kan: "quand",
  kand: "quand",
  pkoi: "pourquoi",
  pourkoi: "pourquoi",
  conbien: "combien",
  konbien: "combien",
  combient: "combien",
  combiens: "combien",
  couver: "couverts",
  couvers: "couverts",
  ier: "hier",
  yer: "hier",
  commen: "comment",
  coment: "comment",
  dafaire: "d affaires",
  dafaires: "d affaires",
  daffaire: "d affaires",
  daffaires: "d affaires",
  afaire: "affaires",
  afaires: "affaires",
  semene: "semaine",
  semenne: "semaine",
  salere: "salaire",
  saleres: "salaires",
  demin: "demain",
  benefisse: "benefice",
  benefise: "benefice",
  benefis: "benefice",
  fraix: "frais",
  sui: "suis",
  stok: "stock",
  stoc: "stock",
  stocs: "stocks",
  stoque: "stock",
  pri: "prix",
  beur: "beurre",
  samdi: "samedi",
  dimanch: "dimanche",
  mercredit: "mercredi",
  vendredit: "vendredi",
  novanbre: "novembre",
  decanbre: "decembre",
  desembre: "decembre",
  desanbre: "decembre",
  septanbre: "septembre",
  jdoi: "je dois",
  jdois: "je dois",
  jpaie: "je paie",
  jpaye: "je paye",
  livrezon: "livraison",
  factur: "facture",
  facturs: "factures",
};

const MOIS_ECRITS = "janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre".split(" ");
const moisNumero = (n: string) => MOIS_ECRITS[Number(n) - 1]!;
const MOIS_COURTS: Record<string, string> = {
  janv: "janvier",
  fev: "fevrier",
  fevr: "fevrier",
  avr: "avril",
  juil: "juillet",
  juill: "juillet",
  oct: "octobre",
  nov: "novembre",
  dec: "decembre",
};
const NUMERO_MOIS = "0?[1-9]|1[0-2]";
const JOURS_COURTS: Record<string, string> = {
  lun: "lundi",
  mar: "mardi",
  mer: "mercredi",
  jeu: "jeudi",
  ven: "vendredi",
  sam: "samedi",
  dim: "dimanche",
};
/** Avant de retirer les tirets : « 2025-11 », « 2025-11-08 », « J-1 », « S-1 », « M-1 ». */
const datesATirets = (v: string): string =>
  v
    .replace(/\b(20\d\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g, "$3/$2/$1")
    .replace(/\b(20\d\d)-(0[1-9]|1[0-2])\b(?!-)/g, (_m, an: string, n: string) => `${moisNumero(n)} ${an}`)
    .replace(
      new RegExp(`\\b(${NUMERO_MOIS})-(20\\d\\d)\\b`, "g"),
      (m, n: string, an: string, i: number, tout: string) =>
        /[\d-]$/.test(tout.slice(0, i)) ? m : `${moisNumero(n)} ${an}`,
    )
    .replace(/\b(0?[1-9]|[12]\d|3[01])-(0[1-9]|1[0-2])-(20\d\d)\b/g, "$1/$2/$3")
    // « Le 24.12 » est un jour ; « 24.12 € » reste un montant.
    .replace(
      /(?<=\b(?:le|du|au|ca) )(0?[1-9]|[12]\d|3[01])\.(0[1-9]|1[0-2])(?:\.(\d{2}|\d{4}))?(?![\d.]| ?(?:€|%|eur|h\b))/g,
      (_m, j: string, mo: string, an?: string) => [j, mo, an].filter(Boolean).join("/"),
    )
    .replace(/\bj ?- ?1\b/g, "hier")
    .replace(/\bs ?- ?1\b/g, "semaine derniere")
    .replace(/\bm ?- ?1\b/g, "mois dernier");
/**
 * Les périodes écrites en abrégé, en toutes lettres : « nov 2025 », « 11/2025 », « novembre 25 », « S48 », « weekend ».
 * Sans cette lecture, le chiffre donné est juste, mais pour d'autres jours que ceux demandés.
 */
const periodesEnLettres = (texte: string): string =>
  texte
    .split(" ")
    .map((w) => (Object.hasOwn(MOIS_COURTS, w) ? MOIS_COURTS[w]! : w))
    .join(" ")
    // « Sept » est un mois ou un nombre : « en sept », « CA sept 2025 », mais « sept jours ».
    .replace(
      /(?<= |^)sept(?=$| 20\d\d| \d\d$| (?:derniere?|prochaine?|vs|contre)(?= |$)| (?:a|au|et|octobre) ?(?:octobre|novembre|decembre)?(?= |$))/g,
      "septembre",
    )
    .replace(
      /(?<=(?: |^)(?:en|debut|fin|mois de) )sept(?= (?!jours?|semaines?|mois|ans|heures?|minutes?))/g,
      "septembre",
    )
    .replace(/(?<= |^)jan(?= 20\d\d|$)/g, "janvier")
    .replace(
      new RegExp(`(?<= |^)(${NUMERO_MOIS})/(20\\d\\d)(?= |$)`, "g"),
      (_m, n: string, an: string) => `${moisNumero(n)} ${an}`,
    )
    // « CA 11/25 » : aucun mois n'a le numéro 25, c'est donc novembre 2025.
    .replace(new RegExp(`(?<= |^)(${NUMERO_MOIS})/(2\\d)(?= |$)`, "g"), (m, n: string, an: string) =>
      Number(an) > 12 ? `${moisNumero(n)} 20${an}` : m,
    )
    // « CA sam dernier » ; « fruits de mer » et le prénom Sam restent tels quels.
    .replace(
      /(?<=(?: |^)(?:ca|couverts?|ventes?|chiffre|resultat|marge|planning|reservations?|resas?|qui bosse|qui travaille|prevision|meteo|livraisons?|equipe|par heure) (?:moyens? )?(?:du |de |ce )?)(lun|mar|mer|jeu|ven|sam|dim)(?=$| (?:dernier|prochain|midi|soir|\d{1,2}(?= |$)))/g,
      (j) => JOURS_COURTS[j]!,
    )
    .replace(/^((?:et )?)(lun|mer|jeu|ven|sam|dim)$/, (_m, et: string, j: string) => et + JOURS_COURTS[j]!)
    // En fin de question, « lun », « ven » ou « dim » ne peuvent être qu'un jour ; « Sam » reste un prénom après « de », « pour »…
    .replace(/(?<= )(lun|ven|dim)(?=$| (?:midi|soir|matin)$)/g, (j) => JOURS_COURTS[j]!)
    .replace(
      /(?<!(?: |^)(?:de|d|a|pour|avec|et|heures|heure|conges|salaire|contrat|absences?|sup|payes|remplacer|chez|fait|bosse|travaille|est|pointe|gagne|que|par) )(?<= )sam(?=$| (?:midi|soir|matin)$)/g,
      "samedi",
    )
    .replace(/(?<= |^)g (?=(?:fait|vendu|encaisse|paye|achete|besoin|depense|combien|gagne|perdu|eu)(?= |$))/g, "j ai ")
    // « Sa marche comment se moi ci » : « ça marche comment ce mois-ci ».
    .replace(/(?<= |^)(?:se|ce) moi(?: ci| si)?(?= |$)/g, "ce mois ci")
    .replace(
      /(?<= |^)sa (?=(?:marche|fait|donne|coute|va|rapporte|baisse|monte|augmente|represente|suffit)(?= |$))/g,
      "ca ",
    )
    .replace(/(?<=(?: |^)le )perso(?= |$)/g, "personnel")
    .replace(/(?<= |^)masse sal(?= |$)/g, "masse salariale")
    .replace(/(?<= |^)temp (?=(?:du |des |de la )?(?:frigos?|congel\w*|chambres?|vitrines?))/g, "temperature ")
    // « Novembre 25 » : l'année 2025. « 25 novembre » reste un jour.
    .replace(
      new RegExp(
        `(?<= |^)(${MOIS_ECRITS.join("|")}|ete|hiver|printemps|automne|noel|trimestre|[tq][1-4]) (2\\d)(?=$| (?:vs|contre|et|par rapport|compare\\w*)(?= |$))`,
        "g",
      ),
      "$1 20$2",
    )
    .replace(/(?<= |^)[sw] ?(0?[1-9]|[1-4]\d|5[0-3])(?= |$)/g, (_m, n: string) => `semaine ${Number(n)}`)
    .replace(/(?<= |^)(?:week|wk|w) ?ends?(?= |$)/g, "week end")
    .replace(/(?<=(?: |^)(?:ce|le|du|ca|chaque|les) )we(?= |$)/g, "week end")
    .replace(/(?<=(?: |^)(?:semaine|mois|week end) )(?:pro|proch)(?= |$)/g, (_m, i: number, tout: string) =>
      /semaine $/.test(tout.slice(0, i)) ? "prochaine" : "prochain",
    );

/** « 2,5 » et 3 zéros : « 2500 ». La virgule se décale dans l'écriture, sans aucun calcul arrondi. */
const decaler = (nombre: string, zeros: number): string => {
  const [entier, decimales = ""] = nombre.replace(",", ".").split(".");
  const reste = decimales.slice(zeros).replace(/0+$/, "");
  return `${`${entier}${decimales.slice(0, zeros).padEnd(zeros, "0")}`.replace(/^0+(?=\d)/, "")}${reste ? `,${reste}` : ""}`;
};

/**
 * Les grands montants, comme on les tape (C19-342, C19-343) : « 30.000 € », « 1.250,50 € », « 30'000 », « 30k€ », « 1,5 million
 * d'euros ». Un poids, un volume, un pourcentage ou un prix au kilo gardent leurs décimales : « 1.250 kg », « 12.500 €/kg ».
 */
const montantsEntiers = (v: string): string =>
  v
    .replace(
      /(?<![\d.,/-])([1-9]\d{0,2})((?:\.\d{3}){1,4})(?![\d/]|\.\d|\s?(?:kg|kilos?|g|gr|grammes?|l|cl|ml|litres?|°c?|degres?|%|pour ?cent)(?![a-z])|\s?(?:€|euros?|eur)?\s?(?:\/|(?:le|du|au|par) (?:kg|kilo|litre|l\b)))/g,
      (_m, tete: string, groupes: string) => tete + groupes.replaceAll(".", ""),
    )
    .replace(/(?<![\d.,/-])([1-9]\d{0,2})((?:['’]\d{3}){1,4})(?!\d)/g, (_m, tete: string, groupes: string) =>
      (tete + groupes).replace(/['’]/g, ""),
    )
    .replace(/(?<![\d.,/-])([1-9]\d{0,2}),000(?=\s?(?:€|euros?)(?!\s?(?:\/|(?:le|du|au|par) )))/g, "$1000")
    .replace(
      /(?<![\d.,/-])(\d{1,6}(?:[.,]\d{1,6})?)\s?(k|mille(?![\s-]?feuilles?)|millions?)(?![a-z0-9])(?:\s(?:d['’]\s?|de\s)?(?=euros?(?![a-z])))?/g,
      (_m, nombre: string, unite: string) => `${decaler(nombre, unite.startsWith("million") ? 6 : 3)} `,
    );

/** « Température glace -20 », « congélateur : -18 », « glace -20 °C » : le signe colle au nombre, même sans « à » (CA15-190). */
const FROID_DIT =
  /\b(?:temperatures?|degres?|frigos?|refrigerateurs?|frigidaires?|congel\w*|surgel\w*|chambres? (?:froides?|negatives?)|thermometres?|sondes?|glaces?|sorbets?)\b|\d ?°/;
const signeDuFroid = (v: string) =>
  FROID_DIT.test(v)
    ? v
        // « Température de la glace - 20 » : le signe est détaché, mais rien ne suit le nombre.
        .replace(/(?<=\btemperature\b[^\d]* )[-−–] (?=\d{1,2}(?:[.,]\d)?(?: ?(?:°c?|degres?|c\b))?\W*$)/, "moins ")
        .replace(/(?<=^|[^\d\s] {1,2}|[:=(])[-−–](?=\d{1,2}(?:[.,]\d)?(?![.,/-]?\d| ?[%€]| euros?))/g, "moins ")
    : v;

/**
 * Les mêmes noms de produits, de services et de charges reviennent des milliers de fois dans une seule réponse : leur
 * lecture est gardée (C10-158). Seulement les textes courts, et jamais plus de `GARDES_MAX` à la fois.
 */
const GARDES_MAX = 5000;
const COURT = 80;
const gardes = new Map<string, string>();

/** « Où en est l'œuf ? » → « ou en est l oeuf ». Les séparateurs des dates (15/11) et des nombres (12,5) sont gardés. */
export function normaliser(v: string): string {
  if (v.length > COURT) return lire(v);
  let lu = gardes.get(v);
  if (lu === undefined) {
    if (gardes.size >= GARDES_MAX) gardes.clear();
    gardes.set(v, (lu = lire(v)));
  }
  return lu;
}

function lire(v: string): string {
  return periodesEnLettres(
    datesATirets(
      montantsEntiers(
        signeDuFroid(
          v
            .slice(0, QUESTION_MAX)
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase(),
        ),
      ),
    )
      .replace(/œ/gi, "oe")
      .replace(/æ/gi, "ae")
      // « Le plat le + vendu » : le signe remplace le mot. Un calcul (« 5 + 3 ») garde le sien.
      .replace(/(?<=\b(?:le|la|les|de|en) ?)\+(?= ?[a-z])/g, " plus ")
      .replace(/\bc\.\s?a\.?(?=\W|$)/g, "ca")
      .replace(/(\d)[\s\u202f\u00a0](?=\d{3}(?!\d))/g, "$1")
      // « 1 200 + 350 », « 12 × 14,50 », « 145 ÷ 5 » : le signe d'un calcul, écrit entre deux nombres.
      .replace(/(?<=[\d€] ?)\+(?= ?\d)/g, " plus ")
      .replace(/(?<=[\d€] ?)[×*](?= ?\d)/g, " fois ")
      .replace(/(?<=[\d€] ?)÷(?= ?\d)|(?<=[\d€] )\/(?= \d)/g, " divise par ")
      // « Le congélateur est à -20 degrés », « arrivés à -10 » : le signe disparaissait, et 20 °C se lisait hors limite.
      .replace(
        /(?<=\b(?:a|de|est|et|affiche|affichait|indique|indiquait) )[-−–](?=\d{1,2}(?:[.,]\d)?(?![\d.,/-]\d| ?[%€\d]| euros?))/g,
        "moins ",
      )
      .replace(/(\d)([.,/])(?=\d)/g, (_m, a: string, sep: string) => `${a}${sep === "/" ? "/" : ","}`)
      .replace(/[^a-z0-9/,%€]+/g, " ")
      .replace(/,(?!\d)/g, " ")
      .replace(/(^|[^\d])[/,]+/g, "$1 ")
      .replace(/\/(?!\d)/g, " ")
      .split(" ")
      .filter(Boolean)
      .map((w) => (w !== "cb" && Object.hasOwn(ABREGES, w) ? ABREGES[w]! : w))
      .join(" ")
      // « cb on a fait » veut dire combien ; « la cb d'un client » et « carte bancaire » écrit en entier, jamais.
      .replace(
        /(?<= |^)(?<!(?:la|ma|sa|une|en|par|les|des|remises?) )cb(?= (?:g|j|on|je|de|d|tu|ca|il|nous|coute|reste) )/,
        "combien",
      )
      .replace(/(?<= |^)moi (?=(?:dernier|prochain|passe)(?= |$))/g, "mois ")
      .replace(/(?<= |^)cb(?= |$)/g, ABREGES.cb!),
  );
}

const FORMES = ["s", "x", "e", "es", "r", "z", "nt"] as const;

/**
 * Corrige les mots inconnus de 6 lettres et plus qui ressemblent à un seul mot du vocabulaire (« tresorrie », « semiane »).
 * Deux candidats différents : le mot est laissé tel quel, jamais deviné.
 */
export function corriger(
  texte: string,
  vocabulaire: ReadonlySet<string>,
  justes: ReadonlySet<string> = new Set(),
): string {
  return texte
    .split(" ")
    .map((w) => {
      if (w.length < 6 || !/^[a-z]+$/.test(w) || vocabulaire.has(w) || justes.has(w)) return w;
      // Autre forme d'un mot connu (pluriel, verbe conjugué) : juste tel quel.
      if (FORMES.some((f) => vocabulaire.has(w + f) || (w.endsWith(f) && vocabulaire.has(w.slice(0, -f.length)))))
        return w;
      let found: string | null = null;
      for (const v of vocabulaire) {
        // La première lettre est presque toujours juste : sans elle, « Camille » deviendrait « famille ».
        if (v.length < 5 || v[0] !== w[0] || !nearWord(w, v)) continue;
        if (found && found !== v && !(found.startsWith(v) || v.startsWith(found))) return w;
        found ??= v;
      }
      return found ?? w;
    })
    .join(" ");
}

/** Mots sans accent dans une question relue, écrits comme il faut dans la réponse (CA15, tour 76). */
const ACCENTS: Record<string, string> = {
  cafe: "café",
  cafes: "cafés",
  the: "thé",
  thes: "thés",
  biere: "bière",
  bieres: "bières",
  entree: "entrée",
  entrees: "entrées",
  entrecote: "entrecôte",
  entrecotes: "entrecôtes",
  creme: "crème",
  cremerie: "crèmerie",
  hache: "haché",
  hachee: "hachée",
  haches: "hachés",
  hachees: "hachées",
  fraiche: "fraîche",
  fraiches: "fraîches",
  surgele: "surgelé",
  surgeles: "surgelés",
  congelateur: "congélateur",
  congelateurs: "congélateurs",
  legumes: "légumes",
  epinards: "épinards",
  patissiere: "pâtissière",
};
const SANS_ACCENT = new RegExp(`(?<![\\p{L}\\d])(?:${Object.keys(ACCENTS).join("|")})(?![\\p{L}\\d])`, "gu");
export const accentuer = (texte: string): string => texte.replace(SANS_ACCENT, (m) => ACCENTS[m]!);

export const majuscule = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

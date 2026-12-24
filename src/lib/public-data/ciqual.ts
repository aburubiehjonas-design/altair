/**
 * Ciqual (v0.764) : table de composition nutritionnelle des aliments de l'Anses, version 2025, Licence Ouverte.
 * Source : https://ciqual.anses.fr (page « Téléchargement » lue le 21/12/2026) ; fichier Excel .xlsx téléchargé et lu
 * par un appel réel le 21/12/2026 (3 484 aliments, 1,5 Mo). Mention obligatoire : « Anses. 2025. Table de composition
 * nutritionnelle des aliments Ciqual ».
 *
 * Fonctions pures : lecture du classeur (fflate + lecture XML simple), rapprochement d'un nom de produit avec un aliment,
 * valeurs nutritionnelles d'une fiche technique. Rien n'est inventé : sans aliment, sans poids connu ou sans valeur dans
 * la table, la valeur reste inconnue et la fiche dit quelle part de la recette est couverte.
 */
import { strFromU8 } from "fflate";
import { openZip } from "@/lib/files/unzip";
import { D } from "@/lib/finance/decimal";

export const CIQUAL_XLSX_URL =
  "https://ciqual.anses.fr/assets/cms-files/aa2f9d380409ae5a/Table_Ciqual_2025_FR_2025_11_03.xlsx";
export const CIQUAL_VERSION = "Ciqual 2025 (03/11/2025)";
export const CIQUAL_CREDIT = "Anses. 2025. Table de composition nutritionnelle des aliments Ciqual";
export const CIQUAL_PAGE = "https://ciqual.anses.fr/";

export const NUTRIENTS = ["kcal", "protein", "carbs", "sugars", "fat", "saturatedFat", "fibre", "salt"] as const;
export type Nutrient = (typeof NUTRIENTS)[number];
export const NUTRIENT_LABELS: Record<Nutrient, { label: string; unit: string }> = {
  kcal: { label: "Énergie", unit: "kcal" },
  protein: { label: "Protéines", unit: "g" },
  carbs: { label: "Glucides", unit: "g" },
  sugars: { label: "dont sucres", unit: "g" },
  fat: { label: "Lipides", unit: "g" },
  saturatedFat: { label: "dont acides gras saturés", unit: "g" },
  fibre: { label: "Fibres", unit: "g" },
  salt: { label: "Sel", unit: "g" },
};

export interface CiqualFood {
  code: number;
  name: string;
  subgroup: string | null;
  values: Record<Nutrient, string | null>;
  /** Nutriments publiés « < x » ou « traces » : comptés 0. */
  belowThreshold: Nutrient[];
}

/** Colonnes reconnues d'après l'en-tête (texte sans retours à la ligne, sans accents, en minuscules). */
const HEADERS: Record<Nutrient | "code" | "name" | "subgroup", (h: string) => boolean> = {
  code: (h) => h === "alim_code",
  name: (h) => h === "alim_nom_fr",
  subgroup: (h) => h === "alim_ssgrp_nom_fr",
  kcal: (h) => h.startsWith("energie, reglement ue") && h.includes("kcal"),
  protein: (h) => h.startsWith("proteines, n x facteur de jones"),
  carbs: (h) => h.startsWith("glucides"),
  sugars: (h) => h.startsWith("sucres"),
  fat: (h) => h.startsWith("lipides"),
  saturatedFat: (h) => h.startsWith("ag satures"),
  fibre: (h) => h.startsWith("fibres alimentaires"),
  salt: (h) => h.startsWith("sel chlorure de sodium"),
};

const flat = (s: string) =>
  s
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

const XML_ENT: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
const unxml = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (m) => XML_ENT[m]!);
const texts = (xml: string) => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1]!)).join("");

/** Lignes de la première feuille d'un classeur .xlsx, cellule par lettre de colonne. */
export function readXlsxRows(buf: Uint8Array): Record<string, string>[] {
  const files = openZip(buf, {
    filter: (f) => f.name === "xl/sharedStrings.xml" || f.name === "xl/worksheets/sheet1.xml",
  });
  const sheet = files["xl/worksheets/sheet1.xml"];
  if (!sheet) throw new Error("Ciqual : feuille de données absente du classeur");
  const shared = files["xl/sharedStrings.xml"]
    ? [...strFromU8(files["xl/sharedStrings.xml"]).matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]!))
    : [];
  const rows: Record<string, string>[] = [];
  for (const rm of strFromU8(sheet).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: Record<string, string> = {};
    for (const cm of rm[1]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]!,
        body = cm[2] ?? "";
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
      if (!ref) continue;
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      row[ref] =
        type === "s" ? (shared[Number(v)] ?? "") : type === "inlineStr" ? texts(body) : v !== undefined ? unxml(v) : "";
    }
    rows.push(row);
  }
  return rows;
}

/** Valeur Ciqual : « 1,7 » → 1.7 ; « < 0,3 » et « traces » → 0 (sous le seuil) ; « - » ou vide → null (absente). */
export function parseCiqualValue(raw: string | undefined): { value: string | null; below: boolean } {
  const t = (raw ?? "").trim().toLowerCase();
  if (t === "traces") return { value: "0", below: true };
  if (t.startsWith("<")) return { value: "0", below: true };
  const n = t.replace(",", ".");
  return /^\d+(\.\d+)?$/.test(n) ? { value: n, below: false } : { value: null, below: false };
}

/** Aliments d'un classeur Ciqual (.xlsx). Lève si les colonnes attendues sont absentes (format changé). */
export function parseCiqualXlsx(buf: Uint8Array): CiqualFood[] {
  const rows = readXlsxRows(buf);
  const head = rows[0] ?? {};
  const col: Partial<Record<keyof typeof HEADERS, string>> = {};
  for (const [letter, text] of Object.entries(head)) {
    const h = flat(text);
    for (const [k, test] of Object.entries(HEADERS))
      if (!col[k as keyof typeof HEADERS] && test(h)) col[k as keyof typeof HEADERS] = letter;
  }
  const missing = Object.keys(HEADERS).filter((k) => !col[k as keyof typeof HEADERS]);
  if (missing.length) throw new Error(`Ciqual : colonnes introuvables (${missing.join(", ")})`);
  const out: CiqualFood[] = [];
  for (const r of rows.slice(1)) {
    const code = Number(r[col.code!]);
    const name = (r[col.name!] ?? "").replace(/\s+/g, " ").trim();
    if (!Number.isInteger(code) || code <= 0 || !name) continue;
    const values = {} as Record<Nutrient, string | null>;
    const below: Nutrient[] = [];
    for (const n of NUTRIENTS) {
      const v = parseCiqualValue(r[col[n]!]);
      values[n] = v.value;
      if (v.below) below.push(n);
    }
    out.push({ code, name, subgroup: (r[col.subgroup!] ?? "").trim() || null, values, belowThreshold: below });
  }
  return out;
}

/* ---------------------------------------------------------------- Rapprochement nom de produit → aliment Ciqual */

const STOP = new Set(
  "de du des la le les l d au aux a en et ou pour avec sans sur par un une x bio frais fraiche fraiches extra fin fine fins qualite premium france francais francaise origine label rouge aop igp sachet barquette boite bocal colis carton lot pack piece pieces kg g gr l cl ml litre litres unite env environ calibre cat categorie vrac surgele surgeles surgelee min minimum maximum".split(
    " ",
  ),
);
/**
 * Mots de cuisine → vocabulaire Ciqual (relevé le 21/12/2026 sur la table 2025) : « sucre en poudre » est « Sucre blanc »,
 * « spaghetti » est « Pâtes sèches, standard, crues », etc. Appliqués au nom du produit seulement.
 */
const SYNONYMS: readonly [RegExp, string][] = [
  [
    /\b(spaghettis?|tagliatelles?|penne|fusillis?|linguines?|coquillettes?|macaronis?|farfalles?|pates)\s+fraiches?\b/g,
    "pates fraiches oeufs crues",
  ],
  [
    /\b(spaghettis?|tagliatelles?|penne|fusillis?|linguines?|coquillettes?|macaronis?|farfalles?)\b/g,
    "pates seches standard crues",
  ],
  [/\bcreme (liquide|fleurette|entiere liquide|entiere(?! epaisse))\b/g, "creme fluide"],
  [/\bcreme fraiche\b/g, "creme"],
  [/\bsucre (en poudre|semoule|glace|cristal)\b/g, "sucre blanc"],
  [/\bcassonade\b/g, "sucre roux"],
  [/\b(gros sel|sel fin|sel de cuisine)\b/g, "sel blanc alimentaire non iode"],
  [/\bjambon (blanc|de paris)\b/g, "jambon cuit"],
  [/\bsteak hache\b/g, "boeuf steak hache cru"],
  [/\b(salade )?iceberg\b/g, "laitue iceberg"],
  [/\briz (basmati|thai|long|rond)\b/g, "riz blanc cru"],
  [/\bbacon\b/g, "filet bacon"],
  [/\bgambas\b/g, "crevette crue"],
  [/\bcitron jaune\b/g, "citron"],
  [/\bfarine\b(?! de (riz|mais|sarrasin|seigle|pois|chataigne))/g, "farine ble tendre froment"],
  [/^oeufs?\b(?! de)/g, "oeuf cru"],
];
/** Mots qui ne disent pas quel aliment c'est (teneur en matière grasse, pourcentages) : hors couverture et hors pénalité. */
const NEUTRAL = (w: string) => w === "mg" || /^pc\d/.test(w);
const LIGHT = /\b(leger|legere|allege|allegee|reduite?|light|edulcor\w*|zero)\b/;
const PROCESSED = /\b(seche|sechee|poudre|deshydrate\w*|grille\w*|salee?|fume\w*)\b/;

const prep = (n: string) => flat(n).replace(/(\d+)(?:[.,]\d+)?\s*%/g, " pc$1 ");
const words = (s: string) =>
  s
    .replace(/[^a-z0-9\s]/g, " ")
    .split(" ")
    .filter((w) => w.length > 1 && !STOP.has(w) && !/^\d/.test(w))
    .map((w) => (w.length > 3 && /[sx]$/.test(w) && !/^pc\d/.test(w) ? w.slice(0, -1) : w));
/** Nom de produit normalisé, synonymes de cuisine appliqués. */
function expand(name: string): string {
  // Parenthèses du nom de produit (« (plaquette 250 g) », « (démo) ») : précisions d'emballage, pas l'aliment.
  let s = prep(name.replace(/\([^)]*\)/g, " "));
  for (const [re, to] of SYNONYMS) s = s.replace(re, to);
  return s;
}
/** Mots normalisés d'un nom de produit (sans accents, unités, quantités ni mots vides ; « 15 % » devient « pc15 »). */
export function nameTokens(name: string): string[] {
  return words(expand(name));
}

export interface CiqualMatch {
  code: number;
  name: string;
  score: number;
}

/** Index des aliments : mots de la partie avant la première virgule (l'aliment) et du reste (précisions). */
export interface CiqualIndexEntry {
  code: number;
  name: string;
  head: string[];
  all: Set<string>;
  raw: boolean;
  cooked: boolean;
  part: boolean;
  light: boolean;
  processed: boolean;
  composite: boolean;
}
export function buildCiqualIndex(foods: readonly { code: number; name: string }[]): CiqualIndexEntry[] {
  return foods.map((f) => {
    const [first, ...rest] = f.name.split(",");
    const head = words(prep(first ?? ""));
    const n = flat(f.name);
    return {
      code: f.code,
      name: f.name,
      head,
      all: new Set([...head, ...words(prep(rest.join(" ")))]),
      raw: /\bcru(e|s|es)?\b/.test(n),
      cooked: /\bcuit(e|s|es)?\b/.test(n),
      part: /\b(zeste|jus|ecorce)\b/.test(n),
      light: LIGHT.test(n),
      processed: PROCESSED.test(n),
      // Plats, sandwichs, aliments moyens, conserves : rarement l'ingrédient acheté.
      composite: /aliment moyen|sandwich|pizza|salade composee|appertise/.test(n),
    };
  });
}

/** Score minimum pour retenir un aliment automatiquement (réglé sur 80 noms de produits courants, test unitaire). */
export const CIQUAL_MIN_SCORE = 1.05;

/**
 * Meilleur aliment Ciqual pour un nom de produit, ou null si rien n'est assez proche. Le premier mot de l'aliment doit
 * figurer dans le nom du produit ; le score favorise les mots retrouvés, puis les aliments crus, courts et non
 * transformés (cuit, allégé, séché, zeste… seulement si le nom du produit le dit).
 */
export function matchCiqual(productName: string, index: readonly CiqualIndexEntry[]): CiqualMatch | null {
  const ex = expand(productName);
  const p = words(ex);
  if (!p.length) return null;
  const ps = new Set(p);
  let best: CiqualMatch | null = null;
  for (const e of index) {
    if (!e.head.length || !ps.has(e.head[0]!)) continue;
    const matchedP = p.filter((w) => e.all.has(w)).length;
    const head = e.head.filter((w) => !NEUTRAL(w));
    const headCovered = head.length ? head.filter((w) => ps.has(w)).length / head.length : 1;
    const extra = [...e.all].filter((w) => !ps.has(w) && !NEUTRAL(w)).length;
    const score =
      matchedP / p.length +
      0.6 * headCovered +
      (e.raw ? 0.15 : 0) -
      (e.composite ? 0.3 : 0) -
      (e.cooked && !/\bcuit/.test(ex) ? 0.5 : 0) -
      (e.part && !/\b(zeste|jus|ecorce)\b/.test(ex) ? 0.3 : 0) -
      (e.light && !LIGHT.test(ex) ? 0.3 : 0) -
      (e.processed && !PROCESSED.test(ex) ? 0.2 : 0) -
      Math.min(0.3, extra * 0.04);
    if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) < 1e-9 && e.name.length < best.name.length))
      best = { code: e.code, name: e.name, score: Math.round(score * 1000) / 1000 };
  }
  return best && best.score >= CIQUAL_MIN_SCORE ? best : null;
}

/* ---------------------------------------------------------------- Valeurs nutritionnelles d'une fiche technique */

export interface NutritionLine {
  /** Masse mangée de l'ingrédient pour la recette entière, en grammes ; null = inconnue (pièce sans contenance…). */
  grams: string | null;
  /** Le poids vient d'un volume compté 1 ml = 1 g (approximation signalée). */
  fromVolume?: boolean;
  /** Valeurs pour 100 g ; null = aucun aliment Ciqual. */
  per100g: Record<Nutrient, string | null> | null;
  belowThreshold?: readonly Nutrient[];
}

export interface Nutrition {
  /** Par portion ; null si aucune ligne n'est couverte. */
  perPortion: Record<Nutrient, string | null> | null;
  /** Pour 100 g de plat (poids des ingrédients couverts). */
  per100g: Record<Nutrient, string | null> | null;
  /** Part du poids connu de la recette couverte par un aliment Ciqual, en % entier. */
  coveragePct: number | null;
  linesTotal: number;
  linesCovered: number;
  linesUnknownWeight: number;
  linesNoFood: number;
  volumeApprox: boolean;
  belowThreshold: boolean;
  /** Un nutriment absent de la table pour un ingrédient couvert : ce nutriment reste inconnu. */
  missingNutrients: Nutrient[];
}

/** Somme exacte (décimale) des valeurs d'une recette, puis par portion et pour 100 g, arrondies à l'affichage. */
export function computeNutrition(lines: readonly NutritionLine[], portions: string): Nutrition {
  const p = new D(portions);
  const sum = Object.fromEntries(NUTRIENTS.map((n) => [n, new D(0)])) as Record<Nutrient, D>;
  const missing = new Set<Nutrient>();
  let covered = 0,
    unknownWeight = 0,
    noFood = 0,
    knownG = new D(0),
    coveredG = new D(0),
    volume = false,
    below = false;
  for (const l of lines) {
    if (l.grams === null) {
      unknownWeight++;
      continue;
    }
    const g = new D(l.grams);
    knownG = knownG.plus(g);
    if (!l.per100g) {
      noFood++;
      continue;
    }
    covered++;
    coveredG = coveredG.plus(g);
    if (l.fromVolume) volume = true;
    if (l.belowThreshold?.length) below = true;
    for (const n of NUTRIENTS) {
      const v = l.per100g[n];
      if (v === null) missing.add(n);
      else sum[n] = sum[n].plus(g.times(v).div(100));
    }
  }
  const round = (d: D, n: Nutrient) => d.toFixed(n === "kcal" ? 0 : 1, D.ROUND_HALF_UP);
  const ok = covered > 0 && p.gt(0);
  return {
    perPortion: ok
      ? (Object.fromEntries(NUTRIENTS.map((n) => [n, missing.has(n) ? null : round(sum[n].div(p), n)])) as Record<
          Nutrient,
          string | null
        >)
      : null,
    per100g:
      ok && coveredG.gt(0)
        ? (Object.fromEntries(
            NUTRIENTS.map((n) => [n, missing.has(n) ? null : round(sum[n].div(coveredG).times(100), n)]),
          ) as Record<Nutrient, string | null>)
        : null,
    coveragePct: knownG.gt(0) ? coveredG.div(knownG).times(100).toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber() : null,
    linesTotal: lines.length,
    linesCovered: covered,
    linesUnknownWeight: unknownWeight,
    linesNoFood: noFood,
    volumeApprox: volume,
    belowThreshold: below,
    missingNutrients: [...missing],
  };
}

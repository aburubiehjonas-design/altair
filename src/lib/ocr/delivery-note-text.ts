/**
 * Lecture par règles du texte d'un bon de livraison (sortie d'OCR locale, sans service payant). Fonctions pures.
 *
 * Une ligne de produit = un libellé suivi de nombres. Les colonnes usuelles d'un BL (« Réf · Désignation · Qté · Unité ·
 * PU HT · Montant HT ») sont reconnues par cohérence : trois nombres q, p, m tels que q × p = m (au centime près) donnent
 * quantité, prix unitaire et montant. Sinon le premier nombre est la quantité et, s'il est écrit avec des centimes, le
 * dernier est le montant de la ligne. Tous les nombres restent des chaînes décimales (jamais de flottant).
 * Les totaux, la TVA, les en-têtes et les lignes sans rapport avec la commande sont écartés.
 */
import { D } from "@/lib/finance/decimal";
import { MATCH_THRESHOLD, knownUnit, labelIndex, labelSimilarity, normalizeLabel } from "@/lib/finance/document-match";

export interface TextNoteLine {
  label: string;
  reference: string | null;
  quantity: string | null;
  unit: string | null;
  unitPriceHt: string | null;
  lineHt: string | null;
}
export interface TextNote {
  supplierName: string | null;
  number: string | null;
  date: string | null;
  lines: TextNoteLine[];
}

const MEASURE_WORDS = new Set([
  "kg",
  "kgs",
  "kilo",
  "kilos",
  "g",
  "gr",
  "grammes",
  "l",
  "lt",
  "ltr",
  "litre",
  "litres",
  "cl",
  "ml",
]);
/** Vendu au poids ou au litre : le prix de la ligne est celui d'un kilo ou d'un litre. */
const WEIGHED = new Set(["kg", "kgs", "kilo", "kilos", "l", "lt", "ltr", "litre", "litres"]);
const UNIT_WORDS = new Set([
  ...MEASURE_WORDS,
  "pce",
  "pces",
  "pc",
  "pcs",
  "piece",
  "pieces",
  "u",
  "un",
  "unite",
  "unites",
  "colis",
  "carton",
  "cartons",
  "ct",
  "crt",
  "bt",
  "btl",
  "bouteille",
  "bouteilles",
  "botte",
  "bottes",
  "sac",
  "sacs",
  "barq",
  "barquette",
  "barquettes",
  "plateau",
  "plateaux",
  "fut",
  "futs",
  "bib",
  "caisse",
  "caisses",
  "cs",
  "pack",
  "packs",
  "seau",
  "seaux",
  "bidon",
  "bidons",
  "boite",
  "boites",
  "bte",
  "filet",
  "filets",
  "lot",
  "lots",
  "sachet",
  "sachets",
]);
/**
 * Mot d'unité écrit sur un bon, y compris ceux que le reste de l'application connaît (« btls », « plt », « paquets ») : sans lui,
 * « 2 plt » de trente œufs se lisait 2 œufs (C03-368).
 */
const isUnitWord = (w: string) => UNIT_WORDS.has(w) || OTHER_UNITS.has(w) || knownUnit(w) !== null;
const OTHER_UNITS = new Set(["dz", "douz", "douzaine", "douzaines"]);
/** Ligne de reprise (« Tomate   -2   2,40   -4,80 ») : ni livrée ni à compter. Un tiret suivi d'une espace sépare deux colonnes. */
const TAKEN_BACK = /\s-\d[\d.,]*\s(?:.*\s)?-\d[\d\s.]*,\d{2}\s?€?$/;
/** Nombre, éventuellement suivi d'un « % » (fait partie du nom) ou d'un mot d'unité, collé ou non (« 90L », « 3 fûts »). */
const NUM_UNIT =
  /(?<![\w,.])(\d{1,3}(?:[  .]\d{3})+(?:,\d{1,4})?|\d+(?:[.,]\d{1,4})?)(?:\s?([a-zA-Zéèêûô]{1,10})\b|(\s?%))?(?![\d])/g;
const SKIP =
  /^(?:remise|ristourne|rabais)\b|\b(total|sous[- ]?total|tva|t\.v\.a|ttc|net a payer|montant net|base ht|remise globale|acompte|page \d|frais de port|(?:frais|participation|forfait)(?: de| du| au)? (?:transport|livraison)|eco[- ]?(?:participation|contribution)|bon de livraison|port(?! salut)|consigne|escompte|reglement|echeance|iban|siret|siren|rcs|capital|telephone|tel|fax|email|e-mail|www|http|livre a|adresse|client|code client|signature)\b/;
/** « MANQUANT : basilic 3 bottes », « Basilic 3 bottes RUPTURE » : annoncé sur le bon, mais pas livré (C03-403). */
const ABSENT_FIRST =
  /^(?:manquants?|rupture(?: de stock)?|non[- ]livr[ée]e?s?|indisponibles?)(?![a-zà-ÿ])[ \t:–-]{0,6}/i;
const ABSENT_LAST = /[ \t(*–-](?:manquants?|rupture(?: de stock)?|non[- ]livr[ée]e?s?|indisponibles?)[ \t).*]{0,4}$/i;
/** Ligne sans la mention « manquant », ou null si elle n'en porte pas. */
function withoutAbsence(line: string): string | null {
  const kept = line.replace(ABSENT_FIRST, "").replace(ABSENT_LAST, "");
  return kept === line ? null : kept.trim();
}
const HEADER = /\b(designation|libelle|article)\b.*\b(qte|quantite|qty)\b/;

function toDec(raw: string): D | null {
  let s = raw.replace(/[  ]/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, "");
  s = s.replace(",", ".");
  try {
    return new D(s);
  } catch {
    return null;
  }
}
/** Nombre calculé, remis à la française : « 1.125 » se relirait 1 125 (point des milliers). */
const written = (v: D) => v.toFixed().replace(".", ",");
/** Nombre écrit comme un prix ou un montant : au moins deux décimales. */
const isMoney = (raw: string) => /[.,]\d{2,4}$/.test(raw);
const hasCents = (raw: string) => /[.,]\d{2}$/.test(raw.replace(/[  ]/g, ""));
const near = (a: D, b: D) =>
  a
    .minus(b)
    .abs()
    .lte(D.max(new D("0.02"), b.abs().times("0.005")));

const MONTHS = ["jan", "fev", "mar", "avr", "mai", "juin", "juil", "aou", "sep", "oct", "nov", "dec"];
/** « 28/12/2026 », « 28 décembre 2026 » (C12-407). */
function isoDate(raw: string): string | null {
  const s = raw.replace(
    /\b(\d{1,2})(?:er)? ([a-zéû]{3,9})\.? (\d{4})\b/gi,
    (all, d: string, month: string, y: string) => {
      const n = MONTHS.findIndex((x) => normalizeLabel(month).startsWith(x)) + 1;
      return n ? `${d}/${n}/${y}` : all;
    },
  );
  const m = s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/);
  if (!m) return null;
  const y = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
  const mo = Number(m[2]),
    d = Number(m[1]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Découpe une ligne de texte en produit (ou null si ce n'est pas une ligne de produit). `left` : essais restants du document. */
export function parseProductLine(raw: string, left?: { tries: number }): TextNoteLine | null {
  return readProductLine(raw, NO_COLUMNS, left)?.line ?? null;
}

/** Ce que l'en-tête du tableau dit des colonnes. */
interface Columns {
  /** Colonne de prix sans colonne de montant : le nombre à centimes est un prix unitaire. */
  priceOnly: boolean;
  /** Commandé puis livré : la quantité reçue est la dernière. */
  lastCount: boolean;
}
/** Une ligne de produit tient en quelques dizaines de signes ; au-delà, ce n'est pas une ligne de tableau. */
const MAX_LINE = 1000;
/** Essais « quantité × prix = montant » au plus pour un document : un vrai bon en demande quelques milliers. */
const MAX_TRIES = 200_000;
const NO_COLUMNS: Columns = { priceOnly: false, lastCount: false };
function columnsOf(rows: readonly string[]): Columns {
  const head = rows
    .filter((r) => r.length <= MAX_LINE)
    .map(normalizeLabel)
    .find((n) => /\b(designation|libelle|article|produit)s?\b/.test(n) && COUNT_HEAD.test(n));
  if (!head) return NO_COLUMNS;
  return {
    priceOnly: /\b(prix|pu|p u|tarif)\b/.test(head) && !/\b(montant|total|mt|net)\b/.test(head),
    lastCount:
      /\b(cde|cdee|cdees|cmd|cmde|commande|commandee|commandees)\b.*\b(livre|livree|livrees|liv|expedie|expediee|recu|recue)\b/.test(
        head,
      ),
  };
}
const COUNT_HEAD = /\b(qte|qtes|quantite|quantites|qty|livre|livree|colis|cde|poids)\b/;

/** Un nombre de la ligne, avec l'unité écrite juste après. */
type Num = { raw: string; v: D; start: number; unit: string | null; glued: boolean; measure: boolean; named: boolean };
/** Une remise en pour cent, et la part qu'elle laisse. */
type Rebate = { start: number; keep: D };
/** Ce que les nombres de la ligne disent ; `qi` : rang de la quantité. */
type Lu = { qi: number; q: string; pu: string | null; total: string | null; deduced: boolean };

/** Référence, date et unité écrites avant le nom : retirées du reste de la ligne. */
function debutDeLigne(line: string) {
  // Référence en tête : code-barres (8 à 14 chiffres) ou code alphanumérique contenant au moins un chiffre.
  // Bord de la feuille lu comme une lettre (« l   3439495007851   FARINE ») : écarté.
  let rest = line.replace(/^[^\d\s]{1,2}\t(?=[A-Z]{0,4}\d{3})/, ""),
    reference: string | null = null;
  const ref = rest.match(/^([A-Z0-9][A-Z0-9./-]{2,19})\s+(?=\D)/i);
  // Code en capitales sans chiffre lu (OCR : « LAIOOL » pour « LAI001 ») : référence seulement s'il précède un mot en minuscules.
  const capsRef =
    ref &&
    /^[A-Z]{4,}$/.test(ref[1]!) &&
    /^[A-Za-zÀ-ÿ]+[a-zà-ÿ]/.test(rest.slice(ref[0].length)) &&
    /[a-zà-ÿ]/.test(rest.slice(ref[0].length, ref[0].length + 3));
  if (ref && ((/\d/.test(ref[1]!) && (/^\d{8,14}$/.test(ref[1]!) || /[A-Z]/i.test(ref[1]!))) || capsRef)) {
    reference = ref[1]!;
    rest = rest.slice(ref[0].length);
  }
  // Code article tout en chiffres (« 12345 Tomate grappe 5 kg 3,20 16,00 ») : gardé seulement si la ligne porte ensuite un prix
  // ou une quantité avec son unité ; sinon c'est une adresse (« 75011 Paris 12 avenue »). La ligne était ignorée (audit 24/12).
  const digits = reference ? null : rest.match(/^(\d{4,7})\s+(?=[A-Za-zÀ-ÿ]{2})/);
  if (digits) {
    const after = rest.slice(digits[0].length);
    const useful = [...after.matchAll(NUM_UNIT)].some(
      (m) => !m[3] && (hasCents(m[1]!) || (m[2] && isUnitWord(normalizeLabel(m[2])))),
    );
    if (useful) {
      reference = digits[1]!;
      rest = after;
    }
  }
  // Dates limites et dates de lot : jamais une quantité ni un prix.
  rest = rest.replace(/(?<![\w/.-])\d{1,2}([/.-])\d{1,2}\1(?:\d{4}|\d{2})(?![\w/.-])/g, "\t").trim();
  // Quantité en tête mal lue (« 4) », « l] ») : écartée, elle se retrouve par montant ÷ prix.
  rest = rest.replace(/^[\dIl]{1,3}[)\]}]\s+/, "");
  const leadUnit = rest.match(/^([A-Za-zÀ-ÿ]{1,10})\t(?=.*[A-Za-zÀ-ÿ]{3})/);
  const firstUnit = leadUnit && isUnitWord(normalizeLabel(leadUnit[1]!)) ? leadUnit[1]! : null;
  if (firstUnit) rest = rest.slice(leadUnit![0].length);
  return { rest, reference, firstUnit };
}

function quantiteEnTete(rest: string, reference: string | null): { line: TextNoteLine; deduced: boolean } | null {
  // Quantité en tête (« 10 Salade batavia 1,20 12,00 ») : lue seulement si quantité × prix = montant.
  const lead = rest.match(
    /^(\d{1,3}(?:[.,]\d{1,3})?)\s+(?:([A-Za-zÀ-ÿ]{1,10})\s+)?([^A-Za-zÀ-ÿ\n]*[A-Za-zÀ-ÿ].*?)\s+((?:\d{1,3}[ \u00a0](?=\d{3}[.,]))?\S+)\s*€?\s+((?:\d{1,3}[ \u00a0](?=\d{3}[.,]))?\S+)\s*€?$/,
  );
  if (lead && /[a-zà-ÿ]{3}/i.test(lead[3]!) && hasCents(lead[4]!) && hasCents(lead[5]!)) {
    const [q0, p0, m0] = [toDec(lead[1]!), toDec(lead[4]!), toDec(lead[5]!)];
    if (q0?.gt(0) && p0?.gt(0) && m0 && near(q0.times(p0), m0)) {
      const u = lead[2] && isUnitWord(normalizeLabel(lead[2])) ? lead[2] : null;
      return {
        deduced: false,
        line: {
          label: cleanLabel(`${u ? "" : lead[2] ? `${lead[2]} ` : ""}${lead[3]!}`),
          reference,
          quantity: q0.toString(),
          unit: u,
          unitPriceHt: p0.toString(),
          lineHt: m0.toString(),
        },
      };
    }
  }
  return null;
}

function bonSansPrix(rest: string, reference: string | null): { line: TextNoteLine; deduced: boolean } | null {
  // Bon écrit simplement, sans prix : « 4 KG CITRON », « 3 cartons de coca 33cl », « 12 salades » (C03-404). Sans mot d'unité, ou
  // avec un nom qui peut être une adresse, la ligne n'est gardée que si la commande contient ce produit (`deduced`).
  const simple = /^(\d{1,3}(?:[.,]\d{1,3})?)\s*([A-Za-zÀ-ÿ]{1,12})\b\.?(?:\s+(.*))?$/.exec(rest);
  const count = simple && toDec(simple[1]!);
  if (simple && count?.gt(0) && !(hasCents(simple[1]!) && !isUnitWord(normalizeLabel(simple[2]!)))) {
    const u = isUnitWord(normalizeLabel(simple[2]!)) ? simple[2]! : null;
    const name = cleanLabel(u ? (simple[3] ?? "").replace(/^(?:de |d['’])/i, "") : `${simple[2]!} ${simple[3] ?? ""}`);
    // Un autre nombre qui compte (« 5 kg sucre 2 sacs », un prix, une colonne) : lu plus bas, comme avant.
    const other = [...name.matchAll(NUM_UNIT)].some(
      (m) => !m[3] && (isMoney(m[1]!) || !m[2] || !MEASURE_WORDS.has(normalizeLabel(m[2]))),
    );
    if (!other && !(simple[3] ?? "").includes("\t") && /[a-zà-ÿ]{3}/i.test(name))
      return {
        deduced: u === null,
        line: { label: name, reference, quantity: count.toString(), unit: u, unitPriceHt: null, lineHt: null },
      };
  }
  return null;
}

function nombresDeLaLigne(rest: string) {
  // Nombres de la ligne (« 82% », « 35 % » font partie du nom), chacun avec l'unité écrite juste après (« 5 kg », « 90L », « 3 fûts »).
  const all: Num[] = [],
    rebates: Rebate[] = [];
  for (const m of rest.matchAll(NUM_UNIT)) {
    const v = toDec(m[1]!);
    if (v === null) continue;
    if (m[3]) {
      if (v.gt(0) && v.lt(100)) rebates.push({ start: m.index ?? 0, keep: new D(100).minus(v).div(100) });
      continue;
    }
    const w = m[2] ? normalizeLabel(m[2]) : "";
    const unit = w && isUnitWord(w) ? m[2]! : null;
    all.push({
      raw: m[1]!,
      v,
      start: m.index ?? 0,
      unit,
      glued: !!unit && !/^\s/.test(rest.slice((m.index ?? 0) + m[1]!.length)),
      measure: !!unit && MEASURE_WORDS.has(w),
      // « FILM 300M », « COCA 6X1,5L » : nombre collé à des lettres qui ne sont pas une unité, il fait partie du nom.
      named: !unit && /[A-Za-zÀ-ÿ]/.test(rest[(m.index ?? 0) + m[1]!.length] ?? ""),
    });
  }
  return { all, rebates };
}

/** Quantité × prix = montant, remise comprise. */
function troisNombres(nums: Num[], rebates: Rebate[], euro: boolean, left: { tries: number }): Lu | null {
  // Au moins le prix ou le montant porte ses centimes : « Lait 1L   24   24 » (commandé, livré) n'est pas 1 L à 24 € (C03-152).
  const priced = (j: number, k: number) => euro || isMoney(nums[j]!.raw) || isMoney(nums[k]!.raw);
  // Triplet cohérent q × p = m (le plus à droite d'abord : les montants sont en fin de ligne).
  for (let k = nums.length - 1; k >= 2; k--)
    for (let j = k - 1; j >= 1; j--)
      for (let i = j - 1; i >= 0; i--) {
        if (--left.tries < 0) return null;
        // « 2   0   12,00   0,00 » : deux commandés, aucun livré. Le zéro est la quantité, pas le prix (C03-368).
        const none = nums[i]!.v.isZero() && !isMoney(nums[i]!.raw) && nums[j]!.v.gt(0) && nums[k]!.v.isZero();
        if ((!nums[i]!.v.gt(0) && !none) || !priced(j, k)) continue;
        // Trois décimales au bout de la ligne : un poids, jamais un montant (« cat 1   5,000   5,000 kg » n'est pas 1 × 5 €).
        if (/,\d{3}$/.test(nums[k]!.raw) || (/,\d{3}$/.test(nums[j]!.raw) && nums[k]!.measure)) continue;
        const gross = nums[i]!.v.times(nums[j]!.v);
        // Remise imprimée entre le prix et le montant (« 5   14,40   10 %   64,80 ») : le prix retenu est le prix net (C03-153).
        const rebate = near(gross, nums[k]!.v)
          ? null
          : rebates.find(
              (x) =>
                x.start > nums[j]!.start &&
                x.start < nums[k]!.start &&
                --left.tries >= 0 &&
                near(gross.times(x.keep), nums[k]!.v),
            );
        if (rebate === undefined) continue;
        const pu = rebate ? written(nums[j]!.v.times(rebate.keep).toDecimalPlaces(4)) : nums[j]!.raw;
        return { qi: i, q: nums[i]!.raw, pu, total: nums[k]!.raw, deduced: false };
      }
  return null;
}

function virguleRendue(nums: Num[], firstUnit: string | null): Lu | null {
  // Virgule perdue à la lecture (« 2,5 kg » lu « 25 kg ») ou point décimal (« 1.250 kg ») : le montant de la ligne la rend.
  // Seulement au poids ou au litre : « 250 pièces à 4,50 le cent » est un vrai compte. Une contenance ronde (« fût 30 L »)
  // n'est pas touchée.
  const weighed = nums.at(-3);
  if (weighed && !weighed.glued && WEIGHED.has(normalizeLabel(weighed.unit ?? firstUnit ?? ""))) {
    const [price, amount] = [nums.at(-2)!, nums.at(-1)!];
    if (hasCents(price.raw) && hasCents(amount.raw) && price.v.gt(0) && weighed.v.gt(0) && !weighed.raw.includes(","))
      for (const by of [10, 100, 1000]) {
        const real = weighed.v.div(by);
        if (!near(real.times(price.v), amount.v) || (real.isInteger() && !weighed.raw.includes("."))) continue;
        return { qi: nums.length - 3, q: written(real), pu: price.raw, total: amount.raw, deduced: false };
      }
  }
  return null;
}

function quantiteDeduite(nums: Num[]): Lu | null {
  // Quantité illisible, prix et montant lus : montant ÷ prix, seulement si le compte tombe juste (C03-154).
  const [before, last] = [nums.at(-2), nums.at(-1)];
  if (before && last && [before, last].every((n) => hasCents(n.raw) && !n.unit && n.v.gt(0))) {
    const count = last.v.div(before.v).toDecimalPlaces(0);
    if (
      nums.slice(0, -2).every((n) => n.glued && n.measure) &&
      count.gt(0) &&
      before.v.times(count).minus(last.v).abs().lte("0.01")
    )
      return { qi: nums.length - 2, q: count.toString(), pu: before.raw, total: last.raw, deduced: true };
  }
  return null;
}

function sansPrixCoherent(nums: Num[], rest: string, cols: Columns): Lu {
  // Nombre écrit dans le nom (« Chablis 2022 », « Crevettes 40/60 ») quand d'autres suivent dans leurs colonnes : jamais la
  // quantité (C03-157). Le nom s'arrête à la première colonne.
  const nameEnd = rest.indexOf("\t");
  const inName = (n: Num) =>
    !n.unit &&
    !isMoney(n.raw) &&
    (/^(?:19|20)\d{2}$/.test(n.raw) || (nameEnd > 0 && n.start < nameEnd && nums.some((x) => x.start > nameEnd)));
  const counts = nums.filter((n) => !inName(n) && !(n.glued && n.measure));
  // Colis × pièces par colis = total de pièces : la quantité est le total.
  const pieces = counts.findIndex(
    (n, i) => i >= 2 && !isMoney(n.raw) && counts[i - 2]!.v.gt(0) && counts[i - 2]!.v.times(counts[i - 1]!.v).eq(n.v),
  );
  const plain = counts.filter((n) => !isMoney(n.raw));
  const chosen =
    counts.find((n) => n.unit && !n.measure) ??
    (pieces >= 0 && !cols.lastCount ? counts[pieces] : cols.lastCount ? plain.at(-1) : undefined) ??
    (counts.length < nums.length ? counts[0] : undefined);
  // Sans prix cohérents : la quantité est le premier nombre suivi d'une unité de comptage ou de colis ; une contenance collée
  // au nom (« Lait 1L », « Fût 30L », « Farine 25KG ») suivie d'un autre nombre fait partie du libellé.
  let qi = chosen ? nums.indexOf(chosen) : -1;
  if (qi < 0) qi = nums.length > 1 && nums[0]!.glued && nums[0]!.measure ? 1 : 0;
  const end = nums[nums.length - 1]!;
  const priced = nums.length - 1 > qi && hasCents(end.raw);
  // « Baguette   40   0,95 » sous un en-tête « Quantité, Prix » : 0,95 € l'une, pas 0,95 € les quarante (C03-158).
  return {
    qi,
    q: nums[qi]!.raw,
    pu: priced && cols.priceOnly ? end.raw : null,
    total: priced && !cols.priceOnly ? end.raw : null,
    deduced: false,
  };
}

/** Ligne lue ; `deduced` : quantité illisible, retrouvée par montant ÷ prix (gardée seulement pour un produit attendu). */
function readProductLine(
  raw: string,
  cols: Columns = NO_COLUMNS,
  /** Essais encore permis dans le document. */
  left = { tries: MAX_TRIES },
): { line: TextNoteLine; deduced: boolean } | null {
  if (raw.length > MAX_LINE) return null;
  // Deux espaces ou plus séparent deux colonnes : gardés sous forme de tabulation. Réunis en un seul espace, « 2   128,00 »
  // (deux fûts à 128 €) devenait 2 128 fûts (C03-151).
  const absent = withoutAbsence(raw.trim());
  if (absent !== null) {
    const named = readProductLine(absent, cols, left);
    return named && { ...named, line: { ...named.line, quantity: "0", unitPriceHt: null, lineHt: null } };
  }
  const line = raw
    .replace(/[|¦]/g, "  ")
    .replace(/\s{2,}|\t/g, "\t")
    // L'accent de « fût » se lit souvent « fat » : le fût ne ressemblait plus à celui de la commande.
    .replace(/\bf[aäi]t\b(?=.*\d\s?L\b)/gi, "fût")
    .trim();
  if (line.length < 4) return null;
  const norm = normalizeLabel(line);
  if (SKIP.test(norm) || HEADER.test(norm) || /^(tva|ttc|total|t v a)/.test(norm)) return null;
  const { rest, reference, firstUnit } = debutDeLigne(line);
  const court = quantiteEnTete(rest, reference) ?? bonSansPrix(rest, reference);
  if (court) return court;
  const { all, rebates } = nombresDeLaLigne(rest);
  const free = all.filter((n) => !n.named);
  const nums = free.length ? free : all;
  if (!nums.length || nums[0]!.start <= 0) return null;
  const { qi, q, pu, total, deduced } =
    troisNombres(nums, rebates, rest.includes("€"), left) ??
    virguleRendue(nums, firstUnit) ??
    quantiteDeduite(nums) ??
    sansPrixCoherent(nums, rest, cols);
  // Le libellé va jusqu'à la quantité : il garde la contenance écrite dans le nom (« FUT BIERE 30L », « COCA 6X1,5L »).
  const label = cleanLabel(rest.slice(0, nums[qi]!.start));
  if (!/[a-zà-ÿ]{3}/i.test(label)) return null;
  const unit = nums[qi]!.unit ?? firstUnit;
  const s = (v: string | null) => (v === null ? null : toDec(v)!.toString());
  if (TAKEN_BACK.test(line))
    return { line: { label, reference, quantity: null, unit, unitPriceHt: null, lineHt: null }, deduced: false };
  return { line: { label, reference, quantity: s(q), unit, unitPriceHt: s(pu), lineHt: s(total) }, deduced };
}

/** Libellé sans les colonnes chiffrées qui le suivent (« Beurre doux 250g   20 » : 20 est la quantité commandée). */
function cleanLabel(raw: string): string {
  return raw
    .replace(/^\s*[x×]\s+/i, "")
    .replace(/(?:[-:;*•.]+|\s[x×])\s*$/i, "")
    .replace(/\t[\d.,\s]*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

/**
 * Une lettre mal lue (« Cétes de Provence ») : le mot est corrigé d'après les produits commandés, seulement si la ligne ne
 * ressemblait à aucun d'eux et que la correction la fait reconnaître. Mots de cinq lettres et plus, une seule lettre d'écart ;
 * chiffres pris pour des lettres (« TSS » pour « T55 », « 50ci » pour « 50cl ») à toute longueur.
 */
function labelRepairer(names: readonly string[], known: (label: string) => boolean) {
  const vocabulary = new Set(names.flatMap((n) => normalizeLabel(n).split(" ")).filter((w) => w.length >= 2));
  const shape = (w: string) => w.replace(/s/g, "5").replace(/o/g, "0").replace(/[il]/g, "1");
  const twins = new Map<string, string>();
  for (const v of vocabulary) if (/\d/.test(v) && !twins.has(shape(v))) twins.set(shape(v), v);
  // Un mot connu, rangé sous chacune de ses formes à une lettre manquante : ceux à une lettre d'écart se trouvent sans tout relire.
  const holes = (w: string) => Array.from({ length: w.length }, (_, i) => `${w.slice(0, i)}?${w.slice(i + 1)}`);
  const byHole = new Map<string, string[]>();
  for (const v of vocabulary)
    if (v.length >= 5 && v.length <= 60)
      for (const h of holes(v)) {
        const list = byHole.get(h);
        if (list) list.push(v);
        else byHole.set(h, [v]);
      }
  const repairWord = (word: string): string => {
    const w = normalizeLabel(word);
    if (w.length < 2 || vocabulary.has(w)) return word;
    const twin = twins.get(shape(w));
    if (twin) return twin;
    if (w.length < 5 || w.length > 60) return word;
    const near = holes(w).flatMap((h) => byHole.get(h) ?? []);
    return near.length === 1 ? near[0]! : word;
  };
  return (label: string): string => {
    if (!names.length || known(label)) return label;
    const fixed = label.split(" ").map(repairWord).join(" ");
    return known(fixed) ? fixed : label;
  };
}

/**
 * Sur un bon qui porte des prix, un nombre à centimes sans unité est un prix ou un montant, jamais une quantité : si la
 * quantité n'a pas été lue, la ligne est « à vérifier » au lieu d'un faux écart (« 56,94 bidons »).
 */
function withoutFalseQuantity(l: TextNoteLine, raw: string): TextNoteLine {
  if (l.unitPriceHt !== null || l.unit || l.quantity === null) return l;
  const money = [...raw.matchAll(NUM_UNIT)].some((m) => hasCents(m[1]!) && toDec(m[1]!)?.eq(l.quantity!));
  if (!money) return l;
  return l.lineHt === null
    ? { ...l, quantity: null, lineHt: l.quantity }
    : { ...l, quantity: null, unitPriceHt: l.quantity };
}

/**
 * Texte complet d'un bon → en-tête (numéro, date, fournisseur supposé) et lignes de produit. Avec `expectedNames` (produits
 * de la commande), une ligne sans triplet cohérent n'est gardée que si son libellé ressemble à un produit attendu : le
 * bruit d'OCR (adresses, mentions légales) ne devient pas « produit non commandé ».
 */
export function parseDeliveryNoteText(text: string, expectedNames: readonly string[] = []): TextNote {
  const rows = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  let number: string | null = null;
  let numberAt = rows.length;
  const dates: string[] = [];
  for (const [at, row] of rows.slice(0, 40).entries()) {
    const r = row.replace(/\s+/g, " ");
    const n = normalizeLabel(r);
    if (!number) {
      const m =
        r.match(
          /\b(?:BL|B\.L\.|bon de livraison|livraison) ?(?:n[°o]|num(?:[ée]ro)?)? ?[:.#]? ?([A-Z0-9][A-Z0-9/-]{2,24})/i,
        ) ?? r.match(/\bn[°o] ?(?:de )?(?:bl|bon)? ?[:.#]? ?([A-Z0-9][A-Z0-9/-]{2,24})/i);
      if (m && /\d/.test(m[1]!)) [number, numberAt] = [m[1]!, at];
    }
    const day = isoDate(r);
    if (!day) continue;
    // Le jour de la commande ou celui prévu pour la livraison n'est pas la date du bon (C12-407).
    const other = /\b(commande|prevue?|souhaitee?|echeance|dlc|ddm|dluo)\b/.test(n);
    dates[other ? 2 : /\b(date|livre|livraison|bl|le|du)\b/.test(n) ? 0 : 1] ??= day;
  }
  const date = dates.find(Boolean) ?? null;
  // « Beurre 2 colis » est un produit du bon, pas son fournisseur ; « Les 3 Fermes », avant le numéro, reste un nom (C12-407).
  const isProduct = (r: string, at: number) => {
    const p = parseProductLine(r);
    return !!p && (at > numberAt || p.unit !== null || p.unitPriceHt !== null);
  };
  const supplierName =
    rows
      .slice(0, 40)
      .find(
        (r, at) =>
          /[a-z]{3}/i.test(r) &&
          !/\d{3}|%|€/.test(r) &&
          r.length <= 60 &&
          !/livraison|facture|date|client|\bBL\b/i.test(r) &&
          !isProduct(r, at) &&
          !SKIP.test(normalizeLabel(r)),
      )
      ?.slice(0, 150) ?? null;
  const columns = columnsOf(rows);
  const left = { tries: MAX_TRIES };
  // Produits de la commande préparés une fois : les relire à chaque ligne arrêtait le serveur sur un long document (C13-099).
  const near = labelIndex(expectedNames);
  const repair = labelRepairer(expectedNames, (l) => near(l, MATCH_THRESHOLD).length > 0);
  const read = rows.flatMap((raw) => {
    const p = readProductLine(raw, columns, left);
    return p ? [{ raw, ...p }] : [];
  });
  const hasPrices = read.some((p) => p.line.unitPriceHt !== null && !p.deduced);
  const lines: TextNoteLine[] = [];
  for (const { raw, line: asRead, deduced } of read) {
    const line = { ...asRead, label: repair(asRead.label) };
    const coherent = line.unitPriceHt !== null && !deduced;
    const looksExpected = near(line.label, 0.5).length > 0;
    if (deduced ? !looksExpected : expectedNames.length && !coherent && !looksExpected) continue;
    lines.push(hasPrices ? withoutFalseQuantity(line, raw) : line);
    if (lines.length >= 200) break;
  }
  return { supplierName, number, date, lines };
}

/**
 * Qualité d'une lecture, pour garder la meilleure de deux : un point par ligne commandée retrouvée avec sa quantité, un second
 * si quantité × prix = montant.
 */
export function readQuality(note: TextNote, expectedNames: readonly string[]): number {
  const near = labelIndex(expectedNames);
  return note.lines
    .filter((l) => l.quantity !== null && near(l.label, 0.5).length > 0)
    .reduce((n, l) => n + (l.unitPriceHt === null ? 1 : 2), 0);
}

/** Quantité × prix = montant : la ligne se prouve elle-même. */
const proven = (l: TextNoteLine) => l.quantity !== null && l.unitPriceHt !== null && l.lineHt !== null;

/**
 * Plusieurs lectures du même bon réunies : la meilleure, complétée par les lignes que les autres ont mieux lues. Une ligne qui se
 * prouve (quantité × prix = montant) n'est jamais remplacée ; une ligne incomplète l'est par une ligne prouvée du même produit.
 */
export function mergeReadings(notes: readonly TextNote[], expectedNames: readonly string[]): TextNote {
  const [best, ...others] = [...notes].sort((a, b) => readQuality(b, expectedNames) - readQuality(a, expectedNames));
  if (!best) return { supplierName: null, number: null, date: null, lines: [] };
  const near = labelIndex(expectedNames);
  const lines = [...best.lines];
  for (const note of others)
    for (const l of note.lines) {
      if (l.quantity === null || !near(l.label, 0.5).length) continue;
      const same = lines.flatMap((x, i) => (labelSimilarity(x.label, l.label) >= MATCH_THRESHOLD ? [i] : []));
      if (!same.length) lines.push(l);
      else if (proven(l) && !same.some((i) => proven(lines[i]!) && lines[i]!.quantity === l.quantity)) {
        const weak = same.find((i) => !proven(lines[i]!));
        if (weak !== undefined) lines[weak] = l;
      }
    }
  // Sans montant pour la prouver, une quantité vaut par l'accord de deux lectures ; si toutes diffèrent, elle est à vérifier.
  const alone = (list: readonly TextNoteLine[], label: string) => {
    const same = list.filter((x) => labelSimilarity(x.label, label) >= MATCH_THRESHOLD);
    return same.length === 1 ? same[0]! : null;
  };
  const agreed = (l: TextNoteLine): TextNoteLine => {
    if (l.quantity === null || proven(l) || !others.length || !alone(lines, l.label)) return l;
    const votes = notes.flatMap((n) => alone(n.lines, l.label)?.quantity ?? []);
    if (votes.every((v) => v === l.quantity)) return l;
    const shared = votes.find((v, i) => votes.indexOf(v) !== i);
    return { ...l, quantity: shared ?? null };
  };
  return {
    supplierName: best.supplierName ?? others.find((n) => n.supplierName)?.supplierName ?? null,
    number: best.number ?? others.find((n) => n.number)?.number ?? null,
    date: best.date ?? others.find((n) => n.date)?.date ?? null,
    lines: lines.map(agreed),
  };
}

/**
 * Inutile de relire encore : chaque produit commandé est prouvé par son montant, ou, sur un bon sans prix, deux lectures ont
 * trouvé les mêmes quantités pour tous.
 */
export function readEnough(notes: readonly TextNote[], expectedNames: readonly string[], products: number): boolean {
  if (readQuality(mergeReadings(notes, expectedNames), expectedNames) >= 2 * products) return true;
  const [a, b] = notes.slice(-2);
  if (!a || !b || [a, b].some((n) => n.lines.some((l) => l.unitPriceHt !== null || l.lineHt !== null))) return false;
  const found = (n: TextNote) => n.lines.map((l) => `${normalizeLabel(l.label)}=${l.quantity}`).join("\n");
  return readQuality(b, expectedNames) >= products && found(a) === found(b);
}

/**
 * « 3250 kg » lu pour 3,250 kg commandés, sans montant pour le prouver : une virgule s'est sans doute perdue. La quantité est
 * laissée « à vérifier », ni recopiée ni corrigée d'office : la réception ne se préremplit pas de trois tonnes.
 */
export function withoutLostComma<T extends TextNote>(
  note: T,
  expected: readonly { name: string; aliases?: readonly string[]; unit?: string; quantity: string }[],
): T {
  const labels = expected.flatMap((e, i) => [e.name, ...(e.aliases ?? [])].map((label) => ({ label, i })));
  const near = labelIndex(labels.map((l) => l.label));
  const lost = (l: TextNoteLine) =>
    l.quantity !== null &&
    !proven(l) &&
    near(l.label, MATCH_THRESHOLD).some(({ i }) => {
      const e = expected[labels[i]!.i]!;
      if (!WEIGHED.has(normalizeLabel(l.unit ?? e.unit ?? ""))) return false;
      const ordered = new D(e.quantity);
      return [10, 100, 1000].some((by) => ordered.times(by).eq(l.quantity!));
    });
  return { ...note, lines: note.lines.map((l) => (lost(l) ? { ...l, quantity: null } : l)) };
}

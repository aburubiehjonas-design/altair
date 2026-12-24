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
import { labelSimilarity, normalizeLabel } from "@/lib/finance/document-match";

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
/** Nombre, éventuellement suivi d'un « % » (fait partie du nom) ou d'un mot d'unité, collé ou non (« 90L », « 3 fûts »). */
const NUM_UNIT =
  /(?<![\w,.])(\d{1,3}(?:[  .]\d{3})+(?:,\d{1,4})?|\d+(?:[.,]\d{1,4})?)(?:\s?([a-zA-Zéèêûô]{1,10})\b|(\s?%))?(?![\d])/g;
const SKIP =
  /\b(total|sous[- ]?total|tva|t\.v\.a|ttc|net a payer|montant net|base ht|remise globale|acompte|page \d|frais de port|port(?! salut)|consigne|escompte|reglement|echeance|iban|siret|siren|rcs|capital|telephone|tel|fax|email|e-mail|www|http|livre a|adresse|client|code client|signature)\b/;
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
const hasCents = (raw: string) => /[.,]\d{2}$/.test(raw.replace(/[  ]/g, ""));
const near = (a: D, b: D) =>
  a
    .minus(b)
    .abs()
    .lte(D.max(new D("0.02"), b.abs().times("0.005")));

function isoDate(s: string): string | null {
  const m = s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/);
  if (!m) return null;
  const y = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
  const mo = Number(m[2]),
    d = Number(m[1]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Découpe une ligne de texte en produit (ou null si ce n'est pas une ligne de produit). */
export function parseProductLine(raw: string): TextNoteLine | null {
  const line = raw.replace(/[|¦]/g, " ").replace(/\s+/g, " ").trim();
  if (line.length < 4) return null;
  const norm = normalizeLabel(line);
  if (SKIP.test(norm) || HEADER.test(norm) || /^(tva|ttc|total|t v a)/.test(norm)) return null;
  // Référence en tête : code-barres (8 à 14 chiffres) ou code alphanumérique contenant au moins un chiffre.
  let rest = line,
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
      (m) => !m[3] && (hasCents(m[1]!) || (m[2] && UNIT_WORDS.has(normalizeLabel(m[2])))),
    );
    if (useful) {
      reference = digits[1]!;
      rest = after;
    }
  }
  // Quantité en tête (« 10 Salade batavia 1,20 12,00 ») : lue seulement si quantité × prix = montant.
  const lead = rest.match(
    /^(\d{1,3}(?:[.,]\d{1,3})?)\s+(?:([A-Za-zÀ-ÿ]{1,10})\s+)?(.*[A-Za-zÀ-ÿ].*?)\s+(\S+)\s*€?\s+(\S+)\s*€?$/,
  );
  if (lead && /[a-zà-ÿ]{3}/i.test(lead[3]!) && hasCents(lead[4]!) && hasCents(lead[5]!)) {
    const [q0, p0, m0] = [toDec(lead[1]!), toDec(lead[4]!), toDec(lead[5]!)];
    if (q0?.gt(0) && p0?.gt(0) && m0 && near(q0.times(p0), m0)) {
      const u = lead[2] && UNIT_WORDS.has(normalizeLabel(lead[2])) ? lead[2] : null;
      return {
        label: `${u ? "" : lead[2] ? `${lead[2]} ` : ""}${lead[3]!}`.trim().slice(0, 300),
        reference,
        quantity: q0.toString(),
        unit: u,
        unitPriceHt: p0.toString(),
        lineHt: m0.toString(),
      };
    }
  }
  // Nombres de la ligne (« 82% », « 35 % » font partie du nom), chacun avec l'unité écrite juste après (« 5 kg », « 90L », « 3 fûts »).
  const nums: { raw: string; v: D; start: number; unit: string | null; glued: boolean; measure: boolean }[] = [];
  for (const m of rest.matchAll(NUM_UNIT)) {
    if (m[3]) continue;
    const v = toDec(m[1]!);
    if (v === null) continue;
    const w = m[2] ? normalizeLabel(m[2]) : "";
    const unit = w && UNIT_WORDS.has(w) ? m[2]! : null;
    nums.push({
      raw: m[1]!,
      v,
      start: m.index ?? 0,
      unit,
      glued: !!unit && !/^\s/.test(rest.slice((m.index ?? 0) + m[1]!.length)),
      measure: !!unit && MEASURE_WORDS.has(w),
    });
  }
  if (!nums.length || nums[0]!.start <= 0) return null;
  let q: string | null = null,
    pu: string | null = null,
    total: string | null = null,
    qi = -1;
  // Triplet cohérent q × p = m (le plus à droite d'abord : les montants sont en fin de ligne).
  outer: for (let k = nums.length - 1; k >= 2; k--)
    for (let j = k - 1; j >= 1; j--)
      for (let i = j - 1; i >= 0; i--) {
        if (nums[i]!.v.gt(0) && near(nums[i]!.v.times(nums[j]!.v), nums[k]!.v)) {
          qi = i;
          q = nums[i]!.raw;
          pu = nums[j]!.raw;
          total = nums[k]!.raw;
          break outer;
        }
      }
  if (qi < 0) {
    // Sans prix cohérents : la quantité est le premier nombre suivi d'une unité de comptage ou de colis ; une contenance collée
    // au nom (« Lait 1L », « Fût 30L », « Farine 25KG ») suivie d'un autre nombre fait partie du libellé.
    qi = nums.findIndex((n) => n.unit && !n.measure);
    if (qi < 0) qi = nums.length > 1 && nums[0]!.glued && nums[0]!.measure ? 1 : 0;
    q = nums[qi]!.raw;
    const last = nums[nums.length - 1]!;
    if (nums.length - 1 > qi && hasCents(last.raw)) total = last.raw;
  }
  // Le libellé va jusqu'à la quantité : il garde la contenance écrite dans le nom (« FUT BIERE 30L », « COCA 6X1,5L »).
  const label = rest
    .slice(0, nums[qi]!.start)
    .replace(/(?:[-:;*•.]+|\s[x×])\s*$/i, "")
    .trim();
  if (!/[a-zà-ÿ]{3}/i.test(label)) return null;
  const unit = nums[qi]!.unit;
  const s = (v: string | null) => (v === null ? null : toDec(v)!.toString());
  return { label: label.slice(0, 300), reference, quantity: s(q), unit, unitPriceHt: s(pu), lineHt: s(total) };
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
  let number: string | null = null,
    date: string | null = null;
  for (const r of rows.slice(0, 40)) {
    const n = normalizeLabel(r);
    if (!number) {
      const m =
        r.match(
          /\b(?:BL|B\.L\.|bon de livraison|livraison)\s*(?:n[°o]|num(?:[ée]ro)?)?\s*[:.#]?\s*([A-Z0-9][A-Z0-9/-]{2,24})/i,
        ) ?? r.match(/\bn[°o]\s*(?:de\s+)?(?:bl|bon)?\s*[:.#]?\s*([A-Z0-9][A-Z0-9/-]{2,24})/i);
      if (m && /\d/.test(m[1]!)) number = m[1]!;
    }
    if (!date && /\b(date|livre|livraison|le)\b/.test(n)) date = isoDate(r);
  }
  date ??=
    rows
      .slice(0, 40)
      .map(isoDate)
      .find((d) => d !== null) ?? null;
  const supplierName =
    rows
      .find(
        (r) =>
          /[a-z]{3}/i.test(r) && !/\d{3}/.test(r) && r.length <= 60 && !/livraison|facture|date|client|\bBL\b/i.test(r),
      )
      ?.slice(0, 150) ?? null;
  const lines: TextNoteLine[] = [];
  for (const r of rows) {
    const p = parseProductLine(r);
    if (!p) continue;
    const coherent = p.unitPriceHt !== null;
    const looksExpected = expectedNames.some((e) => labelSimilarity(e, p.label) >= 0.5);
    if (expectedNames.length && !coherent && !looksExpected) continue;
    lines.push(p);
    if (lines.length >= 200) break;
  }
  return { supplierName, number, date, lines };
}

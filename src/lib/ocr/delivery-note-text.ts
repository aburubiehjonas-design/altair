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

export interface TextNoteLine { label: string; reference: string | null; quantity: string | null; unit: string | null; unitPriceHt: string | null; lineHt: string | null }
export interface TextNote { supplierName: string | null; number: string | null; date: string | null; lines: TextNoteLine[] }

/** Nombre écrit à la française : « 12 », « 12,5 », « 1 234,50 », « 1.234,50 », « 12.50 ». */
const NUM = /(?<![\w,.])(\d{1,3}(?:[  .]\d{3})+(?:,\d{1,4})?|\d+(?:[.,]\d{1,4})?)(?![\w])/g;
const UNIT_WORDS = new Set(["kg", "kgs", "kilo", "kilos", "g", "gr", "l", "lt", "litre", "litres", "cl", "ml", "pce", "pces", "pc", "pcs", "piece", "pieces", "u", "un", "unite", "unites",
  "colis", "carton", "cartons", "ct", "crt", "bt", "btl", "bouteille", "bouteilles", "botte", "bottes", "sac", "sacs", "barq", "barquette", "plateau", "fut"]);
const SKIP = /\b(total|sous[- ]?total|tva|t\.v\.a|ttc|net a payer|montant net|base ht|remise globale|acompte|page \d|frais de port|port|consigne|escompte|reglement|echeance|iban|siret|siren|rcs|capital|telephone|tel|fax|email|e-mail|www|http|livre a|adresse|client|code client|signature)\b/;
const HEADER = /\b(designation|libelle|article)\b.*\b(qte|quantite|qty)\b/;

function toDec(raw: string): D | null {
  let s = raw.replace(/[  ]/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, "");
  s = s.replace(",", ".");
  try { return new D(s); } catch { return null; }
}
const hasCents = (raw: string) => /[.,]\d{2}$/.test(raw.replace(/[  ]/g, ""));
const near = (a: D, b: D) => a.minus(b).abs().lte(D.max(new D("0.02"), b.abs().times("0.005")));

function isoDate(s: string): string | null {
  const m = s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/);
  if (!m) return null;
  const y = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
  const mo = Number(m[2]), d = Number(m[1]);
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
  let rest = line, reference: string | null = null;
  const ref = rest.match(/^([A-Z0-9][A-Z0-9./-]{2,19})\s+(?=\D)/i);
  // Code en capitales sans chiffre lu (OCR : « LAIOOL » pour « LAI001 ») : référence seulement s'il précède un mot en minuscules.
  const capsRef = ref && /^[A-Z]{4,}$/.test(ref[1]!) && /^[A-Za-zÀ-ÿ]+[a-zà-ÿ]/.test(rest.slice(ref[0].length)) && /[a-zà-ÿ]/.test(rest.slice(ref[0].length, ref[0].length + 3));
  if (ref && ((/\d/.test(ref[1]!) && (/^\d{8,14}$/.test(ref[1]!) || /[A-Z]/i.test(ref[1]!))) || capsRef)) { reference = ref[1]!; rest = rest.slice(ref[0].length); }
  // Premier nombre qui n'appartient pas au libellé (« 82% », « 35 % » font partie du nom du produit).
  const firstNum = (() => { for (const m of rest.matchAll(/(?<![\w,.])\d+(?:[.,]\d+)?(\s?%)?/g)) if (!m[1]) return m.index ?? -1; return -1; })();
  if (firstNum <= 0) return null;
  const label = rest.slice(0, firstNum).replace(/[-:;*•.]+$/, "").trim();
  if (!/[a-zà-ÿ]{3}/i.test(label)) return null;
  const tail = rest.slice(firstNum);
  const nums: { raw: string; v: D; end: number }[] = [];
  for (const m of tail.matchAll(NUM)) { const v = toDec(m[1]!); if (v !== null) nums.push({ raw: m[1]!, v, end: (m.index ?? 0) + m[0].length }); }
  if (!nums.length) return null;
  // Unité : premier mot après un nombre qui ressemble à une unité (« 5 kg », « 12 pce », « 2 colis »).
  let unit: string | null = null, unitAfter = -1;
  for (let i = 0; i < nums.length && unit === null; i++) {
    const w = tail.slice(nums[i]!.end).match(/^\s*([a-zA-Zé]{1,10})\b/);
    if (w && UNIT_WORDS.has(normalizeLabel(w[1]!))) { unit = w[1]!; unitAfter = i; }
  }
  let q: string | null = null, pu: string | null = null, total: string | null = null;
  // Triplet cohérent q × p = m (le plus à droite d'abord : les montants sont en fin de ligne).
  outer: for (let k = nums.length - 1; k >= 2; k--) for (let j = k - 1; j >= 1; j--) for (let i = j - 1; i >= 0; i--) {
    if (nums[i]!.v.gt(0) && near(nums[i]!.v.times(nums[j]!.v), nums[k]!.v)) { q = nums[i]!.raw; pu = nums[j]!.raw; total = nums[k]!.raw; break outer; }
  }
  if (q === null) {
    const qi = unitAfter >= 0 ? unitAfter : 0;
    q = nums[qi]!.raw;
    const last = nums[nums.length - 1]!;
    if (nums.length - 1 > qi && hasCents(last.raw)) total = last.raw;
  }
  const s = (v: string | null) => (v === null ? null : toDec(v)!.toString());
  return { label: label.slice(0, 300), reference, quantity: s(q), unit, unitPriceHt: s(pu), lineHt: s(total) };
}

/**
 * Texte complet d'un bon → en-tête (numéro, date, fournisseur supposé) et lignes de produit. Avec `expectedNames` (produits
 * de la commande), une ligne sans triplet cohérent n'est gardée que si son libellé ressemble à un produit attendu : le
 * bruit d'OCR (adresses, mentions légales) ne devient pas « produit non commandé ».
 */
export function parseDeliveryNoteText(text: string, expectedNames: readonly string[] = []): TextNote {
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let number: string | null = null, date: string | null = null;
  for (const r of rows.slice(0, 40)) {
    const n = normalizeLabel(r);
    if (!number) {
      const m = r.match(/\b(?:BL|B\.L\.|bon de livraison|livraison)\s*(?:n[°o]|num(?:[ée]ro)?)?\s*[:.#]?\s*([A-Z0-9][A-Z0-9/-]{2,24})/i)
        ?? r.match(/\bn[°o]\s*(?:de\s+)?(?:bl|bon)?\s*[:.#]?\s*([A-Z0-9][A-Z0-9/-]{2,24})/i);
      if (m && /\d/.test(m[1]!)) number = m[1]!;
    }
    if (!date && /\b(date|livre|livraison|le)\b/.test(n)) date = isoDate(r);
  }
  date ??= rows.slice(0, 40).map(isoDate).find((d) => d !== null) ?? null;
  const supplierName = rows.find((r) => /[a-z]{3}/i.test(r) && !/\d{3}/.test(r) && r.length <= 60 && !/livraison|facture|date|client|\bBL\b/i.test(r))?.slice(0, 150) ?? null;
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

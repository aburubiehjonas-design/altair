/**
 * Mercuriale en photo ou en PDF (audit ACHATS-001, 13/12/2026) : le texte lu par l'OCR locale (Tesseract, gratuit) est
 * découpé en lignes « référence · désignation · … · prix ». Fonction pure, sans flottant : les prix restent des chaînes
 * décimales. Le prix retenu est le dernier nombre de la ligne écrit avec ses centimes (« 12,50 », « 1 234,00 ») : sur une
 * mercuriale, la dernière colonne chiffrée est le tarif. Une ligne sans prix à centimes est écartée (en-têtes, poids seuls).
 * Ce qui est lu passe ensuite par le même aperçu qu'un fichier Excel : rien n'est enregistré sans validation.
 */
import { parseProductLine } from "@/lib/ocr/delivery-note-text";
import { MAX_PRICE_LIST_ROWS, PriceListError, normalizeLabel, type PriceList, type PriceListRow } from "./price-list";

const PRICE = /(?<![\w,.])(\d{1,3}(?:[  .]\d{3})+,\d{2}|\d+[.,]\d{2})(?:\s?€)?(?![\w,.]?\d)/g;

const normalize = (raw: string): string | null => {
  let s = raw.replace(/[  ]/g, "");
  if (/^\d{1,3}(\.\d{3})+,\d{2}$/.test(s)) s = s.replace(/\./g, "");
  s = s.replace(",", ".");
  return /^\d{1,13}\.\d{2}$/.test(s) ? s.replace(/^0+(?=\d)/, "") : null;
};

/**
 * Lignes de prix lues dans le texte d'une photo ou d'un PDF de mercuriale. `column` : colonne de prix à lire quand une
 * ligne en porte plusieurs (1 = la plus à gauche) ; par défaut la dernière. Une ligne qui n'a pas cette colonne est gardée
 * sans prix (« illisible » dans l'aperçu), jamais complétée par un autre prix de la ligne.
 */
export function priceRowsFromText(text: string, column?: number): PriceList {
  const rows: PriceListRow[] = [];
  let count = 1;
  text.split(/\r?\n/).forEach((raw, i) => {
    const p = parseProductLine(raw);
    if (!p) return;
    const prices = [...raw.matchAll(PRICE)].filter((m) => {
      const v = normalize(m[1]!);
      return v !== null && v !== "0.00";
    });
    if (!prices.length) return;
    count = Math.max(count, prices.length);
    const pick = column ? prices[column - 1] : prices[prices.length - 1];
    rows.push({
      line: i + 1,
      ref: p.reference,
      name: p.label,
      unit: p.unit,
      price: pick ? normalize(pick[1]!) : null,
      rawPrice: pick?.[1] ?? "",
    });
  });
  if (!rows.length)
    throw new PriceListError(
      "Aucun prix lu sur ce document. Reprenez une photo nette, bien à plat, ou déposez le fichier Excel du fournisseur.",
    );
  if (rows.length > MAX_PRICE_LIST_ROWS) throw new PriceListError(`Trop de lignes (maximum ${MAX_PRICE_LIST_ROWS}).`);
  return {
    rows,
    headerLine: 0,
    columns: { ref: "Référence (lue)", name: "Désignation (lue)", price: "Prix (lu)", unit: null },
    ...(count > 1 ? { priceColumns: { count, chosen: column && column <= count ? column : count } } : {}),
  };
}

/**
 * Fournisseur d'une mercuriale déposée sans le choisir (Mercuriales › Importer) : son nom, comparé sans accents ni
 * majuscules, dans le nom du fichier ou dans le document. Le nom le plus long l'emporte (« Metro Cash » avant « Metro ») ;
 * deux fournisseurs de même longueur trouvés, ou aucun : null, l'utilisateur choisit.
 */
export function recognizeSupplier<T extends { id: string; name: string }>(
  suppliers: T[],
  fileName: string,
  text: string,
): T | null {
  const hay = ` ${normalizeLabel(`${fileName.replace(/[._-]+/g, " ")} ${text}`)} `;
  const hits = suppliers
    .map((s) => ({ s, n: normalizeLabel(s.name) }))
    .filter((x) => x.n.length >= 3 && hay.includes(` ${x.n} `))
    .sort((a, b) => b.n.length - a.n.length);
  if (!hits.length || (hits[1] && hits[1].n.length === hits[0]!.n.length)) return null;
  return hits[0]!.s;
}

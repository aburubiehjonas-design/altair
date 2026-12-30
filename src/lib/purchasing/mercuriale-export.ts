/**
 * Export des mercuriales (v0.351, demande du porteur : « exporter une mercuriale d'un fournisseur ou les produits par catégorie,
 * minimaliste »). Un seul bouton « Exporter » sur la page Mercuriales : Quoi (tout, un fournisseur, une catégorie) ×
 * Détail (toutes les références, ou le meilleur prix par produit) × Format (Excel, CSV, PDF).
 *
 * Fonctions pures : la route lit les offres du compte (`listAllOffers`, filtrées par organisation) puis appelle
 * `buildMercurialeExport`. Montants : chaînes décimales venues de la base, jamais de flottant ; prix comparé absent →
 * « Donnée manquante » (jamais 0).
 */
import { fitText, canDraw, drawText, pdfPen, textWidth } from "@/lib/documents/pdf-scripts";
import { souffleur } from "@/lib/web/souffleur";
import { searchRank } from "@/lib/purchasing/product-search";
import "@/lib/documents/pdf-rapide";
import { wrap } from "@/lib/compliance/posting-pdf";
import { pdfCompose, pdfFallback } from "@/lib/documents/pdf-text";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { D } from "@/lib/finance";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export type ExportScope = "tout" | "fournisseur" | "famille";
export type ExportDetail = "references" | "produits";
export type ExportFormat = "xlsx" | "csv" | "pdf";

/** Une ligne de mercuriale telle que la renvoie `listAllOffers` (champs utiles seulement). */
export interface ExportOfferRow {
  offer: {
    id: string;
    itemId: string;
    supplierId: string;
    supplierRef: string | null;
    label: string | null;
    priceHt: string;
    contentQuantity: string;
    contentUnit: string;
    priceDate: string | null;
    hiddenAt: Date | null;
  };
  supplierName: string;
  itemName: string;
  family: string | null;
  /** TVA de la fiche (« 0.0550 »), null si elle reste à choisir. */
  vatRate?: string | null;
  base: { unit: string; label: string };
  normalized: D | null;
}

export interface ExportRequest {
  scope: ExportScope;
  supplierId?: string | null;
  family?: string | null;
  detail: ExportDetail;
  q?: string | null;
}

export interface ExportTable {
  title: string;
  subtitle: string;
  fileBase: string;
  head: string[];
  rows: (string | null)[][];
  /** Colonnes en euros (Excel) et alignées à droite (PDF). */
  money: string[];
  /** Largeurs relatives des colonnes pour le PDF. */
  widths: number[];
  /** Mention du bas de page du PDF ; « prix HT · exporté via ALTAIR » par défaut. */
  footer?: string;
  /** Avertissement écrit en entier sous le tableau du PDF, sur plusieurs lignes au besoin. */
  note?: string | null;
  /** Dernières lignes hors du tableau (total, remarques) : ni triées ni filtrées dans Excel. */
  tail?: number;
}

const MISSING = "Donnée manquante";
const OTHER = "Autres";
export const familyOf = (f: string | null) => f?.trim() || OTHER;

/** Décimal « 12.500000 » → « 12,5 » (Excel le lit comme un nombre, CSV à la française). Aucun flottant. */
export function frDecimal(v: string, dp: number): string {
  const s = new D(v).toDecimalPlaces(dp).toString();
  return s.replace(".", ",");
}
/** « 0.0550 » → « 5,5 % » ; vide si la TVA reste à choisir. */
const vatLabel = (v: string | null | undefined) => (v ? `${frDecimal(new D(v).times(100).toFixed(4), 2)} %` : null);
/** Prix d'une offre ; 0 € = prix à confirmer (règle des Achats), jamais « 0,00 € » dans un fichier transmis (C03-373). */
export const priceCell = (v: string) => (new D(v).isZero() ? MISSING : frDecimal(v, 4));
const isoToFr = (d: string | null) => (d ? d.split("-").reverse().join("/") : null);

export function parseExportRequest(sp: URLSearchParams): (ExportRequest & { format: ExportFormat }) | null {
  const scope = sp.get("quoi") ?? "tout";
  const detail = sp.get("detail") ?? "references";
  const format = sp.get("format") ?? "xlsx";
  if (
    !["tout", "fournisseur", "famille"].includes(scope) ||
    !["references", "produits"].includes(detail) ||
    !["xlsx", "csv", "pdf"].includes(format)
  )
    return null;
  const supplierId = sp.get("fournisseur")?.trim() || null;
  const family = sp.get("famille")?.trim() || null;
  if (scope === "fournisseur" && !(supplierId && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(supplierId)))
    return null;
  if (scope === "famille" && !family) return null;
  return {
    scope: scope as ExportScope,
    detail: detail as ExportDetail,
    format: format as ExportFormat,
    supplierId,
    family: family?.slice(0, 120) ?? null,
    q: sp.get("q")?.trim().slice(0, 120) || null,
  };
}

const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "export";

/** Filtre les offres et construit le tableau à exporter. `null` si le fournisseur demandé n'appartient pas au compte. */
export function buildMercurialeExport(
  all: readonly ExportOfferRow[],
  req: ExportRequest,
  ctx: { today: string; establishment: string },
): ExportTable | null {
  // Même recherche que la page Mercuriales : le fichier contient les lignes qu'elle montrait, ni plus ni moins.
  const q = req.q?.trim() ?? "";
  let rows = all.filter(
    (r) =>
      !q ||
      searchRank(
        r.itemName,
        `${r.supplierName} ${r.offer.supplierRef ?? ""} ${r.offer.label ?? ""} ${r.family ?? ""}`,
        q,
      ) !== null,
  );
  let what = "Toutes les mercuriales",
    target = "tout";
  if (req.scope === "fournisseur") {
    const name = all.find((r) => r.offer.supplierId === req.supplierId)?.supplierName;
    if (!name) return null;
    rows = rows.filter((r) => r.offer.supplierId === req.supplierId);
    what = `Mercuriale ${name}`;
    target = name;
  } else if (req.scope === "famille") {
    rows = rows.filter((r) => familyOf(r.family) === req.family);
    what = `Catégorie ${req.family}`;
    target = req.family ?? "";
  }
  const perLabel = (r: ExportOfferRow) => r.base.label.replace(/^par /, "");
  const subtitle = `${ctx.establishment} · ${isoToFr(ctx.today)}${q ? ` · recherche « ${req.q} »` : ""}`;
  if (req.detail === "references") {
    const t = referencesTable();
    // Mercuriale d'un seul fournisseur : son nom est dans le titre, la colonne Fournisseur est retirée.
    if (req.scope === "fournisseur")
      return { ...t, head: t.head.slice(1), widths: t.widths.slice(1), rows: t.rows.map((r) => r.slice(1)) };
    return t;
  }
  function referencesTable(): ExportTable {
    const sorted = [...rows].sort(
      (a, b) =>
        a.supplierName.localeCompare(b.supplierName, "fr") ||
        familyOf(a.family).localeCompare(familyOf(b.family), "fr") ||
        a.itemName.localeCompare(b.itemName, "fr"),
    );
    return {
      title: what,
      subtitle,
      fileBase: `mercuriale-${slug(target)}-${ctx.today}`,
      head: [
        "Fournisseur",
        "Référence",
        "Désignation",
        "Produit",
        "Catégorie",
        "Prix HT",
        "Contenu",
        "Unité",
        "TVA",
        "Prix comparé HT",
        "Par",
        "Date",
        "Commandes",
      ],
      money: ["Prix HT", "Prix comparé HT"],
      widths: [1.3, 0.8, 1.85, 1.55, 1, 0.75, 0.7, 0.75, 0.55, 1.15, 0.75, 0.85, 0.95],
      rows: sorted.map((r) => [
        r.supplierName,
        r.offer.supplierRef,
        r.offer.label ?? r.itemName,
        r.itemName,
        familyOf(r.family),
        priceCell(r.offer.priceHt),
        frDecimal(r.offer.contentQuantity, 4),
        r.offer.contentUnit,
        vatLabel(r.vatRate),
        r.normalized ? frDecimal(r.normalized.toFixed(6), 4) : MISSING,
        perLabel(r),
        isoToFr(r.offer.priceDate),
        r.offer.hiddenAt ? "masqué" : "oui",
      ]),
    };
  }
  // Meilleur prix par produit (comme l'onglet Produits) : offres visibles d'abord, puis prix comparé le plus bas.
  const byItem = new Map<string, ExportOfferRow[]>();
  for (const r of rows) {
    const l = byItem.get(r.offer.itemId);
    if (l) l.push(r);
    else byItem.set(r.offer.itemId, [r]);
  }
  const products = [...byItem.values()]
    .map((list) => {
      const best = [...list].sort(
        (a, b) =>
          Number(!!a.offer.hiddenAt) - Number(!!b.offer.hiddenAt) ||
          (a.normalized && b.normalized
            ? a.normalized.comparedTo(b.normalized)
            : a.normalized
              ? -1
              : b.normalized
                ? 1
                : 0),
      )[0]!;
      return { best, count: list.length };
    })
    .sort(
      (a, b) =>
        familyOf(a.best.family).localeCompare(familyOf(b.best.family), "fr") ||
        a.best.itemName.localeCompare(b.best.itemName, "fr"),
    );
  return {
    title: `${what} · meilleur prix par produit`,
    subtitle,
    fileBase: `meilleurs-prix-${slug(target)}-${ctx.today}`,
    head: [
      "Produit",
      "Catégorie",
      "Meilleur prix HT",
      "Par",
      "Fournisseur",
      "Référence",
      "Prix HT",
      "Contenu",
      "Unité",
      "Date",
      "Offres",
    ],
    money: ["Meilleur prix HT", "Prix HT"],
    widths: [2.1, 1.1, 1.1, 0.65, 1.4, 0.8, 0.75, 0.75, 0.65, 0.75, 0.55],
    rows: products.map(({ best: r, count }) => [
      r.itemName,
      familyOf(r.family),
      r.normalized ? frDecimal(r.normalized.toFixed(6), 4) : MISSING,
      perLabel(r),
      r.supplierName,
      r.offer.supplierRef,
      priceCell(r.offer.priceHt),
      frDecimal(r.offer.contentQuantity, 4),
      r.offer.contentUnit,
      isoToFr(r.offer.priceDate),
      String(count),
    ]),
  };
}

/** « 1,1 » → « 1,10 € » (au moins 2 décimales), sans flottant. */
export function pdfEuros(v: string): string {
  const [i = "0", f = ""] = v.split(",");
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${f.padEnd(2, "0")} €`;
}

// --- PDF : A4 paysage, bandeau marine et filet rouge du logo ALTAIR, une ligne par entrée, pagination. ---
/** Lignes au plus pour un nom interminable dans l'export PDF. */
const MAX_LINES = 6;
const A4L = { w: 841.89, h: 595.28 };
const MX = 28;
const NAVY = rgb(0x0c / 255, 0x39 / 255, 0x74 / 255),
  RED = rgb(0xc4 / 255, 0x2f / 255, 0x33 / 255);
const INK = rgb(0x13 / 255, 0x21 / 255, 0x3f / 255),
  MUTED = rgb(0x56 / 255, 0x60 / 255, 0x79 / 255);
const RULE = rgb(0.88, 0.87, 0.84),
  SOFT = rgb(0xf4 / 255, 0xf0 / 255, 0xe6 / 255),
  WHITE = rgb(1, 1, 1);

export async function renderExportPdf(t: ExportTable): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(t.title);
  doc.setCreator("ALTAIR");
  doc.setProducer("ALTAIR");
  const reg = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  await pdfPen(doc, t, reg, bold);
  const charset = new Set(reg.getCharacterSet());
  const clean = (s: string) =>
    [...pdfCompose(s).replace(/[   ]/g, " ").replace(/[‘’]/g, "'").replace(/[–—−]/g, "-").replace(/[«»]/g, '"')]
      .map((c) => (charset.has(c.codePointAt(0)!) || canDraw(reg, c) ? c : pdfFallback(c, charset)))
      .join("");
  const fit = (s: string, font: PDFFont, size: number, w: number) => fitText(font, clean(s), size, w);
  // Des milliers de lignes : la fabrication rend la main, les autres personnes sont servies pendant ce temps (C13-205).
  const souffler = souffleur();
  const W = A4L.w - 2 * MX;
  const sum = t.widths.reduce((a, b) => a + b, 0);
  const cols = t.widths.map((w) => (w / sum) * W);
  const xs = cols.map((_, i) => MX + cols.slice(0, i).reduce((a, b) => a + b, 0));
  const right = new Set(
    t.head.flatMap((h, i) => (t.money.includes(h) || ["Contenu", "Offres", "Quantité"].includes(h) ? [i] : [])),
  );
  const money = new Set(t.head.flatMap((h, i) => (t.money.includes(h) ? [i] : [])));
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;
  const cell = (s: string, i: number, yy: number, size: number, font: PDFFont, color = INK) => {
    const v = fit(s, font, size, cols[i]! - 8);
    const x = right.has(i) ? xs[i]! + cols[i]! - 4 - textWidth(font, v, size) : xs[i]! + 4;
    drawText(page, v, { x, y: yy, size, font, color });
  };
  const header = () => {
    page.drawRectangle({ x: MX, y: y - 6, width: W, height: 18, color: NAVY });
    t.head.forEach((h, i) => cell(h.toUpperCase(), i, y, 6.5, bold, WHITE));
    y -= 20;
  };
  const newPage = (first: boolean, columns = true) => {
    page = doc.addPage([A4L.w, A4L.h]);
    pages.push(page);
    const h = first ? 54 : 30;
    page.drawRectangle({ x: 0, y: A4L.h - h, width: A4L.w, height: h, color: NAVY });
    page.drawRectangle({ x: 0, y: A4L.h - h - 3, width: A4L.w, height: 3, color: RED });
    if (first) {
      drawText(page, fit(t.title, bold, 15, W - 80), { x: MX, y: A4L.h - 28, size: 15, font: bold, color: WHITE });
      drawText(page, fit(t.subtitle, reg, 9, W - 80), { x: MX, y: A4L.h - 44, size: 9, font: reg, color: WHITE });
    } else drawText(page, fit(t.title, bold, 10, W - 80), { x: MX, y: A4L.h - 20, size: 10, font: bold, color: WHITE });
    drawText(page, "ALTAIR", {
      x: A4L.w - MX - textWidth(bold, "ALTAIR", 11),
      y: A4L.h - (first ? 28 : 20),
      size: 11,
      font: bold,
      color: WHITE,
    });
    y = A4L.h - h - 3 - 22;
    // La remarque du bas passée à la page suivante : pas d'en-tête de tableau vide au-dessus (C07-283).
    if (columns) header();
  };
  newPage(true);
  if (!t.rows.length)
    drawText(page, clean("Aucune ligne ne correspond à ce choix."), { x: MX + 4, y, size: 9, font: reg, color: MUTED });
  for (const [n, r] of t.rows.entries()) {
    await souffler();
    // Noms entiers : coupés, deux références proches se lisaient pareil. Le nom répété en première colonne (fournisseur) n'est
    // écrit en entier qu'à son premier passage, sinon la feuille doublait de longueur.
    const cells = r.map((v, i) => {
      const s = v && money.has(i) && /^-?\d+(,\d+)?$/.test(v) ? pdfEuros(v) : (v ?? "-");
      if (right.has(i) || (i === 0 && n > 0 && t.rows[n - 1]![0] === v)) return [s];
      const lines = wrap(clean(s), i === 0 ? bold : reg, 7.5, cols[i]! - 8);
      return lines.length > MAX_LINES
        ? [...lines.slice(0, MAX_LINES - 1), lines.slice(MAX_LINES - 1).join(" ")]
        : lines;
    });
    const extra = (Math.max(1, ...cells.map((c) => c.length)) - 1) * 9;
    if (y - extra < 48) newPage(false);
    if (n % 2 === 1) page.drawRectangle({ x: MX, y: y - 5 - extra, width: W, height: 15 + extra, color: SOFT });
    cells.forEach((lines, i) =>
      lines.forEach((s, k) => cell(s, i, y - k * 9, 7.5, i === 0 ? bold : reg, r[i] === MISSING ? MUTED : INK)),
    );
    y -= 15 + extra;
  }
  if (t.note) {
    const lines: string[] = [];
    for (const word of clean(t.note).split(" ")) {
      const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
      if (lines.length && textWidth(reg, longer, 9) <= W - 8) lines[lines.length - 1] = longer;
      else lines.push(word);
    }
    y -= 8;
    for (const l of lines) {
      if (y < 42) newPage(false, false);
      drawText(page, l, { x: MX + 4, y, size: 9, font: reg, color: INK });
      y -= 13;
    }
  }
  // Les totaux ne sont pas des lignes : un inventaire d'un produit annonçait « 3 lignes ».
  const count = t.rows.length - (t.tail ?? 0);
  for (const [i, p] of pages.entries()) {
    await souffler();
    p.drawLine({ start: { x: MX, y: 30 }, end: { x: A4L.w - MX, y: 30 }, thickness: 0.5, color: RULE });
    const n = `${i + 1} / ${pages.length}`;
    drawText(p, n, { x: A4L.w - MX - textWidth(reg, n, 8), y: 18, size: 8, font: reg, color: INK });
    drawText(p, clean(`${count} ligne${count > 1 ? "s" : ""} · ${t.footer ?? "prix HT · exporté via ALTAIR"}`), {
      x: MX,
      y: 18,
      size: 7.5,
      font: reg,
      color: MUTED,
    });
  }
  return enregistrerPdf(doc);
}

/**
 * Étiquettes cuisine en PDF au format exact du rouleau (Brother QL 62 mm ou 102 mm) : une page par étiquette et par
 * exemplaire. Imprimable depuis un iPad ou un iPhone en AirPrint (QL-820NWB, QL-1110NWB) ou depuis un ordinateur
 * (pilote Brother, « taille réelle »). Polices standard de pdf-lib ; un nom en chinois, en arabe ou en cyrillique s'écrit
 * avec une police du serveur (C01-264), les autres signes hors WinAnsi sont remplacés.
 */
import "@/lib/documents/pdf-rapide";
import { canDraw, drawText, pdfPen, textWidth } from "@/lib/documents/pdf-scripts";
import { pdfCompose, pdfFallback } from "@/lib/documents/pdf-text";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import QRCode from "qrcode";
import {
  compositionSegments,
  kitchenLabelKindLabel,
  labelDateShort,
  labelDateTitle,
  labelFormat,
  labelStartTitle,
  allergenLine,
  allergensToCheck,
  type KitchenLabelIngredient,
  type Segment,
} from "./kitchen-labels";

export interface LabelPrint {
  kind: string;
  productLabel: string;
  lotNumber: string;
  supplierLot: string | null;
  /** Date et heure lisibles (« 01/12/2026 14:05 »). */
  producedAt: string;
  dlc: string;
  service: string | null;
  quantity: string | null;
  /** Date d'origine du fabricant (entamé, décongélation) et sa nature (dlc / ddm), imprimées pour lever toute confusion. */
  originalDlc?: string | null;
  originalDateKind?: string | null;
  allergens: readonly string[];
  allergenTraces: readonly string[];
  ingredients: readonly KitchenLabelIngredient[];
  storageNote: string | null;
  establishment: string;
  printedBy: string;
  copies: number;
  /** Lien encodé dans le QR code (recherche du lot dans ALTAIR) ; null = pas de QR code. */
  qrUrl: string | null;
}

const MM = 72 / 25.4;
const BLACK = rgb(0, 0, 0);
const frDay = (iso: string) => iso.split("-").reverse().join("/");

function cleaner(font: PDFFont) {
  const charset = new Set(font.getCharacterSet());
  return (t: string) =>
    [
      ...pdfCompose(t)
        .replace(/[   ]/g, " ")
        .replace(/[‘’]/g, "'")
        .replace(/[«»]/g, '"')
        .replace(/[–—]/g, "-")
        .replace(/≤/g, "<=")
        .replace(/≥/g, ">="),
    ]
      .map((c) => (charset.has(c.codePointAt(0)!) || canDraw(font, c) ? c : pdfFallback(c, charset)))
      .join("");
}

interface Fonts {
  reg: PDFFont;
  bold: PDFFont;
  clean: (t: string) => string;
}

/** Texte riche (segments gras / normal) découpé en lignes à la largeur donnée. */
function wrapRich(f: Fonts, segs: readonly Segment[], width: number, size: number) {
  const words: Word[] = [];
  for (const s of segs) {
    const parts = f.clean(s.text).split(/(\s+)/);
    for (const p of parts) {
      if (!p) continue;
      if (/^\s+$/.test(p)) {
        if (words.length) words[words.length - 1]!.space = true;
        continue;
      }
      // Un mot plus large que l'étiquette (nom sans espace, long numéro de lot) se coupe au lieu de sortir du papier.
      const font = s.bold ? f.bold : f.reg;
      let rest = "";
      for (const c of p) {
        if (rest && textWidth(font, rest + c, size) > width) {
          words.push({ t: rest, bold: s.bold, space: false });
          rest = "";
        }
        rest += c;
      }
      words.push({ t: rest, bold: s.bold, space: false });
    }
  }
  const lines: Word[][] = [[]];
  let w = 0;
  for (const word of words) {
    const font = word.bold ? f.bold : f.reg;
    const ww = textWidth(font, word.t, size);
    const sp = textWidth(f.reg, " ", size);
    const cur = lines[lines.length - 1]!;
    const prevSpace = cur.length && cur[cur.length - 1]!.space ? sp : 0;
    if (cur.length && w + prevSpace + ww > width) {
      lines.push([word]);
      w = ww;
    } else {
      cur.push(word);
      w += prevSpace + ww;
    }
  }
  return lines;
}

type Word = { t: string; bold: boolean; space: boolean };
const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
/** Une ligne en arabe ou en hébreu se trace d'un seul tenant : mot par mot, ses mots sortaient dans l'ordre inverse. */
function rtlJoined(line: readonly Word[]): readonly Word[] {
  if (!line.some((w) => RTL.test(w.t))) return line;
  const out: Word[] = [];
  for (const w of line) {
    const last = out.at(-1);
    if (last?.bold === w.bold) {
      last.t += (last.space ? " " : "") + w.t;
      last.space = w.space;
    } else out.push({ ...w });
  }
  return out;
}

/** Pose un texte riche ; renvoie le nombre de lignes posées (tronque avec « … » si la place manque). */
function drawRich(
  page: PDFPage,
  f: Fonts,
  segs: readonly Segment[],
  x: number,
  yTop: number,
  width: number,
  size: number,
  maxLines: number,
): number {
  const lines = wrapRich(f, segs, width, size);
  const lh = size * 1.18;
  const shown = lines.slice(0, maxLines);
  if (lines.length > maxLines && shown.length) {
    const last = shown[shown.length - 1]!;
    const dots = textWidth(f.reg, "...", size);
    const wide = () =>
      last.reduce(
        (w, x) => w + textWidth(x.bold ? f.bold : f.reg, x.t, size) + (x.space ? textWidth(f.reg, " ", size) : 0),
        dots,
      );
    while (last.length && wide() > width) {
      const end = last[last.length - 1]!;
      if (last.length > 1 || end.t.length < 2) last.pop();
      else end.t = end.t.slice(0, -1);
    }
    last.push({ t: "...", bold: false, space: false });
  }
  shown.forEach((line, i) => {
    let cx = x;
    const y = yTop - size - i * lh;
    for (const word of rtlJoined(line)) {
      const font = word.bold ? f.bold : f.reg;
      drawText(page, word.t, { x: cx, y, size, font, color: BLACK });
      cx += textWidth(font, word.t, size) + (word.space ? textWidth(f.reg, " ", size) : 0);
    }
  });
  return shown.length;
}

/** Plus grande taille (de `max` à 4,5 points) où le texte tient en entier dans la hauteur ; 4,5 si aucune ne suffit. */
function sizeToFit(f: Fonts, segs: readonly Segment[], width: number, height: number, max: number) {
  for (let size = max; size > 4.5; size -= 0.25)
    if (wrapRich(f, segs, width, size).length * size * 1.18 <= height) return size;
  return 4.5;
}

function fitText(f: Fonts, text: string, font: PDFFont, size: number, width: number) {
  let t = f.clean(text);
  if (textWidth(font, t, size) <= width) return t;
  while (t.length > 1 && textWidth(font, `${t}...`, size) > width) t = t.slice(0, -1);
  return `${t}...`;
}

function drawLabel(page: PDFPage, f: Fonts, l: LabelPrint, wMm: number, hMm: number, qr: PDFImage | null) {
  const W = wMm * MM,
    H = hMm * MM,
    pad = 2.5 * MM,
    inner = W - 2 * pad;
  const small = hMm < 40;
  const k = wMm >= 100 ? 1.55 : 1;
  let y = H - pad;
  const text = (t: string, size: number, bold = false, x = pad, width = inner) => {
    drawText(page, fitText(f, t, bold ? f.bold : f.reg, size, width), {
      x,
      y: y - size,
      size,
      font: bold ? f.bold : f.reg,
      color: BLACK,
    });
    y -= size * 1.25;
  };
  /** Mention qui va à la ligne au lieu d'être coupée (lot fournisseur, conservation). */
  const lines = (t: string, size: number, max: number) => {
    const n = drawRich(page, f, [{ text: t, bold: false }], pad, y, inner, size, max);
    y -= n * size * 1.18 + size * 0.07;
  };
  const dlcTitle = labelDateTitle(l.kind, l.originalDateKind);
  const madeLabel = labelStartTitle(l.kind);
  const allergens = allergenLine(l.allergens);
  const origin = l.originalDlc
    ? `${l.originalDateKind === "ddm" ? "DDM" : "DLC"} d'origine ${frDay(l.originalDlc)}`
    : null;
  const doubt = (l.kind === "production" || l.kind === "temoin") && allergensToCheck(l.ingredients);
  const noAllergen =
    l.kind === "ouverture" || l.kind === "decongelation"
      ? "voir l'emballage d'origine"
      : doubt
        ? "à vérifier, aucun déclaré"
        : "aucun déclaré";

  if (small) {
    // 62 × 29 mm : nom, DLC en gros, lot, allergènes.
    // Un nom long s'écrit un peu plus petit avant d'être coupé.
    let nameSize = 8.5;
    while (nameSize > 6.5 && textWidth(f.bold, f.clean(l.productLabel), nameSize) > inner) nameSize -= 0.25;
    text(l.productLabel, nameSize, true);
    text(`${labelDateShort(l.kind, l.originalDateKind)} ${frDay(l.dlc)}`, 12, true);
    text(`${madeLabel} ${l.producedAt}${l.service ? ` (${l.service})` : ""} · ${l.lotNumber}`, 6);
    if (l.kind === "decongelation") text("Décongelé au froid · ne jamais recongeler", 6, true);
    else if (origin) text(origin, 6);
    // C01-102 : la liste va à la ligne dans la place libre. Sur une seule ligne, le 5e allergène disparaissait en « … ».
    if (allergens) {
      const list = [{ text: `Allergènes${doubt ? " (à vérifier)" : ""} : ${allergens}`, bold: true }];
      // Avec une ligne de plus (date d'origine, décongélation), les 14 allergènes ne tenaient pas : ils s'écrivent plus petit.
      const height = y - MM - 6 * 1.25;
      const size = sizeToFit(f, list, inner, height, 6);
      const lines = Math.max(1, Math.floor(height / (size * 1.18)));
      y -= drawRich(page, f, list, pad, y, inner, size, lines) * size * 1.18 + 0.5;
    }
    if (!allergens && l.kind !== "ouverture" && l.kind !== "decongelation") text(`Allergènes : ${noAllergen}`, 6);
    // CA01-05 : les traces suivent sur la petite étiquette aussi ; les allergènes contenus passent d'abord. Sans la place pour
    // tout écrire, l'étiquette renvoie à la fiche au lieu de couper la liste ou de se taire.
    let more = "";
    if (l.allergenTraces.length) {
      const segs = [{ text: `Traces : ${allergenLine(l.allergenTraces)}`, bold: false }];
      const free = Math.floor((y - MM - 6 * 1.25) / (6 * 1.18));
      const fits = wrapRich(f, segs, inner, 6).length <= free;
      if (fits) y -= drawRich(page, f, segs, pad, y, inner, 6, free) * 6 * 1.18 + 0.5;
      else more = "Traces : voir fiche · ";
    }
    text(`${more}Préparé par ${l.printedBy}`, 6);
    return;
  }

  text(`${kitchenLabelKindLabel(l.kind).toUpperCase()} · ${l.establishment}`, 6 * k);
  // Nom du produit (2 lignes au plus).
  y -= drawRich(page, f, [{ text: l.productLabel, bold: true }], pad, y, inner, 11 * k, 2) * 11 * k * 1.18 + 2;
  // Bandeau DLC.
  const boxH = 25 * k;
  page.drawRectangle({ x: pad, y: y - boxH, width: inner, height: boxH, borderColor: BLACK, borderWidth: 1.2 });
  drawText(page, f.clean(dlcTitle), { x: pad + 4, y: y - 7.5 * k, size: 6 * k, font: f.reg, color: BLACK });
  drawText(page, frDay(l.dlc), { x: pad + 4, y: y - boxH + 4 * k, size: 13 * k, font: f.bold, color: BLACK });
  y -= boxH + 4;
  text(`${madeLabel} ${l.producedAt}${l.service ? ` · ${l.service}` : ""}`, 7 * k, true);
  lines(`Lot ${l.lotNumber}${l.supplierLot ? ` · lot fournisseur ${l.supplierLot}` : ""}`, 7 * k, 3);
  if (origin) text(origin, 7 * k);
  if (l.quantity) text(`Quantité : ${l.quantity}`, 7 * k);
  if (l.storageNote) lines(l.storageNote, 6.5 * k, 3);
  y -= 2;
  const qrSize = qr ? (wMm >= 100 ? 22 : 14) * MM : 0;
  const footer = 7 * k + (qr ? qrSize : 0);
  const room = (sz: number) => Math.max(0, Math.floor((y - pad - footer) / (sz * 1.18)));
  // C01-102 : la place des allergènes et des traces est réservée avant la composition, qui se coupe à leur place. Au-delà de
  // trois lignes, les derniers allergènes disparaissaient en « … ».
  let asz = 6.5 * k;
  const allergenSegs: Segment[] = [
    { text: allergens && doubt ? "Allergènes (liste à vérifier) : " : "Allergènes : ", bold: false },
    { text: allergens || noAllergen, bold: !!allergens },
  ];
  const traceSegs: Segment[] = l.allergenTraces.length
    ? [
        { text: "Traces possibles : ", bold: false },
        { text: allergenLine(l.allergenTraces), bold: true },
      ]
    : [];
  asz = Math.min(asz, sizeToFit(f, allergenSegs, inner, y - pad - footer, asz));
  const reserved =
    wrapRich(f, allergenSegs, inner, asz).length + (traceSegs.length ? wrapRich(f, traceSegs, inner, asz).length : 0);
  if (l.ingredients.length) {
    const sz = 6 * k;
    const lines = Math.floor(room(sz) - (reserved * asz) / sz - 0.5);
    if (lines > 0)
      y -=
        drawRich(
          page,
          f,
          [{ text: "Ingrédients : ", bold: true }, ...compositionSegments(l.ingredients)],
          pad,
          y,
          inner,
          sz,
          lines,
        ) *
          sz *
          1.18 +
        2;
  }
  y -= drawRich(page, f, allergenSegs, pad, y, inner, asz, Math.max(1, room(asz))) * asz * 1.18;
  if (traceSegs.length && room(asz) > 0) y -= drawRich(page, f, traceSegs, pad, y, inner, asz, room(asz)) * asz * 1.18;
  // Pied : auteur et QR code du lot.
  drawText(page, fitText(f, `Préparé par ${l.printedBy}`, f.reg, 5.5 * k, inner - qrSize - 4), {
    x: pad,
    y: pad,
    size: 5.5 * k,
    font: f.reg,
    color: BLACK,
  });
  if (qr) page.drawImage(qr, { x: W - pad - qrSize, y: pad, width: qrSize, height: qrSize });
}

export async function renderKitchenLabelsPdf(labels: readonly LabelPrint[], format: string): Promise<Uint8Array> {
  const fmt = labelFormat(format);
  const doc = await PDFDocument.create();
  doc.setTitle(
    labels.length === 1
      ? `Étiquette ${labels[0]!.productLabel} ${labels[0]!.lotNumber}`
      : `Étiquettes cuisine (${labels.length})`,
  );
  doc.setAuthor("ALTAIR");
  const reg = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  await pdfPen(doc, labels, reg, bold);
  const f: Fonts = { reg, bold, clean: cleaner(reg) };
  const small = fmt.heightMm < 40;
  for (const l of labels) {
    const qr =
      !small && l.qrUrl
        ? await doc.embedPng(
            await QRCode.toBuffer(l.qrUrl, { type: "png", margin: 0, width: 240, errorCorrectionLevel: "M" }),
          )
        : null;
    for (let c = 0; c < Math.max(1, Math.min(50, l.copies)); c++) {
      const page = doc.addPage([fmt.widthMm * MM, fmt.heightMm * MM]);
      drawLabel(page, f, l, fmt.widthMm, fmt.heightMm, qr);
    }
  }
  return doc.save();
}

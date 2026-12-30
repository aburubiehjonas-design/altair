/**
 * Planning de la semaine en PDF (A4 paysage) : une grille salariés × jours, équipes séparées par un bandeau de couleur,
 * chaque shift coloré comme à l'écran. Sert à l'impression (affichage en cuisine ou en salle) et à l'archive de publication.
 * Polices standard de pdf-lib : caractères hors WinAnsi remplacés.
 */
import { fitText, canDraw, drawText, pdfPen, textWidth } from "@/lib/documents/pdf-scripts";
import "@/lib/documents/pdf-rapide";
import { pdfCompose, pdfFallback } from "@/lib/documents/pdf-text";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export interface PlanningPdfShift {
  text: string;
  color: string;
}
export interface PlanningPdfRow {
  name: string;
  hours: string;
  cells: PlanningPdfShift[][];
}
export interface PlanningPdfTeam {
  name: string;
  color: string;
  rows: PlanningPdfRow[];
}
export interface PlanningPdfInput {
  establishment: string;
  title: string;
  dayLabels: string[];
  teams: PlanningPdfTeam[];
  /** Note du jour (livraison, événement…), une par jour, vide sinon. */
  dayNotes?: string[];
  status: string;
  generatedAt: string;
  footer?: string;
}

const hexRgb = (hex: string): RGB => {
  const h = hex.replace("#", "");
  return rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
};
const tint = (hex: string, a: number): RGB => {
  const c = hexRgb(hex);
  return rgb(1 - (1 - c.red) * a, 1 - (1 - c.green) * a, 1 - (1 - c.blue) * a);
};

function cleaner(font: PDFFont) {
  const charset = new Set(font.getCharacterSet());
  return (t: string) =>
    [...pdfCompose(t).replace(/[   ]/g, " ").replace(/[‘’]/g, "'").replace(/[«»]/g, '"').replace(/[–—]/g, "-")]
      .map((c) => (charset.has(c.codePointAt(0)!) || canDraw(font, c) ? c : pdfFallback(c, charset)))
      .join("");
}

const fit = (text: string, font: PDFFont, size: number, width: number) => fitText(font, text, size, width);

/** Découpe un texte en lignes qui tiennent dans la largeur. */
function wrap(text: string, font: PDFFont, size: number, width: number) {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(" ")) {
    const next = cur ? `${cur} ${w}` : w;
    if (textWidth(font, next, size) <= width) cur = next;
    else {
      if (cur) out.push(cur);
      cur = fit(w, font, size, width);
    }
  }
  if (cur) out.push(cur);
  return out;
}

const lignes = (r: PlanningPdfRow) => Math.max(1, ...r.cells.map((c) => c.length));
const hauteurLigne = (n: number, k: number) => Math.max(22 * k, n * 13 * k + 6);

/**
 * Le planning se lit accroché au mur (tour 254) : le texte grossit tant que toute l'équipe tient sur une page et qu'aucun
 * horaire ni aucun nom n'est coupé. Avant, une petite équipe occupait un tiers de la feuille, écrite en 7 points.
 */
function echelle(
  p: PlanningPdfInput,
  place: number,
  horaire: (t: string) => number,
  nom: (t: string) => number,
  caseW: number,
  nomW: number,
): number {
  const large = (ws: number[], max: number) => Math.max(0, ...ws.filter((w) => w <= max));
  const texte = large(
      p.teams.flatMap((t) => t.rows.flatMap((r) => r.cells.flat().map((s) => horaire(s.text)))),
      caseW,
    ),
    noms = large(
      p.teams.flatMap((t) => t.rows.map((r) => nom(r.name))),
      nomW,
    );
  for (let dix = 17; dix > 10; dix--) {
    const k = dix / 10;
    const haut = p.teams.reduce(
      (n, t) => n + 4 + 14 * k + t.rows.reduce((m, r) => m + hauteurLigne(lignes(r), k), 0),
      0,
    );
    if (haut <= place && texte * k <= caseW && noms * k <= nomW) return k;
  }
  return 1;
}

export async function renderPlanningPdf(p: PlanningPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${p.title} · ${p.establishment}`);
  doc.setAuthor("ALTAIR");
  const reg = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  await pdfPen(doc, p, reg, bold);
  const clean = cleaner(reg);
  const W = 841.89,
    H = 595.28,
    M = 28;
  const nameW = 130,
    dayW = (W - 2 * M - nameW) / 7;
  const ink = rgb(0.1, 0.1, 0.12),
    muted = rgb(0.42, 0.42, 0.46),
    line = rgb(0.82, 0.82, 0.85);
  let page: PDFPage,
    y = 0,
    pageNo = 0;

  const header = () => {
    page = doc.addPage([W, H]);
    pageNo++;
    y = H - M;
    drawText(page, clean(p.establishment), { x: M, y: y - 14, size: 14, font: bold, color: ink });
    drawText(page, clean(p.title), { x: M, y: y - 30, size: 10, font: reg, color: muted });
    const st = clean(p.status);
    drawText(page, st, { x: W - M - textWidth(bold, st, 9), y: y - 14, size: 9, font: bold, color: ink });
    y -= 44;
    page.drawRectangle({ x: M, y: y - 16, width: W - 2 * M, height: 16, color: rgb(0.94, 0.94, 0.95) });
    drawText(page, clean("Salarié"), { x: M + 4, y: y - 11.5, size: 8, font: bold, color: ink });
    p.dayLabels.forEach((d, i) =>
      drawText(page, clean(d), { x: M + nameW + i * dayW + 4, y: y - 11.5, size: 9.5, font: bold, color: ink }),
    );
    y -= 16;
  };
  const footer = () => {
    const f = clean(`${p.footer ?? "Planning prévisionnel édité par ALTAIR"} · ${p.generatedAt} · page ${pageNo}`);
    drawText(page, f, { x: M, y: M / 2, size: 7, font: reg, color: muted });
  };
  header();
  // Ligne « Notes » sous l'en-tête des jours, seulement s'il y a au moins une note.
  if (p.dayNotes?.some((n) => n)) {
    const lines = p.dayNotes.map((n) => wrap(clean(n), reg, 7, dayW - 8).slice(0, 4));
    const h = Math.max(14, Math.max(...lines.map((l) => l.length)) * 9 + 5);
    page!.drawRectangle({ x: M, y: y - h, width: W - 2 * M, height: h, color: rgb(0.99, 0.97, 0.88) });
    drawText(page!, "Notes", { x: M + 4, y: y - 10, size: 8, font: bold, color: ink });
    lines.forEach((l, i) =>
      l.forEach((t, j) =>
        drawText(page!, t, { x: M + nameW + i * dayW + 4, y: y - 10 - j * 9, size: 7, font: reg, color: ink }),
      ),
    );
    y -= h;
  }
  const k = echelle(
    p,
    y - M - 10,
    (t) => textWidth(reg, clean(t), 7),
    (t) => textWidth(bold, clean(t), 8.5),
    dayW - 8,
    nameW - 8,
  );
  const SH = 11 * k; // hauteur d'une ligne de shift
  /** Bandeau d'équipe : la séparation salle / cuisine reste visible sur papier, en haut de chaque page aussi. */
  const bandeau = (team: PlanningPdfTeam, suite = false) => {
    y -= 4;
    page!.drawRectangle({ x: M, y: y - 14 * k, width: W - 2 * M, height: 14 * k, color: tint(team.color, 0.25) });
    page!.drawRectangle({ x: M, y: y - 14 * k, width: 4, height: 14 * k, color: hexRgb(team.color) });
    drawText(page!, clean(`${team.name} · ${suite ? "suite" : team.rows.length}`), {
      x: M + 8,
      y: y - 10.5 * k,
      size: 9 * k,
      font: bold,
      color: ink,
    });
    y -= 14 * k;
  };
  for (const team of p.teams) {
    if (y - (18 + 22) * k < M) {
      footer();
      header();
    }
    bandeau(team);
    for (const r of team.rows) {
      const lines = lignes(r);
      const h = hauteurLigne(lines, k);
      if (y - h < M + 10) {
        footer();
        header();
        bandeau(team, true);
      }
      page!.drawLine({ start: { x: M, y: y - h }, end: { x: W - M, y: y - h }, thickness: 0.5, color: line });
      drawText(page!, fit(clean(r.name), bold, 8.5 * k, nameW - 8), {
        x: M + 4,
        y: y - 11 * k,
        size: 8.5 * k,
        font: bold,
        color: ink,
      });
      drawText(page!, clean(r.hours), { x: M + 4, y: y - 20 * k, size: 7 * k, font: reg, color: muted });
      r.cells.forEach((cell, i) => {
        const x = M + nameW + i * dayW;
        page!.drawLine({ start: { x, y }, end: { x, y: y - h }, thickness: 0.5, color: line });
        cell.forEach((s, j) => {
          const top = y - 3 - j * (SH + 2 * k);
          page!.drawRectangle({
            x: x + 2,
            y: top - SH,
            width: dayW - 4,
            height: SH,
            color: tint(s.color, 0.22),
            borderColor: hexRgb(s.color),
            borderWidth: 0.6,
          });
          drawText(page!, fit(clean(s.text), reg, 7 * k, dayW - 8), {
            x: x + 4,
            y: top - 8 * k,
            size: 7 * k,
            font: reg,
            color: ink,
          });
        });
      });
      y -= h;
    }
  }
  footer();
  return enregistrerPdf(doc);
}

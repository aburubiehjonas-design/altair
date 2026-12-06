/**
 * Planning du mois en PDF (A4 portrait), pour la ou le comptable : une page de récapitulatif (un salarié par ligne :
 * jours travaillés, heures, repos, absences), puis une page par salarié avec chaque jour du mois (horaires, pause,
 * heures, repos ou absence). Polices standard de pdf-lib : caractères hors WinAnsi remplacés.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

export interface MonthPdfDay {
  /** « lun. 01 » */
  label: string;
  weekend: boolean;
  /** Jour férié (libellé) ou null. */
  holiday: string | null;
  /** « 09:00-15:00 / 18:30-23:00 » ou vide. */
  times: string;
  /** « 45 min » ou vide. */
  pause: string;
  /** « 7h30 » ou vide. */
  hours: string;
  /** Heures réelles (shift validé) plutôt que planifiées. */
  real: boolean;
  /** Absence(s) posée(s) ou « Repos » ; « Hors contrat » ; vide si travaillé sans absence. */
  status: string;
  kind: "work" | "rest" | "absence" | "off";
}
export interface MonthPdfEmployee {
  name: string; team: string; contract: string;
  days: MonthPdfDay[];
  workedDays: number; restDays: number; hours: string;
  /** « CP 2 j · Maladie 1 j » */
  absences: string;
}
export interface MonthPdfInput {
  establishment: string; monthLabel: string; status: string; generatedAt: string;
  employees: MonthPdfEmployee[]; totalHours: string;
}

const NAVY = rgb(0.047, 0.224, 0.455), INK = rgb(0.11, 0.11, 0.13), MUTED = rgb(0.45, 0.45, 0.48);
const LINE = rgb(0.88, 0.87, 0.84), WEEKEND = rgb(0.968, 0.96, 0.94), ABS = rgb(0.93, 0.94, 0.97), RED = rgb(0.77, 0.18, 0.2);

function cleaner(font: PDFFont) {
  const charset = new Set(font.getCharacterSet());
  return (t: string) => [...t.replace(/[   ]/g, " ").replace(/[‘’]/g, "'").replace(/[«»]/g, '"').replace(/[–—−]/g, "-")]
    .map((c) => (charset.has(c.codePointAt(0)!) ? c : "?")).join("");
}

function fit(text: string, font: PDFFont, size: number, width: number) {
  if (font.widthOfTextAtSize(text, size) <= width) return text;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
  return `${t}...`;
}

export async function renderMonthPlanningPdf(p: MonthPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Planning ${p.monthLabel} · ${p.establishment}`);
  doc.setAuthor("ALTAIR");
  const reg = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ital = await doc.embedFont(StandardFonts.HelveticaOblique);
  const clean = cleaner(reg);
  const W = 595.28, H = 841.89, M = 40;
  const text = (pg: PDFPage, t: string, x: number, y: number, o: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; width?: number; right?: boolean } = {}) => {
    const size = o.size ?? 9, font = o.font ?? reg;
    let s = clean(t);
    if (o.width) s = fit(s, font, size, o.width);
    const dx = o.right && o.width ? o.width - font.widthOfTextAtSize(s, size) : 0;
    pg.drawText(s, { x: x + dx, y, size, font, color: o.color ?? INK });
  };
  const pages: PDFPage[] = [];
  const header = (sub: string) => {
    const pg = doc.addPage([W, H]);
    pages.push(pg);
    pg.drawRectangle({ x: M, y: H - M - 4, width: 22, height: 4, color: NAVY });
    pg.drawRectangle({ x: M + 22, y: H - M - 4, width: 8, height: 4, color: RED });
    text(pg, `Planning ${p.monthLabel}`, M, H - M - 26, { size: 17, font: bold });
    text(pg, p.establishment, M, H - M - 42, { size: 10, color: MUTED, width: 300 });
    text(pg, sub, W - M - 240, H - M - 26, { size: 11, font: bold, width: 240, right: true });
    text(pg, p.status, W - M - 240, H - M - 42, { size: 8, color: MUTED, width: 240, right: true });
    return pg;
  };

  /* Page 1 : récapitulatif. */
  const cols = [
    { label: "Salarié", w: 150 }, { label: "Équipe", w: 80 }, { label: "Contrat", w: 55, right: true },
    { label: "Jours trav.", w: 50, right: true }, { label: "Heures", w: 50, right: true }, { label: "Repos", w: 35, right: true }, { label: "Absences", w: 0 },
  ];
  cols[cols.length - 1]!.w = W - 2 * M - cols.reduce((n, c) => n + c.w, 0);
  let pg = header("Récapitulatif");
  let y = H - M - 80;
  const head = () => {
    let x = M;
    for (const c of cols) { text(pg, c.label, x + 4, y, { size: 8, font: bold, color: MUTED, width: c.w - 8, right: c.right }); x += c.w; }
    y -= 8;
    pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: NAVY });
    y -= 15;
  };
  head();
  for (const e of p.employees) {
    if (y < M + 50) { pg = header("Récapitulatif (suite)"); y = H - M - 80; head(); }
    const vals = [e.name, e.team, e.contract, String(e.workedDays), e.hours, String(e.restDays), e.absences || "-"];
    let x = M;
    vals.forEach((v, i) => { const c = cols[i]!; text(pg, v, x + 4, y, { size: 9, font: i === 0 || i === 4 ? bold : reg, width: c.w - 8, right: c.right, color: i === 6 && !e.absences ? MUTED : INK }); x += c.w; });
    y -= 7;
    pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: LINE });
    y -= 13;
  }
  y -= 4;
  text(pg, "Total des heures", M + 4, y, { size: 9, font: bold });
  text(pg, p.totalHours, M + cols.slice(0, 4).reduce((n, c) => n + c.w, 0) + 4, y, { size: 9, font: bold, width: cols[4]!.w - 8, right: true });
  y -= 26;
  for (const l of [
    "Heures : heures planifiées, pauses déduites. Les heures marquées * sont les heures réelles d'un shift validé.",
    "Repos : jour sans shift ni absence pendant le contrat. Absences en jours (une demi-journée compte 0,5 j).",
    "Document de gestion établi à partir du planning, à transmettre pour la préparation de la paie : il ne remplace pas la paie.",
  ]) { text(pg, l, M, y, { size: 7.5, color: MUTED, width: W - 2 * M }); y -= 11; }

  /* Une page par salarié. */
  const dc = [{ label: "Jour", w: 62 }, { label: "Horaires", w: 170 }, { label: "Pause", w: 50, right: true }, { label: "Heures", w: 50, right: true }, { label: "Repos / absence", w: 0 }];
  dc[dc.length - 1]!.w = W - 2 * M - dc.reduce((n, c) => n + c.w, 0);
  for (const e of p.employees) {
    pg = header(e.name);
    y = H - M - 62;
    text(pg, [e.team, e.contract && `contrat ${e.contract}`].filter(Boolean).join(" · "), M, y, { size: 9, color: MUTED, width: W - 2 * M });
    y -= 22;
    let x = M;
    for (const c of dc) { text(pg, c.label, x + 4, y, { size: 8, font: bold, color: MUTED, width: c.w - 8, right: c.right }); x += c.w; }
    y -= 6;
    pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: NAVY });
    const rowH = Math.min(19, (y - M - 60) / Math.max(e.days.length, 28));
    for (const d of e.days) {
      const top = y;
      if (d.weekend || d.holiday) pg.drawRectangle({ x: M, y: top - rowH, width: W - 2 * M, height: rowH, color: WEEKEND });
      if (d.kind === "absence") pg.drawRectangle({ x: M + dc[0]!.w + dc[1]!.w + dc[2]!.w + dc[3]!.w, y: top - rowH + 2, width: dc[4]!.w, height: rowH - 4, color: ABS });
      const ty = top - rowH / 2 - 3;
      x = M;
      text(pg, d.label, x + 4, ty, { size: 8.5, font: d.weekend ? bold : reg, color: d.holiday ? RED : INK, width: dc[0]!.w - 8 }); x += dc[0]!.w;
      text(pg, d.times, x + 4, ty, { size: 8.5, width: dc[1]!.w - 8 }); x += dc[1]!.w;
      text(pg, d.pause, x + 4, ty, { size: 8.5, color: MUTED, width: dc[2]!.w - 8, right: true }); x += dc[2]!.w;
      text(pg, d.hours ? `${d.hours}${d.real ? "*" : ""}` : "", x + 4, ty, { size: 8.5, font: bold, width: dc[3]!.w - 8, right: true }); x += dc[3]!.w;
      const st = [d.status, d.holiday ? `(${d.holiday})` : ""].filter(Boolean).join(" ");
      text(pg, st, x + 6, ty, { size: 8.5, font: d.kind === "rest" || d.kind === "off" ? ital : reg, color: d.kind === "absence" ? NAVY : MUTED, width: dc[4]!.w - 10 });
      y = top - rowH;
      pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.3, color: LINE });
    }
    y -= 20;
    pg.drawRectangle({ x: M, y: y - 8, width: W - 2 * M, height: 26, color: rgb(0.957, 0.941, 0.902) });
    text(pg, `Total ${e.hours}`, M + 10, y, { size: 11, font: bold, color: NAVY });
    if (e.days.some((d) => d.real)) text(pg, "* heures réelles d'un shift validé ; les autres sont les heures planifiées.", M, y - 26, { size: 7.5, color: MUTED, width: W - 2 * M });
    text(pg, [`${e.workedDays} jour(s) travaillé(s)`, `${e.restDays} repos`, e.absences].filter(Boolean).join("  ·  "), M + 110, y + 1, { size: 9, width: W - 2 * M - 120 });
  }

  pages.forEach((pg, i) => {
    text(pg, `ALTAIR · ${p.generatedAt}`, M, M - 18, { size: 7, color: MUTED });
    text(pg, `${i + 1} / ${pages.length}`, W - M - 60, M - 18, { size: 7, color: MUTED, width: 60, right: true });
  });
  return doc.save();
}

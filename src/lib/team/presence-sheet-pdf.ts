/**
 * Feuille de présence en PDF (v0.333, A4 portrait) : une partie par salarié (nouvelle page en vue mois), une ligne par
 * jour où il y a quelque chose (prévu, absence, pointage) : prévu, arrivée, départ, pause, heures réalisées, preuve,
 * avec la signature tracée sur la borne à l'arrivée quand elle est encore gardée (31 jours). En bas : totaux et
 * signature du planning par le salarié (image, date et heure). Pensée pour un contrôle URSSAF.
 */
import { drawText, pdfPen, textWidth } from "@/lib/documents/pdf-scripts";
import "@/lib/documents/pdf-rapide";
import { souffleur } from "@/lib/web/souffleur";
import { pluriel } from "@/lib/format/pluriel";
import { createHash } from "node:crypto";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import { cleaner, fit } from "./planning-month-dessin";
import { absenceLabel, fmtHours } from "./planning";
import { embedPngSafe } from "@/lib/images/safe-image";
import { logged } from "@/lib/fallback";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

type Proof =
  | "emarge"
  | "pointe"
  | "valide"
  | "absent"
  | "a_trancher"
  | "a_valider"
  | "manquant"
  | "a_venir"
  | "absence"
  | "repos"
  | "aucun";
export interface PresencePdfDay {
  date: string;
  planned: { start: string; end: string; breakMinutes: number }[];
  absences: { kind: string; part: string }[];
  arrival: { id: string; time: string; photo: boolean; signature: boolean } | null;
  departure: { id: string; time: string; photo: boolean; signature: boolean } | null;
  plannedMin: number;
  workedMin: number | null;
  breakMin: number | null;
  validated: boolean;
  incomplete: boolean;
  proof: Proof;
}
export interface PresencePdfRow {
  employee: { name: string; team: string };
  days: PresencePdfDay[];
  plannedMin: number;
  workedMin: number;
  daysPresent: number;
  daysEmarged: number;
  daysMissing: number;
  daysIncomplete: number;
  signature: { status: string; label: string; signedAt: Date | null; png: Uint8Array | null; detail: string };
}
export interface PresencePdfInput {
  establishment: string;
  periodLabel: string;
  generatedAt: string;
  newPagePerEmployee: boolean;
  rows: PresencePdfRow[];
  /** Signatures de borne (PNG) par identifiant de pointage, quand elles sont encore gardées. */
  kioskSignatures: Map<string, Uint8Array>;
}

const hex = (h: string): RGB =>
  rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const NAVY = hex("#0C3974"),
  INK = hex("#1C1C21"),
  MUTED = hex("#73737A"),
  LINE = hex("#E2DED6"),
  BAND = hex("#F4F0E6");
const TONE: Record<Proof, string> = {
  emarge: "#1F6B3A",
  pointe: "#0C3974",
  valide: "#0C3974",
  absent: "#A3242A",
  a_trancher: "#8A5A12",
  a_valider: "#8A5A12",
  manquant: "#A3242A",
  a_venir: "#73737A",
  absence: "#7A2E6E",
  repos: "#73737A",
  aucun: "#73737A",
};
const PROOF_TEXT: Record<Proof, string> = {
  emarge: "Émargé : photo + signature",
  pointe: "Pointé",
  valide: "Validé par le responsable",
  absent: "Pas venu",
  a_trancher: "Pointé, noté « pas venu »",
  a_valider: "Pointage à valider",
  manquant: "Aucun pointage",
  a_venir: "À venir",
  absence: "Absence",
  repos: "Repos",
  aucun: "",
};
const WEEKDAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const dayLabel = (iso: string) =>
  `${WEEKDAYS[new Date(`${iso}T12:00:00Z`).getUTCDay()]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const parisStamp = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
    .format(d)
    .replace(" ", " à ");

/**
 * Case « Prévu au planning » : les shifts, puis l'absence d'une demi-journée. Deux lignes au plus, en écrivant plus petit
 * s'il le faut : un troisième shift était coupé et l'absence d'un jour travaillé ne s'affichait pas (C12-223).
 */
function plannedLines(d: PresencePdfDay, measure: (s: string, size: number) => number, width: number) {
  const absences = d.absences.map((a) => `${absenceLabel(a.kind)}${a.part !== "journee" ? " (1/2 j)" : ""}`).join(", ");
  const shifts = d.planned.map((s) => `${s.start}-${s.end}`);
  const lay = (size: number) => {
    const out: string[] = [];
    for (const s of shifts) {
      const next = out.length ? `${out.at(-1)} / ${s}` : s;
      if (out.length && measure(next, size) <= width) out[out.length - 1] = next;
      else out.push(s);
    }
    return [
      ...out.map((text) => ({ text, absence: false })),
      ...(absences || !out.length ? [{ text: absences || "-", absence: true }] : []),
    ];
  };
  let size = lay(8).length > 1 ? 7 : 8;
  while (size > 5 && lay(size).length > 2) size -= 0.5;
  return { size, lines: lay(size) };
}

export async function renderPresenceSheetPdf(p: PresencePdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Feuille de présence ${p.periodLabel} · ${p.establishment}`);
  doc.setAuthor("ALTAIR");
  const reg = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  await pdfPen(doc, p, reg, bold);
  const clean = cleaner(reg);
  const W = 595.28,
    H = 841.89,
    M = 32,
    BOTTOM = 46;
  const put = (
    pg: PDFPage,
    t: string,
    x: number,
    y: number,
    o: { size?: number; font?: PDFFont; color?: RGB; width?: number; align?: "left" | "center" | "right" } = {},
  ) => {
    const size = o.size ?? 8,
      font = o.font ?? reg;
    let s = clean(t);
    if (o.width) s = fit(s, font, size, o.width);
    const w = textWidth(font, s, size);
    const dx = o.width && o.align === "center" ? (o.width - w) / 2 : o.width && o.align === "right" ? o.width - w : 0;
    drawText(pg, s, { x: x + dx, y, size, font, color: o.color ?? INK });
  };
  // PERF-13 (audit performance du 19/12/2026) : une même image (signature du planning répétée sur chaque ligne de la
  // semaine, signature identique) n'est décodée et compressée qu'une fois ; c'était l'essentiel des 4,6 s du PDF du mois.
  const byContent = new Map<string, Promise<PDFImage | null>>();
  const embed = (png: Uint8Array) => {
    const key = createHash("sha1").update(png).digest("hex");
    let img = byContent.get(key);
    if (!img) {
      img = embedPngSafe(doc, png).catch(logged("signature absente de la feuille d'émargement", null)); // image illisible : texte seul
      byContent.set(key, img);
    }
    return img;
  };
  const images = new Map<string, PDFImage>();
  for (const [id, png] of p.kioskSignatures) {
    const img = await embed(png);
    if (img) images.set(id, img);
  }
  const planImages = new Map<PresencePdfRow, PDFImage>();
  for (const r of p.rows)
    if (r.signature.png) {
      const img = await embed(r.signature.png);
      if (img) planImages.set(r, img);
    }

  // Colonnes : Date | Prévu | Arrivée | Départ | Pause | Heures | Preuve (+ signature de borne)
  const cols = [
    { k: "date", w: 62, t: "Jour" },
    { k: "plan", w: 104, t: "Prévu au planning" },
    { k: "in", w: 46, t: "Arrivée" },
    { k: "out", w: 46, t: "Départ" },
    { k: "pause", w: 38, t: "Pause" },
    { k: "h", w: 42, t: "Heures" },
    { k: "proof", w: W - 2 * M - 338, t: "Preuve de présence" },
  ];
  const xs: number[] = [];
  {
    let x = M;
    for (const c of cols) {
      xs.push(x);
      x += c.w;
    }
  }
  const headH = 16,
    // Bloc « Signature du planning par le salarié », avec sa marge.
    signH = 66;
  let rowH = 22;

  let page!: PDFPage,
    y = 0,
    pageNo = 0;
  const pages: PDFPage[] = [];
  const header = (pg: PDFPage) => {
    put(pg, "Feuille de présence", M, H - M - 4, { size: 15, font: bold, color: NAVY });
    const edited = `Édité le ${p.generatedAt} par ALTAIR`,
      period = ` · ${p.periodLabel}`;
    // Un nom d'établissement très long est raccourci : il recouvrait la date d'édition, la période reste entière (C12-223).
    const room = W - 2 * M - textWidth(reg, clean(edited), 7.5) - textWidth(reg, clean(period), 10) - 10;
    put(pg, `${fit(clean(p.establishment), reg, 10, room)}${period}`, M, H - M - 20, { size: 10 });
    put(pg, edited, M, H - M - 20, {
      size: 7.5,
      color: MUTED,
      width: W - 2 * M,
      align: "right",
    });
    pg.drawLine({ start: { x: M, y: H - M - 28 }, end: { x: W - M, y: H - M - 28 }, thickness: 1, color: NAVY });
  };
  const newPage = () => {
    page = doc.addPage([W, H]);
    pages.push(page);
    pageNo++;
    header(page);
    y = H - M - 44;
  };
  const tableHead = () => {
    page.drawRectangle({ x: M, y: y - headH, width: W - 2 * M, height: headH, color: BAND });
    cols.forEach((c, i) => put(page, c.t, xs[i]! + 4, y - 11, { size: 7, font: bold, color: MUTED, width: c.w - 8 }));
    y -= headH;
  };
  /** `suite` : le salarié dont la feuille continue ; sans son nom, une page de suite signée ne prouverait rien. */
  const ensure = (h: number, withHead: boolean, suite?: string) => {
    if (y - h < BOTTOM) {
      newPage();
      if (suite) {
        put(page, `${suite} (suite)`, M, y - 8, { size: 10, font: bold, width: W - 2 * M });
        y -= 18;
      }
      if (withHead) tableHead();
    }
  };

  newPage();
  if (!p.rows.length)
    put(page, "Aucun shift prévu, aucune absence ni aucun pointage sur cette période.", M, y - 10, {
      size: 10,
      color: MUTED,
    });
  const souffler = souffleur();
  for (const [idx, r] of p.rows.entries()) {
    await souffler();
    if (idx > 0 && p.newPagePerEmployee) newPage();
    const shown = r.days.filter((d) => d.proof !== "aucun");
    // Une feuille par salarié : un mois de 31 jours tient avec sa signature sur la même page (elle partait seule sur la suivante).
    const room = (H - M - 44 - 32 - headH - signH - BOTTOM) / Math.max(shown.length, 1);
    rowH = p.newPagePerEmployee && room >= 18 ? Math.min(22, room) : 22;
    ensure(40 + headH + rowH * 2, false);
    const summary = `Prévu ${fmtHours(r.plannedMin)} · Réalisé ${fmtHours(r.workedMin)} · ${pluriel(r.daysPresent, "jour")} de présence · ${pluriel(r.daysEmarged, "émargé")}${r.daysMissing ? ` · ${r.daysMissing} sans pointage` : ""}${r.daysIncomplete ? ` · ${pluriel(r.daysIncomplete, "pointage incomplet")}` : ""}`;
    // Nom long : le résumé descend d'une ligne au lieu de s'écrire par-dessus.
    const sideBySide =
      textWidth(bold, clean(r.employee.name), 11.5) + textWidth(reg, clean(summary), 8) + 10 <= W - 2 * M;
    put(page, r.employee.name, M, y - 12, { size: 11.5, font: bold, width: W - 2 * M });
    put(page, r.employee.team, M, y - 24, { size: 8, color: MUTED });
    put(page, summary, M, y - (sideBySide ? 12 : 24), { size: 8, color: MUTED, width: W - 2 * M, align: "right" });
    y -= 32;
    tableHead();
    if (!shown.length) {
      put(page, "Rien ce jour-là.", M + 4, y - 14, { size: 8, color: MUTED });
      y -= rowH;
    }
    for (const d of shown) {
      ensure(rowH, true, r.employee.name);
      page.drawLine({ start: { x: M, y: y - rowH }, end: { x: W - M, y: y - rowH }, thickness: 0.5, color: LINE });
      const ty = y - rowH / 2 - 3;
      put(page, dayLabel(d.date), xs[0]! + 4, ty, { size: 8, font: bold, width: cols[0]!.w - 6 });
      const plan = plannedLines(d, (s, size) => textWidth(reg, clean(s), size), cols[1]!.w - 6);
      plan.lines.forEach((s, i) =>
        put(page, s.text, xs[1]! + 4, plan.lines.length > 1 ? ty + 4 - i * 8.5 : ty, {
          size: plan.size,
          width: cols[1]!.w - 6,
          color: s.absence ? hex("#7A2E6E") : INK,
        }),
      );
      put(page, d.arrival?.time ?? "-", xs[2]! + 4, ty, { size: 8, width: cols[2]!.w - 6 });
      put(page, d.departure?.time ?? "-", xs[3]! + 4, ty, { size: 8, width: cols[3]!.w - 6 });
      put(page, d.breakMin != null ? `${d.breakMin} min` : "-", xs[4]! + 4, ty, { size: 8, width: cols[4]!.w - 6 });
      put(page, d.workedMin != null ? fmtHours(d.workedMin) : "-", xs[5]! + 4, ty, {
        size: 8,
        font: bold,
        width: cols[5]!.w - 6,
      });
      const sig = d.arrival?.signature ? images.get(d.arrival.id) : undefined;
      const proofW = cols[6]!.w - 8 - (sig ? 58 : 0);
      put(
        page,
        d.incomplete
          ? "Pointage incomplet"
          : `${PROOF_TEXT[d.proof]}${d.validated && d.proof !== "valide" && d.proof !== "a_trancher" ? " · validé" : ""}`,
        xs[6]! + 4,
        ty,
        {
          size: 7.5,
          font: bold,
          color: hex(TONE[d.incomplete ? "a_valider" : d.proof]),
          width: proofW,
        },
      );
      if (sig) {
        const s = sig.scaleToFit(54, rowH - 4);
        page.drawImage(sig, { x: W - M - 4 - s.width, y: y - rowH + 2, width: s.width, height: s.height });
      }
      y -= rowH;
    }
    // Signature du planning par le salarié
    ensure(signH, false, r.employee.name);
    y -= 8;
    page.drawRectangle({ x: M, y: y - 52, width: W - 2 * M, height: 52, borderColor: LINE, borderWidth: 0.8 });
    put(page, "Signature du planning par le salarié", M + 8, y - 13, { size: 8, font: bold, color: MUTED });
    const tone =
      r.signature.status === "signe"
        ? "#1F6B3A"
        : r.signature.status === "aucun"
          ? "#73737A"
          : r.signature.status === "partiel" || r.signature.status === "envoye"
            ? "#9A4A12"
            : "#A3242A";
    put(page, r.signature.label, M + 8, y - 27, { size: 9.5, font: bold, color: hex(tone) });
    const when = r.signature.signedAt ? `Dernière signature le ${parisStamp(r.signature.signedAt)}` : "";
    put(page, [when, r.signature.detail].filter(Boolean).join(" · "), M + 8, y - 40, {
      size: 7.5,
      color: MUTED,
      width: W - 2 * M - 150,
    });
    const img = planImages.get(r);
    if (img && r.signature.status === "signe") {
      const s = img.scaleToFit(120, 40);
      page.drawImage(img, { x: W - M - 8 - s.width, y: y - 46, width: s.width, height: s.height });
    }
    y -= 64;
  }

  // Note de bas de page + pagination
  pages.forEach((pg, i) => {
    put(pg, "Heures réalisées : validées à l'émargement, sinon calculées sur les pointages.", M, 32, {
      size: 6.5,
      color: MUTED,
      width: W - 2 * M - 40,
    });
    put(
      pg,
      "Photos et signatures de la borne gardées 31 jours ; signature du planning (date, heure, adresse IP, empreinte des horaires) gardée.",
      M,
      23,
      { size: 6.5, color: MUTED, width: W - 2 * M - 40 },
    );
    put(pg, `${i + 1}/${pageNo}`, M, 26, { size: 7, color: MUTED, width: W - 2 * M, align: "right" });
  });
  return enregistrerPdf(doc);
}

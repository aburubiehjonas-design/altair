/** Affiche A4 des étapes de vente et feuille de résultats du QCM (v0.804). */
import { drawText, pdfPen, textWidth } from "@/lib/documents/pdf-scripts";
import "@/lib/documents/pdf-rapide";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { cleaner, wrap } from "@/lib/compliance/posting-pdf";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { pluriel } from "@/lib/format/pluriel";
import { fmtMark, noAnswerLabel, type Unoffered, type SalesStep } from "./sales-steps";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

const W = 595.28,
  H = 841.89,
  M = 40,
  HEAD = 92,
  FOOT = 44;
const INK = rgb(0.06, 0.11, 0.21),
  GREY = rgb(0.35, 0.38, 0.44),
  NAVY = rgb(0.04, 0.13, 0.28),
  BLUE = rgb(0.05, 0.22, 0.45),
  LINE = rgb(0.85, 0.87, 0.9),
  WHITE = rgb(1, 1, 1);
const fr = (d: string) => d.split("-").reverse().join("/");

export async function salesPosterPdf(o: {
  establishment: string;
  steps: readonly SalesStep[];
  version: number;
  updatedOn: string | null;
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Étapes de vente · ${o.establishment}`);
  doc.setLanguage("fr-FR");
  doc.setCreator("ALTAIR");
  doc.setProducer("ALTAIR");
  const reg = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold),
    ital = await doc.embedFont(StandardFonts.HelveticaOblique);
  await pdfPen(doc, o, reg, bold, ital);
  const clean = cleaner(reg);
  const x = M + 48,
    w = W - M - x;
  /** Lignes d'une étape à une échelle donnée ; `h` : hauteur occupée. */
  const lay = (s: SalesStep, k: number) => {
    const t = clean(s.timing).replaceAll("\n", " ");
    const tw = t ? textWidth(bold, t, 11 * k) + 16 : 0;
    // Délai trop long pour tenir à droite du titre : il passe sur sa propre ligne, dessous.
    const under = tw > w * 0.4 ? wrap(t, bold, 11 * k, w) : [];
    const title = wrap(clean(s.title), bold, 17 * k, under.length ? w : w - tw),
      instruction = wrap(clean(s.instruction), reg, 12.5 * k, w),
      phrase = s.phrase ? wrap(`« ${clean(s.phrase)} »`, ital, 13 * k, w) : [];
    return {
      t: under.length ? "" : t,
      under,
      title,
      instruction,
      phrase,
      h: (title.length * 21 + under.length * 15 + instruction.length * 16 + phrase.length * 17) * k,
    };
  };
  const room = H - HEAD - FOOT - 24;
  // Tout tient sur une page tant que le texte reste lisible à un mètre ; sinon la suite passe sur une deuxième page.
  let k = 1.15;
  const total = () => o.steps.reduce((a, s) => a + lay(s, k).h + 14, 0);
  while (k > 0.8 && total() > room) k -= 0.05;
  const gap = Math.min(30, Math.max(14, (room - total()) / Math.max(1, o.steps.length) + 14));
  let page = doc.addPage([W, H]);
  let y = 0;
  const text = (t: string, tx: number, ty: number, size: number, font: PDFFont = reg, color = INK) =>
    drawText(page, t.replaceAll("\n", " "), { x: tx, y: ty, size, font, color });
  const frame = () => {
    page.drawRectangle({ x: 0, y: H - HEAD, width: W, height: HEAD, color: NAVY });
    text("Nos étapes de vente", M, H - 48, 28, bold, WHITE);
    const name = clean(o.establishment).replaceAll("\n", " ");
    text(name, M, H - 72, Math.max(7, Math.min(13, (13 * (W - 2 * M)) / textWidth(reg, name, 13))), reg, WHITE);
    const foot = `Version ${o.version}${o.updatedOn ? ` · ${fr(o.updatedOn)}` : ""}`;
    text(foot, W - M - textWidth(reg, foot, 9), 26, 9, reg, GREY);
    y = H - HEAD - 24;
  };
  frame();
  o.steps.forEach((s, i) => {
    const l = lay(s, k);
    if (y - l.h < FOOT) {
      page = doc.addPage([W, H]);
      frame();
    }
    const n = String(i + 1);
    page.drawCircle({ x: M + 16, y: y - 13 * k, size: 15, color: NAVY });
    text(n, M + 16 - textWidth(bold, n, 15) / 2, y - 13 * k - 5, 15, bold, WHITE);
    if (l.t) text(l.t, W - M - textWidth(bold, l.t, 11 * k), y - 16 * k, 11 * k, bold, GREY);
    for (const t of l.title) {
      text(t, x, y - 17 * k, 17 * k, bold);
      y -= 21 * k;
    }
    for (const t of l.under) {
      text(t, x, y - 11 * k, 11 * k, bold, GREY);
      y -= 15 * k;
    }
    for (const t of l.instruction) {
      text(t, x, y - 12 * k, 12.5 * k);
      y -= 16 * k;
    }
    for (const t of l.phrase) {
      text(t, x, y - 13 * k, 13 * k, ital, BLUE);
      y -= 17 * k;
    }
    y -= gap / 2;
    if (i < o.steps.length - 1) page.drawLine({ start: { x, y }, end: { x: W - M, y }, thickness: 0.6, color: LINE });
    y -= gap / 2;
  });
  return enregistrerPdf(doc);
}

export async function quizResultsPdf(o: {
  establishment: string;
  day: string;
  size: number;
  average: number | null;
  averageBefore: number | null;
  answers: number;
  expected: number;
  toReview: { step: string; people: number } | null;
  rows: {
    name: string;
    position: string | null;
    mark: number | null;
    before: number | null;
    waiting: Unoffered | null;
    review: string[];
  }[];
}): Promise<Uint8Array> {
  const mark = (m: number | null, none: string) => (m === null ? none : `${fmtMark(m)} / 20`);
  const blocks: Block[] = [
    { kind: "title", text: "Résultats du QCM" },
    { kind: "subtitle", text: `Étapes de vente · ${o.establishment} · QCM du ${fr(o.day)}, ${o.size} questions` },
    {
      kind: "list",
      items: [
        `Moyenne de l'équipe : ${mark(o.average, "donnée manquante, personne n'a répondu")}${o.averageBefore === null ? "" : ` (QCM d'avant : ${mark(o.averageBefore, "")})`}`,
        `Réponses : ${o.answers} sur ${o.expected}`,
        ...(o.toReview
          ? [
              `Étape à revoir : ${o.toReview.step} (${pluriel(o.toReview.people, "personne s'est trompée", "personnes se sont trompées")})`,
            ]
          : []),
      ],
    },
    {
      kind: "table",
      columns: [
        { label: "Salarié", width: 30 },
        { label: "Note", width: 16 },
        { label: "Avant", width: 16 },
        { label: "À revoir ensemble", width: 38 },
      ],
      rows: o.rows.map((r) => [
        r.position ? `${r.name}\n${r.position}` : r.name,
        mark(r.mark, noAnswerLabel(r.waiting)),
        mark(r.before, "–"),
        r.review.join(", "),
      ]),
    },
    { kind: "space", size: 6 },
    {
      kind: "para",
      size: 8,
      text: "Document réservé à la direction. La note aide à former : elle ne décide jamais seule d'une prime ou d'une sanction. Elle s'efface après 12 mois.",
    },
  ];
  return renderPdf(blocks, {
    title: `Résultats du QCM · ${fr(o.day)}`,
    author: o.establishment,
    footer: "Résultats du QCM",
  });
}

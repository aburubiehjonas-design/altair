/**
 * PDF d'Objectif et analyses (v0.805), en pages 16:9 à projeter ou à imprimer : point de la semaine (1 page), bilan du mois
 * (7 pages) et plan du mois (6 pages). Mêmes chiffres que les écrans ; un chiffre absent s'écrit « Donnée manquante ».
 * Version équipe : aucune page ni ligne de salaires.
 */
import { canDraw, drawText, pdfPen, textWidth } from "@/lib/documents/pdf-scripts";
import "@/lib/documents/pdf-rapide";
import { pdfCompose, pdfFallback } from "@/lib/documents/pdf-text";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import { D } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { wrap } from "@/lib/compliance/posting-pdf";
import type { MonthReview, ObjectiveMonth, WeekReview } from "@/lib/services/administratif/administratif-objectifs";
import type { SalesStep } from "./sales-steps";
import {
  NO_SLOTS,
  CLOSED,
  SLOTS,
  WEEKDAYS_SHORT,
  type WeekNote,
  cents,
  dayLabel,
  divide,
  euros,
  isNegative,
  isoWeekday,
  minus,
  monthName,
  monthTitle,
  ofMonth,
  payrollGap,
  percent,
  rangeLabel,
  rankedWeeks,
  shareOf,
  shiftMonth,
  signed,
  signedPercent,
  thousands,
  weekLabel,
  whole,
  type Insight,
} from "./objectives";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

/** « 1 couvert », « 1 125 couverts ». */
const couverts = (n: Parameters<typeof whole>[0]) => pluriel(whole(n), "couvert");

const W = 960,
  H = 540,
  M = 42;
const hex = (h: string): RGB =>
  rgb(...([1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]));
const INK = hex("#0f1c36"),
  MUTED = hex("#56607a"),
  NAVY = hex("#0b2147"),
  NAVY2 = hex("#15336a"),
  PALE = hex("#d5deee"),
  MOD = hex("#1f5a78"),
  MOD_SOFT = hex("#deedf3"),
  GOAL = hex("#c9d2de"),
  SURFACE = hex("#f2f4f7"),
  LINE = hex("#d9dee6"),
  UP = hex("#2a7d4b"),
  DOWN = hex("#c0432a"),
  WHITE = rgb(1, 1, 1);
const HEAT: [string, RGB][] = [
  ["#edf4f7", INK],
  ["#d3e5ed", INK],
  ["#a9cad9", INK],
  ["#39718e", WHITE],
  ["#1f5a78", WHITE],
];
/** Intensité d'une case, de 0 (clair) à 4 (foncé), selon sa part du plus gros créneau. */
export const heatLevel = (value: number, top: number) => {
  const k = top > 0 ? value / top : 0;
  return k > 0.8 ? 4 : k > 0.6 ? 3 : k > 0.35 ? 2 : k > 0.2 ? 1 : 0;
};

type Opt = { size?: number; font?: PDFFont; color?: RGB; align?: "left" | "right" | "center"; max?: number };
type Row = { label: string; value: number; text: string };
/** Longueur dessinée d'un montant : l'affichage seulement, les montants restent des chaînes décimales. */
const len = (v: string | null) => (v === null ? 0 : Number(v));

class Deck {
  page!: PDFPage;
  private constructor(
    readonly doc: PDFDocument,
    readonly reg: PDFFont,
    readonly bold: PDFFont,
    readonly ital: PDFFont,
    readonly foot: string,
    private readonly chars: Set<number>,
  ) {}
  static async open(title: string, foot: string, content: unknown) {
    const doc = await PDFDocument.create();
    doc.setTitle(title);
    doc.setLanguage("fr-FR");
    doc.setCreator("ALTAIR");
    doc.setProducer("ALTAIR");
    const [reg, bold, ital] = await Promise.all(
      [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique].map((f) =>
        doc.embedFont(f),
      ),
    );
    await pdfPen(doc, [title, foot, content], reg!, bold!, ital!);
    return new Deck(doc, reg!, bold!, ital!, foot, new Set(reg!.getCharacterSet()));
  }
  clean(t: string) {
    return [
      ...pdfCompose(t)
        .replace(/[\u00a0\u202f\u2009]/g, " ")
        .replace(/\u2212/g, "–")
        .replace(/[‘’]/g, "'"),
    ]
      .map((c) => (this.chars.has(c.codePointAt(0)!) || canDraw(this.reg, c) ? c : pdfFallback(c, this.chars)))
      .join("");
  }
  /** Texte d'une ligne, réduit s'il dépasse `max`. `y` se compte depuis le haut de la page. */
  text(t: string, x: number, y: number, o: Opt = {}) {
    const font = o.font ?? this.reg,
      s = this.clean(t);
    let size = o.size ?? 13;
    if (o.max) while (size > 7 && textWidth(font, s, size) > o.max) size -= 0.5;
    const w = textWidth(font, s, size);
    const at = o.align === "right" ? x - w : o.align === "center" ? x - w / 2 : x;
    drawText(this.page, s, { x: at, y: H - y, size, font, color: o.color ?? INK });
    return w;
  }
  /** Paragraphe : renvoie la hauteur utilisée. */
  para(t: string, x: number, y: number, width: number, o: Opt = {}) {
    const size = o.size ?? 13,
      lines = wrap(this.clean(t), o.font ?? this.reg, size, width);
    lines.forEach((l, i) => this.text(l, x, y + i * size * 1.35, { ...o, size }));
    return lines.length * size * 1.35;
  }
  box(x: number, y: number, w: number, h: number, color: RGB) {
    this.page.drawRectangle({ x, y: H - y - h, width: Math.max(0, w), height: Math.max(0, h), color });
  }
  line(x1: number, x2: number, y: number, color = LINE) {
    this.page.drawLine({ start: { x: x1, y: H - y }, end: { x: x2, y: H - y }, thickness: 0.8, color });
  }
  disc(n: number, x: number, y: number, r: number, fill = MOD, ink = WHITE) {
    this.page.drawCircle({ x, y: H - y, size: r, color: fill });
    this.text(String(n), x, y + r * 0.36, { size: r, font: this.bold, color: ink, align: "center" });
  }
  slide(n: number, title: string) {
    this.page = this.doc.addPage([W, H]);
    this.disc(n, M + 17, 50, 17, NAVY);
    this.text(title, M + 48, 59, { size: 27, font: this.bold, max: W - 2 * M - 48 });
    this.line(M, W - M, H - 34);
    this.text(this.foot, M, H - 17, { size: 10, color: MUTED });
    this.text(String(this.doc.getPageCount()), W - M, H - 17, { size: 10, color: MUTED, align: "right" });
  }
  cover(o: {
    place: string;
    kicker: string;
    title: string;
    big: string;
    sub: string;
    last: string;
    quote: string;
    by: string;
  }) {
    this.page = this.doc.addPage([W, H]);
    this.box(0, 0, W, H, NAVY);
    this.page.drawCircle({ x: W - 110, y: H - 40, size: 200, color: NAVY2 });
    this.page.drawCircle({ x: 40, y: 0, size: 150, color: NAVY2 });
    this.text(o.place, M + 6, 62, { size: 17, font: this.bold, color: WHITE, max: 440 });
    this.text(o.kicker, M + 6, 84, { size: 13, color: PALE });
    const lines = wrap(this.clean(o.quote), this.ital, 16, 330);
    lines.forEach((l, i) =>
      this.text(l, W - M - 6, 62 + i * 22, { size: 16, font: this.ital, color: WHITE, align: "right" }),
    );
    this.text(o.by, W - M - 6, 62 + lines.length * 22 + 4, { size: 12, color: PALE, align: "right" });
    this.text(o.title, M + 6, 282, { size: 33, font: this.bold, color: WHITE, max: W - 2 * M });
    this.text(o.big, M + 6, 384, { size: 92, font: this.bold, color: WHITE, max: W - 2 * M });
    this.para(o.sub, M + 6, 422, W - 2 * M - 12, { size: 18, color: WHITE });
    this.text(o.last, M + 6, H - 40, { size: 14, color: PALE });
  }
  kpi(
    x: number,
    y: number,
    w: number,
    h: number,
    k: { label: string; value: string; sub?: string | undefined; note?: string | null; good?: boolean | null },
  ) {
    this.box(x, y, w, h, SURFACE);
    const missing = k.value === "Donnée manquante";
    this.text(k.label, x + 16, y + 26, { size: 13, color: MUTED, max: w - 32 });
    this.text(k.value, x + 16, y + 62, {
      size: missing ? 19 : 32,
      font: this.bold,
      max: w - 32,
      color: missing ? MUTED : INK,
    });
    if (k.sub) this.text(k.sub, x + 16, y + 84, { size: 12, color: MUTED, max: w - 32 });
    if (k.note)
      this.text(k.note, x + 16, y + 106, {
        size: 14,
        font: this.bold,
        max: w - 32,
        color: k.good === true ? UP : k.good === false ? DOWN : INK,
      });
  }
  points(list: readonly Insight[], x: number, y: number, width: number, height: number) {
    const step = height / Math.max(1, list.length);
    list.forEach((p, i) => {
      const top = y + i * step + Math.min(20, step / 4);
      this.disc(i + 1, x + 14, top, 14);
      const used = this.para(p.title, x + 42, top + 5, width - 42, { size: 16, font: this.bold });
      this.para(p.text, x + 42, top + 7 + used, width - 42, { size: 13.5, color: hex("#33415c") });
    });
  }
  /** Écart à l'objectif : au-dessus de la ligne en vert, en dessous en rouge, la valeur écrite sur chaque barre. */
  gaps(rows: { label: string; gap: string | null }[], x: number, y: number, w: number, h: number) {
    const v = rows.map((r) => len(r.gap));
    const top = Math.max(0, ...v),
      low = Math.min(0, ...v);
    const k = top - low > 0 ? (h - 74) / (top - low) : 0;
    const zero = y + 26 + top * k,
      col = w / rows.length;
    this.line(x, x + w, zero, MUTED);
    rows.forEach((r, i) => {
      const cx = x + col * (i + 0.5);
      this.text(r.label, cx, y + h - 6, { size: 12, color: MUTED, align: "center", max: col - 6 });
      if (r.gap === null) {
        this.text("–", cx, zero - 6, { size: 12, color: MUTED, align: "center" });
        return;
      }
      const size = Math.max(2, Math.abs(v[i]!) * k),
        up = !isNegative(r.gap),
        bw = Math.min(58, col * 0.64);
      this.box(cx - bw / 2, up ? zero - size : zero, bw, size, up ? UP : DOWN);
      this.text(signed(r.gap), cx, up ? zero - size - 7 : zero + size + 15, {
        size: 13,
        font: this.bold,
        align: "center",
        max: col - 2,
      });
    });
  }
  bars(rows: readonly Row[], x: number, y: number, w: number, h: number, label = 120, color: RGB = MOD) {
    const top = Math.max(1, ...rows.map((r) => r.value)),
      step = h / Math.max(1, rows.length),
      thick = Math.min(26, step * 0.62),
      room = w - label - 96;
    rows.forEach((r, i) => {
      const mid = y + step * (i + 0.5);
      this.text(r.label, x + label - 12, mid + 4.5, { size: 13, align: "right", max: label - 14 });
      this.box(x + label, mid - thick / 2, Math.max(1, (r.value / top) * room), thick, color);
      this.text(r.text, x + label + (r.value / top) * room + 8, mid + 4.5, { size: 13, font: this.bold });
    });
  }
  table(
    cols: { label: string; w: number; right?: boolean }[],
    rows: string[][],
    x: number,
    y: number,
    rowH: number,
    boldRow?: number,
  ) {
    let cx = x;
    cols.forEach((c) => {
      this.text(c.label, c.right ? cx + c.w - 8 : cx + 8, y, {
        size: 12,
        color: MUTED,
        align: c.right ? "right" : "left",
      });
      cx += c.w;
    });
    const width = cx - x;
    this.line(x, x + width, y + 9);
    rows.forEach((r, i) => {
      const base = y + 9 + rowH * i + rowH / 2 + 5;
      let at = x;
      cols.forEach((c, j) => {
        this.text(r[j] ?? "", c.right ? at + c.w - 8 : at + 8, base, {
          size: 14,
          align: c.right ? "right" : "left",
          max: c.w - 14,
          font: j === 0 || i === boldRow ? this.bold : this.reg,
        });
        at += c.w;
      });
      this.line(x, x + width, y + 9 + rowH * (i + 1));
    });
  }
  banner(t: string, y: number, h = 44) {
    this.box(M, y, W - 2 * M, h, MOD_SOFT);
    this.text(t, M + 16, y + h / 2 + 5, { size: 14.5, max: W - 2 * M - 32 });
  }
  legend(x: number, y: number) {
    this.box(x, y - 9, 11, 11, MOD);
    this.text("Réalisé", x + 17, y, { size: 12 });
    this.box(x + 78, y - 9, 11, 11, GOAL);
    this.text("Objectif", x + 95, y, { size: 12 });
  }
}

const gapNote = (gap: string | null) => (gap === null ? null : signed(gap));
const good = (gap: string | null) => (gap === null ? null : !isNegative(gap));
type Kpi = Parameters<Deck["kpi"]>[4];
/** Les quatre chiffres d'une période : ventes, couverts, couvert moyen, masse salariale (sauf version équipe). */
export function periodKpis(
  r: Pick<MonthReview, "totals" | "average" | "goalAverage" | "goalCovers" | "payroll" | "maxPct">,
  team: boolean,
): Kpi[] {
  const diffCovers = r.totals.covers === null || r.goalCovers === null ? null : r.totals.covers - r.goalCovers;
  const diffAverage = minus(r.average, r.goalAverage);
  const pay = payrollGap(r.payroll?.pct ?? null, r.maxPct);
  const goal = (v: string | null) => (v === null ? "Pas d'objectif" : `Objectif ${v}`);
  return [
    {
      label: "Ventes (TTC)",
      value: euros(r.totals.sales),
      sub: goal(r.totals.goal === null ? null : euros(r.totals.goal)),
      note: gapNote(r.totals.gap),
      good: good(r.totals.gap),
    },
    {
      label: "Couverts",
      value: whole(r.totals.covers),
      sub: goal(r.goalCovers === null ? null : whole(r.goalCovers)),
      note:
        diffCovers === null
          ? null
          : `${diffCovers > 0 ? "+" : diffCovers < 0 ? "−" : ""}${whole(Math.abs(diffCovers))}`,
      good: diffCovers === null ? null : diffCovers >= 0,
    },
    {
      label: "Couvert moyen",
      value: cents(r.average),
      sub: goal(r.goalAverage === null ? null : cents(r.goalAverage)),
      note: diffAverage === null ? null : signed(diffAverage, cents),
      good: good(diffAverage),
    },
    ...(team
      ? []
      : [
          {
            label: "Masse salariale (estimée)",
            value: percent(r.payroll?.pct ?? null),
            sub: r.maxPct === null ? "Pas de maximum fixé" : `Maximum ${percent(r.maxPct)} des ventes HT`,
            note: pay?.text ?? null,
            good: pay?.good ?? null,
          },
        ]),
  ];
}
const kpiRow = (d: Deck, list: Kpi[], y: number, h: number) => {
  const gap = 14,
    w = (W - 2 * M - gap * (list.length - 1)) / list.length;
  list.forEach((k, i) => d.kpi(M + i * (w + gap), y, w, h, k));
};
const demo = (isDemo: boolean) => (isDemo ? " · Données de démonstration" : "");
const untilNote = (r: { partial: boolean; until: string | null }) =>
  r.partial && r.until ? `, ventes jusqu'au ${dayLabel(r.until)}` : "";

/** Point de la semaine : une page. */
export async function weekPdf(r: WeekReview, team: boolean): Promise<Uint8Array> {
  const label = weekLabel(r.from, r.to);
  const d = await Deck.open(
    `Point de la semaine · ${r.establishment}`,
    `${r.establishment} · Semaine ${label}, montants TTC${untilNote(r)}${demo(r.source.isDemo)}`,
    r,
  );
  d.slide(isoWeek(r.from), `Point de la semaine ${label}`);
  kpiRow(d, periodKpis(r, team), 88, 118);
  d.text("Écart à l'objectif, jour par jour", M, 236, { size: 15, font: d.bold });
  d.gaps(
    r.days.map((x) => ({
      label: WEEKDAYS_SHORT[isoWeekday(x.date) - 1]!,
      gap: minus(x.sales, x.goal),
    })),
    M,
    244,
    500,
    212,
  );
  d.text("Ce qu'il faut retenir", 580, 236, { size: 15, font: d.bold });
  d.points(
    r.insights.length ? r.insights : [{ title: "Donnée manquante", text: "Aucune vente importée cette semaine." }],
    580,
    250,
    W - M - 580,
    204,
  );
  d.text(
    r.rest !== null && r.restPerDay !== null
      ? `${r.restPast ? "Il restait à faire" : "Reste à faire"} en ${monthName(r.month)}, à partir du ${dayLabel(r.restFrom)} : ${euros(r.rest)} en ${r.daysLeft} jour${r.daysLeft > 1 ? "s" : ""}, soit ${euros(r.restPerDay)} par jour.`
      : r.rest !== null && !new D(r.rest).gt(0)
        ? `L'objectif ${ofMonth(r.month)} ${r.restPast ? "était déjà" : "est"} atteint.`
        : "",
    M,
    488,
    { size: 14, font: d.bold, max: W - 2 * M },
  );
  return enregistrerPdf(d.doc);
}
/** Numéro ISO de la semaine, dans la pastille du titre. */
const isoWeek = (monday: string) => {
  const thursday = new Date(Date.parse(`${monday}T00:00:00Z`) + 3 * 86_400_000);
  return Math.ceil(((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
};

/** Ce qu'on vise le mois suivant : trois priorités tirées des chiffres. */
export function priorities(r: MonthReview, next: ObjectiveMonth): Insight[] {
  const name = monthName(next.month);
  const out: Insight[] = [];
  out.push(
    next.goal
      ? {
          title: `Faire ${euros(next.goal.ttc)} en ${name}`,
          text:
            r.totals.sales === null || r.partial || r.nextGrowth === null
              ? `${couverts(next.goal.covers)} sur le mois.`
              : `${signedPercent(r.nextGrowth)} par rapport à ${monthName(r.month)}.`,
        }
      : {
          title: `Fixer l'objectif ${ofMonth(next.month)}`,
          text: "Un seul chiffre à taper dans Administratif › Objectif.",
        },
  );
  const tips = "une entrée à partager, un verre conseillé, un café gourmand";
  // Mois déjà meilleur que l'objectif suivant : « Viser 30 € » après 37 € demandait de faire moins bien (C05-100).
  if (next.goal?.average && r.average !== null && new D(r.average).gte(next.goal.average))
    out.push({
      title: `Garder un couvert moyen de ${cents(r.average)}`,
      text: `Au moins ${cents(next.goal.average)} pour tenir l'objectif. Continuer : ${tips}.`,
    });
  else if (next.goal?.average)
    out.push({
      title: `Viser ${cents(next.goal.average)} de couvert moyen`,
      text: `${r.average === null ? "" : `${cents(r.average)} en ${monthName(r.month)}. `}${tips.replace(/^./, (c) => c.toUpperCase())}.`,
    });
  if (next.monthHours?.hours != null)
    out.push({
      title: `Tenir ${whole(next.monthHours.hours)} heures de planning au maximum`,
      text: `C'est ${percent(next.maxPct)} des ventes hors taxes.`,
    });
  else {
    const best = rankedWeeks(r.weeks)[0];
    if (best && !isNegative(best.totals.gap!))
      out.push({
        title: `Refaire la semaine du ${rangeLabel(best.from, best.to)}`,
        text: `${signed(best.totals.gap!)} par rapport à l'objectif : c'est possible.`,
      });
  }
  return out;
}

/** Page 2 : l'écart à l'objectif de chaque semaine. */
function slideWeeks(d: Deck, r: MonthReview, none: Insight[]): void {
  d.slide(2, "Semaine par semaine");
  d.text("Écart à l'objectif de chaque semaine", M, 104, { size: 14, color: MUTED });
  d.gaps(
    r.weeks.map((w) => ({ label: rangeLabel(w.from, w.to), gap: w.totals.gap })),
    M,
    112,
    500,
    370,
  );
  const ranked = rankedWeeks(r.weeks);
  const silent = r.totals.silent;
  d.points(
    ranked.length
      ? [
          {
            title: `Meilleure semaine : du ${rangeLabel(ranked[0]!.from, ranked[0]!.to)}`,
            text: `${signed(ranked[0]!.totals.gap!)} par rapport à son objectif.`,
          },
          ...(ranked.length > 1
            ? [
                {
                  title: `La plus basse : du ${rangeLabel(ranked.at(-1)!.from, ranked.at(-1)!.to)}`,
                  text: `${signed(ranked.at(-1)!.totals.gap!)} par rapport à son objectif.`,
                },
              ]
            : []),
          {
            title: silent.length
              ? `${silent.length} jour${silent.length > 1 ? "s" : ""} sans vente`
              : "Aucun jour sans vente",
            text: silent.length
              ? `${silent.slice(0, 4).map(dayLabel).join(", ")}${silent.length > 4 ? "…" : ""} : fermeture, ou ventes pas importées.`
              : "Les ventes de tous les jours ouverts sont là.",
          },
        ]
      : none,
    590,
    150,
    W - M - 590,
    290,
  );
}

/** Page 3 : ce qui se vend. */
function slideCategories(d: Deck, r: MonthReview): void {
  d.slide(3, "Ce qui se vend");
  if (r.categories.length) {
    d.bars(
      r.categories.map((c) => ({ label: c.label, value: len(c.ttc), text: euros(c.ttc) })),
      M,
      92,
      540,
      390,
      150,
    );
    const top = r.categories[0]!,
      small = r.categories
        .slice(1)
        .filter((c) => c.label !== "Autres" && c.label !== "Sans catégorie")
        .at(-1);
    d.points(
      [
        { title: `${top.label} : ${percent(top.share, 0)} des ventes`, text: "C'est ce qui porte le chiffre du mois." },
        ...(small
          ? [
              {
                title: `${small.label} : ${percent(small.share, 0)}`,
                text: "La plus petite part : la plus facile à pousser à table.",
              },
            ]
          : []),
      ],
      630,
      150,
      W - M - 630,
      240,
    );
  } else
    d.para("Donnée manquante : la caisse ne donne pas les catégories de vente de ce mois.", M, 120, 700, { size: 16 });
}

/** Page 4 : l'équipe, sans salaires quand le bilan lui est montré. */
function slideTeam(d: Deck, r: MonthReview, team: boolean): void {
  d.slide(4, team ? "L'équipe : avis et QCM" : "L'équipe : heures, signatures, avis et QCM");
  const pay = payrollGap(r.payroll?.pct ?? null, r.maxPct);
  const third = (W - 2 * M - 28) / 3;
  const top3: Kpi[] = team
    ? []
    : [
        {
          label: "Masse salariale (estimée)",
          value: percent(r.payroll?.pct ?? null),
          sub: r.maxPct === null ? "Pas de maximum fixé" : `Maximum ${percent(r.maxPct)}`,
          note: pay?.text ?? null,
          good: pay?.good ?? null,
        },
        {
          label: "Heures travaillées",
          value: r.payroll?.minutes ? `${whole(Math.round(r.payroll.minutes / 60))} h` : "Donnée manquante",
          sub: r.payroll?.amount ? `${euros(r.payroll.amount)} de salaires chargés (estimé)` : "Planning et pointeuse",
        },
        {
          label: "Ventes HT par heure",
          value: cents(r.payroll?.salesPerHour ?? null),
          sub: "Ventes hors taxes ÷ heures",
        },
      ];
  const facts: Kpi[] = [
    {
      label: "Avis 5 étoiles",
      value: r.team.reviews ? String(r.team.reviews.five) : "Donnée manquante",
      sub: r.team.reviews
        ? `sur ${pluriel(r.team.reviews.all, "avis reçu", "avis reçus")}`
        : "Aucun avis lu ce mois-ci",
    },
    ...(team
      ? []
      : [
          {
            label: "Plannings signés",
            value: r.team.plannings ? `${r.team.plannings.signed} sur ${r.team.plannings.sent}` : "Donnée manquante",
            sub: r.team.plannings ? "envoyés à signer" : "Aucun planning envoyé à signer",
          },
        ]),
    {
      label: "QCM de vente",
      value: r.team.quiz === null ? "Donnée manquante" : `${r.team.quiz.replace(".", ",").replace(/,0$/, "")} / 20`,
      sub: r.team.quiz === null ? "Aucune réponse ce mois-ci" : "moyenne de l'équipe",
    },
  ];
  top3.forEach((k, i) => d.kpi(M + i * (third + 14), 100, third, 150, k));
  facts.forEach((k, i) => d.kpi(M + i * (third + 14), team ? 100 : 268, third, 150, k));
}

/** Page 5 : les mois d'avant et le mois d'après. */
function slideHistory(d: Deck, r: MonthReview): void {
  d.slide(5, "Mois après mois");
  d.text("Ventes TTC, en milliers d'euros", M, 104, { size: 14, color: MUTED });
  d.legend(420, 104);
  const topMonth = Math.max(1, ...r.history.flatMap((h) => [len(h.goal), len(h.sales)]));
  const base = 456,
    room = 300,
    col = 540 / r.history.length;
  d.line(M, M + 540, base, MUTED);
  r.history.forEach((h, i) => {
    const x = M + col * i + col / 2;
    const draw = (v: string | null, at: number, color: RGB) => {
      if (v === null) return;
      const size = (len(v) / topMonth) * room;
      d.box(at, base - size, 46, size, color);
      d.text(thousands(v), at + 23, base - size - 6, {
        size: 12,
        font: d.bold,
        align: "center",
      });
    };
    draw(h.sales, h.goal === null ? x - 23 : x - 48, MOD);
    draw(h.goal, h.sales === null ? x - 23 : x + 2, GOAL);
    if (h.sales === null && h.goal === null)
      d.text("Donnée manquante", x, base - 8, { size: 10, color: MUTED, align: "center" });
    d.text(
      `${monthName(h.month)}${h.sales === null && h.goal !== null ? " (objectif)" : h.until ? ` (au ${Number(h.until.slice(8))})` : ""}`,
      x,
      base + 18,
      { size: 12, color: MUTED, align: "center", max: col - 6 },
    );
  });
  const prev = r.history[1]!,
    after = r.history[3]!;
  d.points(
    [
      {
        title:
          r.previousGrowth === null
            ? `Par rapport à ${monthName(prev.month)}`
            : `${signedPercent(r.previousGrowth)} sur ${monthName(prev.month)}`,
        text: r.previousFrom
          ? `Ventes importées à partir du ${dayLabel(r.previousFrom)} : pas de comparaison.`
          : r.previousGrowth === null
            ? "Donnée manquante."
            : `${euros(r.totals.sales)} contre ${euros(prev.sales)}.`,
      },
      {
        title: r.yearGrowth === null ? "Par rapport à l'an dernier" : `${signedPercent(r.yearGrowth)} sur l'an dernier`,
        text:
          r.yearGrowth === null
            ? "Donnée manquante."
            : `${euros(r.yearBefore)} ${r.partial ? "sur les mêmes jours de semaine, un an avant" : `en ${monthTitle(shiftMonth(r.month, -12))}`}.`,
      },
      {
        title:
          after.goal === null
            ? `Objectif ${ofMonth(after.month)} à fixer`
            : `${monthName(after.month).replace(/^./, (c) => c.toUpperCase())} : ${euros(after.goal)}`,
        text: r.nextGrowth === null ? "" : `${signedPercent(r.nextGrowth)} par rapport à ${monthName(r.month)}.`,
      },
    ],
    630,
    140,
    W - M - 630,
    310,
  );
}

/** Bilan du mois, 7 pages. Version équipe : la page de l'équipe garde les avis et le QCM, sans salaires. */
export async function reviewPdf(r: MonthReview, next: ObjectiveMonth, team: boolean): Promise<Uint8Array> {
  const title = `Bilan ${ofMonth(r.month)} ${r.month.slice(0, 4)}`;
  const d = await Deck.open(
    `${title} · ${r.establishment}`,
    `${r.establishment} · ${title}, montants TTC${untilNote(r)}${demo(r.source.isDemo)}`,
    [r, next],
  );
  const reached = r.pctGap !== null && !isNegative(r.pctGap);
  d.cover({
    place: r.establishment,
    kicker: `${team ? "Réunion d'équipe" : "Réunion managers"} · Bilan du mois · Montants TTC`,
    title,
    big: r.pctGap === null ? euros(r.totals.sales) : signedPercent(r.pctGap),
    sub:
      r.totals.goal === null
        ? "Aucun objectif n'était fixé pour ce mois."
        : `${reached ? "au-dessus de" : "sous"} l'objectif : ${euros(r.totals.sales)} réalisés pour ${euros(r.totals.goal)} visés`,
    last:
      r.yearGrowth === null
        ? `Ventes ${ofMonth(shiftMonth(r.month, -12))} ${shiftMonth(r.month, -12).slice(0, 4)} : donnée manquante`
        : `${signedPercent(r.yearGrowth)} par rapport ${r.partial ? "aux mêmes jours de semaine, un an avant" : `à ${monthTitle(shiftMonth(r.month, -12))}`}`,
    quote: "« Le succès, c'est la somme de petits efforts, répétés jour après jour. »",
    by: "Robert Collier",
  });
  const none: Insight[] = [
    { title: "Donnée manquante", text: "Pas assez de chiffres importés pour expliquer ce mois." },
  ];
  const why = r.insights.length ? r.insights : none;
  d.slide(
    1,
    r.totals.gap === null
      ? "Le résultat du mois"
      : `Objectif ${reached ? "atteint" : "manqué"} : ${signed(r.totals.gap)}`,
  );
  kpiRow(d, periodKpis(r, team), 90, 124);
  d.box(M, 232, W - 2 * M, 256, MOD_SOFT);
  d.text("Ce qu'il faut retenir", M + 22, 262, { size: 17, font: d.bold });
  d.points(why, M + 22, 280, W - 2 * M - 44, 200);

  slideWeeks(d, r, none);

  slideCategories(d, r);

  slideTeam(d, r, team);

  slideHistory(d, r);

  const todo = priorities(r, team ? { ...next, monthHours: null } : next);
  d.slide(6, `Nos priorités ${ofMonth(next.month)}`);
  const ph = 118;
  todo.forEach((p, i) => {
    const y = 96 + i * (ph + 14);
    d.box(M, y, W - 2 * M, ph, i ? SURFACE : NAVY);
    d.text(String(i + 1), M + 28, y + 76, { size: 46, font: d.bold, color: i ? INK : WHITE });
    d.text(p.title, M + 84, y + 54, { size: 22, font: d.bold, color: i ? INK : WHITE, max: W - 2 * M - 110 });
    d.text(p.text, M + 84, y + 80, { size: 15, color: i ? MUTED : PALE, max: W - 2 * M - 110 });
  });
  return enregistrerPdf(d.doc);
}

/** Plan d'action affiché à l'écran et dans le PDF. */
export const actionPlan = (quizDays: string | null): string[] => [
  "Brief de 5 minutes avant chaque service",
  quizDays ? `QCM de vente : ${quizDays}` : "QCM de vente chaque semaine",
  "Point chaque lundi : le réalisé face au cumul visé",
  "Deux jours sous l'objectif : on revoit le planning",
];

/** Plan du mois, 6 pages (5 en version équipe, sans la page des heures et du budget). */
export async function planPdf(
  o: ObjectiveMonth,
  guide: { steps: readonly SalesStep[]; quizDays: string | null },
  team: boolean,
): Promise<Uint8Array> {
  const title = `Objectif ${ofMonth(o.month)} ${o.month.slice(0, 4)}`;
  const d = await Deck.open(
    `${title} · ${o.establishment}`,
    `${o.establishment} · ${title}, montants TTC${demo(o.source.isDemo)}`,
    o,
  );
  const g = o.goal;
  const perDay = divide(g?.ttc ?? null, o.openDays);
  const coversDay = g?.covers && o.openDays ? Math.ceil(g.covers / o.openDays) : null;
  d.cover({
    place: o.establishment,
    kicker: `${team ? "Réunion d'équipe" : "Réunion managers"} · Plan du mois · Montants TTC`,
    title,
    big: g ? euros(g.ttc) : "À fixer",
    sub: g
      ? `${euros(perDay)} par jour ouvert · ${coversDay === null ? "couverts : donnée manquante" : `${couverts(coversDay)}`} · couvert moyen ${g.average === null ? ": donnée manquante" : cents(g.average)}`
      : "Tapez l'objectif du mois dans Administratif › Objectif.",
    last: team
      ? ""
      : o.maxPct === null
        ? "Masse salariale : pas de maximum fixé"
        : `Masse salariale : ${percent(o.maxPct)} des ventes HT au maximum`,
    quote: "« Les grandes choses ne sont jamais faites par une seule personne. Elles sont faites par une équipe. »",
    by: "Steve Jobs",
  });

  d.slide(1, "Deux leviers pour tenir l'objectif");
  const half = (W - 2 * M - 20) / 2;
  [
    {
      kicker: "Plus de clients",
      value: coversDay === null ? "Donnée manquante" : `${couverts(coversDay)} par jour`,
      sub: g?.covers ? `${whole(g.covers)} sur le mois` : "Aucun couvert connu dans les ventes importées",
      list: ["Carte bien visible dehors", "Accueil en 30 secondes", "Réservations confirmées la veille"],
    },
    {
      kicker: "Un meilleur panier",
      value: g?.average ? `${cents(g.average)} par couvert` : "Donnée manquante",
      sub: o.previousAverage
        ? `${cents(o.previousAverage)} en ${monthName(shiftMonth(o.month, -1))}`
        : "Mois d'avant : donnée manquante",
      list: ["Une entrée à partager", "Un verre conseillé avec le plat", "Un café gourmand à chaque table"],
    },
  ].forEach((c, i) => {
    const x = M + i * (half + 20);
    d.box(x, 92, half, 318, SURFACE);
    d.text(c.kicker, x + 24, 128, { size: 16, color: MUTED });
    d.text(c.value, x + 24, 172, { size: 32, font: d.bold, max: half - 48 });
    d.text(c.sub, x + 24, 198, { size: 14, color: MUTED, max: half - 48 });
    d.line(x + 24, x + half - 24, 224);
    c.list.forEach((t, j) => {
      d.box(x + 24, 256 + j * 44 - 8, 8, 8, UP);
      d.text(t, x + 44, 256 + j * 44, { size: 17, max: half - 70 });
    });
  });
  if (g?.covers && g.average) {
    d.box(M, 426, W - 2 * M, 58, NAVY);
    d.text(`${couverts(g.covers)} à ${cents(g.average)} : l'objectif est fait.`, M + 24, 462, {
      size: 21,
      font: d.bold,
      color: WHITE,
    });
  }

  d.slide(2, "Les jours et les heures qui comptent");
  const span = weekLabel(o.week[0]!.date, o.week[o.week.length - 1]!.date);
  d.text(`Objectif par jour, semaine ${span}`, M, 104, { size: 14, color: MUTED });
  d.bars(
    o.week.map((x) => ({
      label: WEEKDAYS_SHORT[isoWeekday(x.date) - 1]!,
      value: len(x.goal),
      text: x.closed ? "Fermé" : euros(x.goal),
    })),
    M,
    112,
    380,
    370,
    44,
  );
  const gx = 470,
    cell = (W - M - gx - 76) / 7;
  d.text("Ventes visées par créneau (€)", gx, 104, { size: 14, color: MUTED });
  if (o.slots) {
    const biggest = Math.max(1, ...o.slots.flatMap((c) => (c ?? []).map(Number)));
    o.week.forEach((x, i) =>
      d.text(WEEKDAYS_SHORT[isoWeekday(x.date) - 1]!, gx + 76 + cell * (i + 0.5), 134, {
        size: 12,
        color: MUTED,
        align: "center",
      }),
    );
    SLOTS.forEach((s, r) => {
      const y = 144 + r * 66;
      d.text(s, gx, y + 36, { size: 13 });
      o.slots!.forEach((c, i) => {
        const v = c?.[r];
        const [fill, ink] = HEAT[v ? heatLevel(Number(v), biggest) : 0]!;
        d.box(gx + 76 + cell * i + 2, y, cell - 4, 62, hex(fill));
        d.text(v ? euros(v).replace(/.€$/, "") : "–", gx + 76 + cell * (i + 0.5), y + 36, {
          size: 13,
          font: d.bold,
          color: ink,
          align: "center",
          max: cell - 8,
        });
      });
    });
    d.para("Calculé avec l'heure des tickets des 8 semaines d'avant.", gx, 436, W - M - gx, { size: 13, color: MUTED });
  } else d.para(NO_SLOTS, gx, 140, W - M - gx, { size: 15 });

  d.slide(3, `${monthName(o.month).replace(/^./, (c) => c.toUpperCase())}, semaine par semaine`);
  d.table(
    [
      { label: "Semaine", w: 130 },
      { label: "Objectif", w: 130, right: true },
      { label: "Cumul visé", w: 130, right: true },
      { label: "Part", w: 90, right: true },
      { label: "À prévoir", w: W - 2 * M - 480 },
    ],
    o.weeks.map((w) => [
      rangeLabel(w.from, w.to),
      w.goal === null ? "À fixer" : euros(w.goal),
      w.cumulated === null ? "" : euros(w.cumulated),
      w.cumulated === null || !g ? "" : percent(shareOf(w.cumulated, g.ttc), 0),
      notesText(w.notes),
    ]),
    M,
    104,
    w6(o.weeks.length),
  );
  d.banner("Chaque lundi : le réalisé face au cumul visé, puis on ajuste le planning.", 444);

  let n = 4;
  if (!team) {
    d.slide(n++, "Le bon nombre d'heures");
    const missing = "Donnée manquante";
    const cards: Kpi[] = [
      {
        label: "Budget personnel",
        value: o.monthHours ? (o.wages ? euros(o.monthHours.budget) : "Réservé à la direction") : missing,
        sub:
          o.maxPct === null
            ? "Fixez la masse salariale max dans RH › Objectifs"
            : `${percent(o.maxPct)} des ventes HT du mois`,
      },
      {
        label: "Heures au maximum",
        value: o.monthHours?.hours == null ? missing : `${whole(o.monthHours.hours)} h`,
        sub: o.hourly ? `à ${cents(o.hourly)} de l'heure chargée` : "Contrats et charges patronales",
      },
      {
        label: "Repère",
        value: cents(divide(o.monthHours?.salesHt ?? null, o.monthHours?.hours ?? null)),
        sub: "de ventes HT par heure travaillée",
      },
    ];
    cards.forEach((k, i) => d.kpi(M + i * (third + 14), 92, third, 112, k));
    d.table(
      [
        { label: "Par jour", w: 162 },
        ...o.weekHours.map((x) => ({
          label: WEEKDAYS_SHORT[isoWeekday(x.date) - 1]!,
          w: (W - 2 * M - 162) / 7,
          right: true,
        })),
      ],
      [
        [
          "Ventes HT visées",
          ...o.weekHours.map((x) => (x.closed ? "Fermé" : x.salesHt === null ? "–" : euros(x.salesHt))),
        ],
        ...(o.wages
          ? [["Budget personnel", ...o.weekHours.map((x) => (x.closed || x.budget === null ? "–" : euros(x.budget)))]]
          : []),
        ["Heures max", ...o.weekHours.map((x) => (x.closed || x.hours === null ? "–" : `${x.hours} h`))],
      ],
      M,
      244,
      48,
      o.wages ? 2 : 1,
    );
    if (o.maxPct)
      d.banner(
        `À surveiller : si un jour fait 20 % de ventes en moins avec le même planning, la masse salariale passe de ${percent(o.maxPct)} à ${percent(divide(o.maxPct, "0.8"))}.`,
        444,
      );
  }

  d.slide(n, "Ce qu'on dit, ce qu'on fait");
  const phrases = guide.steps.filter((s) => s.phrase).slice(0, 5);
  d.text("Les phrases qui vendent", M, 108, { size: 17, font: d.bold });
  phrases.forEach((s, i) => {
    d.text(s.title, M, 142 + i * 68, { size: 13, color: MUTED, max: 460 });
    // Deux lignes au plus : une troisième toucherait le titre de l'étape suivante.
    const said = `« ${s.phrase} »`;
    let size = 16;
    while (size > 10 && wrap(d.clean(said), d.ital, size, 460).length > 2) size -= 0.5;
    d.para(said, M, 163 + i * 68, 460, { size, font: d.ital, color: hex("#0c3974") });
  });
  if (!phrases.length)
    d.para("Donnée manquante : aucune étape de vente n'a de phrase à dire.", M, 142, 460, { size: 13, color: MUTED });
  d.box(540, 92, W - M - 540, 392, NAVY);
  d.text("Le plan d'action", 566, 130, { size: 17, font: d.bold, color: WHITE });
  [...actionPlan(guide.quizDays), "Objectif du jour annoncé à l'équipe"].forEach((t, i) => {
    d.disc(i + 1, 580, 176 + i * 62, 14, WHITE, NAVY);
    d.para(t, 606, 181 + i * 62, W - M - 630, { size: 15, color: WHITE });
  });
  return enregistrerPdf(d.doc);
}
const third = (W - 2 * M - 28) / 3;
const w6 = (n: number) => Math.min(62, 320 / n);
/** « jeu. 24 : Réveillon de Noël · Vacances de Noël ». */
export function notesText(notes: readonly WeekNote[]) {
  const day = (iso: string) => `${WEEKDAYS_SHORT[isoWeekday(iso) - 1]!}. ${Number(iso.slice(8))}`;
  // Trois notes au plus : une fermeture passe avant le reste, elle ne disparaît jamais derrière un événement.
  const kept = new Set([...notes].sort((a, b) => Number(b.label === CLOSED) - Number(a.label === CLOSED)).slice(0, 3));
  return (
    notes
      .filter((x) => kept.has(x))
      .map((x) =>
        !x.date
          ? x.label
          : `${day(x.date)}${x.to && x.to !== x.date ? ` au ${day(x.to).toLocaleLowerCase("fr")}` : ""} : ${x.label}`,
      )
      .join(" · ") || "Rien de particulier"
  );
}

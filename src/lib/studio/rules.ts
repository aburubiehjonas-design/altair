/**
 * Studio de visuels : modèles, formats, contenus et mise en page.
 * La mise en page est une fonction pure qui produit une liste d'opérations de dessin (rectangles, textes, images, étoiles) :
 * le navigateur les peint sur un <canvas> puis exporte un PNG. Aucun service externe, rien n'est publié par ALTAIR.
 * Les prix sont des chaînes décimales formatées par `Money` (jamais de flottant).
 */
import { deNom } from "@/lib/format/lieu";
import { Money, formatEUR } from "@/lib/finance/money";
import { connu } from "@/lib/format/dictionnaire";

/* ──────────────── Modèles et formats ──────────────── */

export const STUDIO_TEMPLATES = [
  { code: "menu_du_jour", label: "Menu du jour", hint: "Entrée, plat, dessert et formules du jour." },
  { code: "plat", label: "Plat à la une", hint: "Un plat avec sa photo, sa description et son prix." },
  { code: "evenement", label: "Événement", hint: "Soirée, concert, menu de fête, fermeture exceptionnelle." },
  { code: "avis", label: "Avis client", hint: "Un bel avis Google, Tripadvisor ou TheFork mis en valeur." },
] as const;
export type StudioTemplate = (typeof STUDIO_TEMPLATES)[number]["code"];
export const isTemplate = (c: unknown): c is StudioTemplate => STUDIO_TEMPLATES.some((t) => t.code === c);

/** Tailles recommandées par Instagram et Facebook (pixels). */
export const STUDIO_FORMATS = [
  { code: "carre", label: "Instagram carré", w: 1080, h: 1080 },
  { code: "portrait", label: "Instagram portrait", w: 1080, h: 1350 },
  { code: "story", label: "Story Instagram ou Facebook", w: 1080, h: 1920 },
  { code: "facebook", label: "Publication Facebook (paysage)", w: 1200, h: 630 },
] as const;
export type StudioFormat = (typeof STUDIO_FORMATS)[number]["code"];
export const isFormat = (c: unknown): c is StudioFormat => STUDIO_FORMATS.some((f) => f.code === c);
export const formatOf = (c: string) => STUDIO_FORMATS.find((f) => f.code === c) ?? STUDIO_FORMATS[0];

export const STUDIO_FONTS = {
  classique: {
    label: "Classique (serif)",
    title: "Georgia, 'Times New Roman', serif",
    body: "Georgia, 'Times New Roman', serif",
  },
  moderne: {
    label: "Moderne (sans serif)",
    title: "'Helvetica Neue', Helvetica, Arial, sans-serif",
    body: "'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  elegant: {
    label: "Élégant (Didot)",
    title: "Didot, 'Bodoni 72', 'Bodoni MT', Georgia, serif",
    body: "'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
} as const;
export type StudioFont = keyof typeof STUDIO_FONTS;
export const isFont = (c: unknown): c is StudioFont => typeof c === "string" && connu(STUDIO_FONTS, c);

export type Brand = {
  name: string;
  handle: string | null;
  contact: string | null;
  background: string;
  primary: string;
  text: string;
  font: StudioFont;
  hasLogo: boolean;
};
export const DEFAULT_BRAND_COLORS = { background: "#1f2a24", primary: "#d9a441", text: "#fbf7ee" } as const;
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
/** Luminance relative (WCAG 2.1). */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
/** Texte lisible posé sur une couleur (pastille de prix, bouton). */
export const readableOn = (hex: string) =>
  contrastRatio(hex, "#111111") >= contrastRatio(hex, "#ffffff") ? "#111111" : "#ffffff";
/** Couleur avec transparence, au format CSS. */
export function alpha(hex: string, a: number): string {
  const [r, g, b] = channels(hex).map((c) => Math.round(c * 255));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/* ──────────────── Contenus ──────────────── */

/** Affichage d'un prix sur un visuel : « 14,50 € », « 18 € » pour un prix rond. */
export function formatPrice(v: string | null | undefined): string | null {
  if (!v) return null;
  return formatEUR(Money.of(v)).replace(/,00(\s€)$/u, "$1");
}

export type MenuContent = {
  heading: string | null;
  date: string | null;
  items: { label: string | null; name: string | null; description: string | null; price: string | null }[];
  offers: { label: string | null; price: string | null }[];
  note: string | null;
};
export type PlatContent = {
  name: string | null;
  description: string | null;
  price: string | null;
  badge: string | null;
};
export type EventContent = {
  title: string | null;
  when: string | null;
  description: string | null;
  cta: string | null;
};
export type ReviewContent = { text: string | null; author: string | null; rating: number; source: string | null };
export type StudioContent =
  | { template: "menu_du_jour"; data: MenuContent }
  | { template: "plat"; data: PlatContent }
  | { template: "evenement"; data: EventContent }
  | { template: "avis"; data: ReviewContent };

/** Ce qu'il manque pour publier : un visuel incomplet ne s'exporte pas (jamais de « 0 » ni de texte inventé). */
export function missingFields(c: StudioContent, hasPhoto: boolean): string[] {
  const m: string[] = [];
  switch (c.template) {
    case "menu_du_jour":
      if (!c.data.items.some((i) => i.name)) m.push("au moins un plat");
      c.data.items.forEach((i, n) => {
        if (!i.name && (i.label || i.price)) m.push(`le nom de la ligne ${n + 1}`);
      });
      c.data.offers.forEach((o, n) => {
        if (!o.label) m.push(`le nom de la formule ${n + 1}`);
        if (!o.price) m.push(`le prix de la formule ${n + 1}`);
      });
      break;
    case "plat":
      if (!c.data.name) m.push("le nom du plat");
      if (!hasPhoto && !c.data.description) m.push("une photo ou une description");
      break;
    case "evenement":
      if (!c.data.title) m.push("le titre");
      if (!c.data.when) m.push("la date et l'heure");
      break;
    case "avis":
      if (!c.data.text) m.push("le texte de l'avis");
      break;
  }
  return m;
}

/** Titre de la liste des visuels. */
export function visualTitle(c: StudioContent): string {
  const t = (() => {
    switch (c.template) {
      case "menu_du_jour":
        return [c.data.heading ?? "Menu du jour", c.data.date].filter(Boolean).join(" · ");
      case "plat":
        return c.data.name ?? "Plat";
      case "evenement":
        return c.data.title ?? "Événement";
      case "avis":
        return `Avis ${c.data.rating} ★${c.data.author ? ` ${deNom(shortAuthor(c.data.author) ?? "")}` : ""}`;
    }
  })();
  return t.slice(0, 120);
}

/** « Marie Dupont » devient « Marie D. » : on ne publie pas le nom complet d'un client. */
export function shortAuthor(a: string | null | undefined): string | null {
  const parts = (a ?? "")
    .trim()
    .split(/\s+/)
    .filter((w) => /^\p{L}/u.test(w));
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0]!;
  return `${parts[0]} ${parts[parts.length - 1]![0]!.toUpperCase()}.`;
}

/* ──────────────── Mise en page ──────────────── */

export type DrawOp =
  | {
      k: "rect";
      x: number;
      y: number;
      w: number;
      h: number;
      fill: string;
      r?: number;
      stroke?: string;
      lineWidth?: number;
    }
  | { k: "gradient"; x: number; y: number; w: number; h: number; from: string; to: string }
  | {
      k: "image";
      src: "photo" | "logo";
      x: number;
      y: number;
      w: number;
      h: number;
      fit: "cover" | "contain";
      r?: number;
    }
  | {
      k: "text";
      x: number;
      y: number;
      text: string;
      font: string;
      color: string;
      align: "left" | "center" | "right";
      baseline?: "alphabetic" | "middle" | "top";
    }
  | { k: "line"; x1: number; y1: number; x2: number; y2: number; color: string; width: number }
  | { k: "star"; cx: number; cy: number; r: number; fill: string };

/** Largeur d'un texte dans une police CSS donnée (fournie par le canvas, ou approchée dans les tests). */
export type Measure = (text: string, font: string) => number;

export const fontCss = (family: string, size: number, opts: { weight?: number; italic?: boolean } = {}) =>
  `${opts.italic ? "italic " : ""}${opts.weight ?? 400} ${Math.round(size)}px ${family}`;

/** Coupe un texte en lignes qui tiennent dans `maxW` ; au-delà de `maxLines`, la dernière ligne se termine par « … ». */
export function wrapText(
  text: string,
  maxW: number,
  font: string,
  measure: Measure,
  maxLines = Infinity,
): { lines: string[]; truncated: boolean } {
  const out: string[] = [];
  let truncated = false;
  for (const para of text.split(/\n/)) {
    const words = para.split(/[ \t]+/).filter(Boolean); // espaces insécables gardés : « 19,50 € » ne se coupe pas
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (measure(next, font) <= maxW || !cur) cur = next;
      else {
        out.push(cur);
        cur = w;
      }
    }
    if (cur || !words.length) out.push(cur);
  }
  // Mot isolé trop long : on le coupe au caractère.
  const lines = out.flatMap((l) => {
    if (measure(l, font) <= maxW) return [l];
    const parts: string[] = [];
    let cur = "";
    for (const ch of l) {
      if (measure(cur + ch, font) > maxW && cur) {
        parts.push(cur);
        cur = ch;
      } else cur += ch;
    }
    return [...parts, cur];
  });
  if (lines.length > maxLines) {
    truncated = true;
    lines.length = maxLines;
    let last = lines[maxLines - 1]!;
    while (last && measure(`${last}…`, font) > maxW) last = last.slice(0, -1).trimEnd();
    lines[maxLines - 1] = `${last}…`;
  }
  return { lines, truncated };
}

/** Plus grande taille (entre max et min) pour que le texte tienne en `maxLines` lignes. */
export function fitText(
  text: string,
  maxW: number,
  family: string,
  measure: Measure,
  o: { max: number; min: number; maxLines: number; weight?: number; italic?: boolean },
) {
  for (let size = o.max; size >= o.min; size -= Math.max(1, Math.round(o.max / 40))) {
    const font = fontCss(family, size, o);
    const w = wrapText(text, maxW, font, measure, o.maxLines);
    if (!w.truncated) return { size, font, lines: w.lines };
  }
  const font = fontCss(family, o.min, o);
  return { size: o.min, font, lines: wrapText(text, maxW, font, measure, o.maxLines).lines };
}

export type Layout = { width: number; height: number; ops: DrawOp[]; overflow: boolean };

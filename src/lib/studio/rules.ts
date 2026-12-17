/**
 * Studio de visuels : modèles, formats, contenus et mise en page.
 * La mise en page est une fonction pure qui produit une liste d'opérations de dessin (rectangles, textes, images, étoiles) :
 * le navigateur les peint sur un <canvas> puis exporte un PNG. Aucun service externe, rien n'est publié par ALTAIR.
 * Les prix sont des chaînes décimales formatées par `Money` (jamais de flottant).
 */
import { z } from "zod";
import { Money, formatEUR } from "@/lib/finance/money";

/* ──────────────── Modèles et formats ──────────────── */

export const STUDIO_TEMPLATES = [
  { code: "menu_du_jour", label: "Menu du jour", hint: "Entrée, plat, dessert et formules du jour." },
  { code: "plat", label: "Plat à la une", hint: "Un plat avec sa photo, sa description et son prix." },
  { code: "evenement", label: "Événement", hint: "Soirée, concert, menu de fête, fermeture exceptionnelle." },
  { code: "avis", label: "Avis client", hint: "Un bel avis Google, Tripadvisor ou TheFork mis en valeur." },
] as const;
export type StudioTemplate = (typeof STUDIO_TEMPLATES)[number]["code"];
export const isTemplate = (c: unknown): c is StudioTemplate => STUDIO_TEMPLATES.some((t) => t.code === c);
export const templateLabel = (c: string) => STUDIO_TEMPLATES.find((t) => t.code === c)?.label ?? c;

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
export const isFont = (c: unknown): c is StudioFont => typeof c === "string" && c in STUDIO_FONTS;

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

/* ──────────────── Couleurs ──────────────── */

export const isHexColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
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

const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Texte trop long (${max} caractères au plus)`)
    .optional()
    .nullable()
    .transform((v) => v || null);
/** Prix saisi « 12,50 » ou « 12.50 » : chaîne décimale positive, jamais de flottant. */
export const priceField = z
  .string()
  .trim()
  .max(12)
  .optional()
  .nullable()
  .transform((v) => (v ? v.replace(/\s|€/g, "").replace(",", ".") : null))
  .refine((v) => v === null || /^\d{1,6}(\.\d{1,2})?$/.test(v), "Prix invalide (ex. 14,50)");

/** Affichage d'un prix sur un visuel : « 14,50 € », « 18 € » pour un prix rond. */
export function formatPrice(v: string | null | undefined): string | null {
  if (!v) return null;
  return formatEUR(Money.of(v)).replace(/,00(\s€)$/u, "$1");
}

export const menuSchema = z.object({
  heading: line(40),
  date: line(60),
  items: z
    .array(z.object({ label: line(30), name: line(80), description: line(140), price: priceField }))
    .max(8, "8 lignes au plus")
    .default([]),
  offers: z
    .array(z.object({ label: line(50), price: priceField }))
    .max(3, "3 formules au plus")
    .default([]),
  note: line(140),
});
export const platSchema = z.object({ name: line(80), description: line(240), price: priceField, badge: line(30) });
export const eventSchema = z.object({ title: line(80), when: line(80), description: line(300), cta: line(80) });
export const reviewSchema = z.object({
  text: line(600),
  author: line(60),
  rating: z
    .union([z.number(), z.string()])
    .transform(Number)
    .refine((n) => Number.isInteger(n) && n >= 1 && n <= 5, "Note invalide")
    .default(5),
  source: line(40),
});

export type MenuContent = z.output<typeof menuSchema>;
export type PlatContent = z.output<typeof platSchema>;
export type EventContent = z.output<typeof eventSchema>;
export type ReviewContent = z.output<typeof reviewSchema>;
export type StudioContent =
  | { template: "menu_du_jour"; data: MenuContent }
  | { template: "plat"; data: PlatContent }
  | { template: "evenement"; data: EventContent }
  | { template: "avis"; data: ReviewContent };

const SCHEMAS = { menu_du_jour: menuSchema, plat: platSchema, evenement: eventSchema, avis: reviewSchema } as const;

/** Contenu validé ; les lignes de menu entièrement vides sont retirées. */
export function parseContent(template: StudioTemplate, raw: unknown): StudioContent {
  const data = SCHEMAS[template].parse(raw ?? {});
  if (template === "menu_du_jour") {
    const m = data as MenuContent;
    return {
      template,
      data: {
        ...m,
        items: m.items.filter((i) => i.name || i.label || i.price),
        offers: m.offers.filter((o) => o.label || o.price),
      },
    };
  }
  return { template, data } as StudioContent;
}

export function emptyContent(template: StudioTemplate): StudioContent {
  switch (template) {
    case "menu_du_jour":
      return {
        template,
        data: {
          heading: "Menu du jour",
          date: null,
          items: [
            { label: "Entrée", name: null, description: null, price: null },
            { label: "Plat", name: null, description: null, price: null },
            { label: "Dessert", name: null, description: null, price: null },
          ],
          offers: [],
          note: null,
        },
      };
    case "plat":
      return { template, data: { name: null, description: null, price: null, badge: "Suggestion du chef" } };
    case "evenement":
      return { template, data: { title: null, when: null, description: null, cta: "Réservez votre table" } };
    case "avis":
      return { template, data: { text: null, author: null, rating: 5, source: "Google" } };
  }
}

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
        return `Avis ${c.data.rating} ★${c.data.author ? ` de ${shortAuthor(c.data.author)}` : ""}`;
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

const tag = (s: string) =>
  `#${s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]/g, "")}`;

/** Légende proposée pour la publication (modifiable) ; brouillon pour le futur module Réseaux sociaux. */
export function suggestCaption(c: StudioContent, brand: Pick<Brand, "name" | "handle" | "contact">): string {
  const city = tag(brand.name);
  const end = [brand.contact, brand.handle ? `@${brand.handle.replace(/^@/, "")}` : null].filter(Boolean).join(" · ");
  const body = (() => {
    switch (c.template) {
      case "menu_du_jour": {
        const lines = c.data.items
          .filter((i) => i.name)
          .map((i) => `${i.label ? `${i.label} : ` : ""}${i.name}${i.price ? ` (${formatPrice(i.price)})` : ""}`);
        const offers = c.data.offers
          .filter((o) => o.label && o.price)
          .map((o) => `${o.label} : ${formatPrice(o.price)}`);
        return [
          `${c.data.heading ?? "Menu du jour"}${c.data.date ? `, ${c.data.date}` : ""} 🍽️`,
          "",
          ...lines,
          ...(offers.length ? ["", ...offers] : []),
          c.data.note ? `\n${c.data.note}` : "",
          "",
          `${city} #menudujour #restaurant`,
        ].join("\n");
      }
      case "plat":
        return [
          `${c.data.badge ? `${c.data.badge} : ` : ""}${c.data.name ?? ""}${c.data.price ? ` (${formatPrice(c.data.price)})` : ""}`,
          c.data.description ?? "",
          "",
          `${city} #faitmaison #restaurant`,
        ]
          .filter((x, i) => i !== 1 || x)
          .join("\n");
      case "evenement":
        return [
          `📅 ${c.data.title ?? ""}`,
          c.data.when ?? "",
          "",
          c.data.description ?? "",
          c.data.cta ? `\n${c.data.cta}` : "",
          "",
          `${city} #evenement #restaurant`,
        ].join("\n");
      case "avis":
        return [
          `Merci${c.data.author ? ` ${shortAuthor(c.data.author)}` : ""} pour ce bel avis ${"⭐".repeat(c.data.rating)}`,
          "",
          c.data.text ? `« ${c.data.text} »` : "",
          "",
          `${city} #avisclient #merci`,
        ].join("\n");
    }
  })();
  return `${body.replace(/\n{3,}/g, "\n\n").trim()}${end ? `\n\n${end}` : ""}`.slice(0, 2200);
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
export const approxMeasure: Measure = (text, font) =>
  text.length * Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 16) * 0.52;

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

export type LayoutInput = {
  content: StudioContent;
  format: StudioFormat;
  brand: Brand;
  hasPhoto: boolean;
  measure: Measure;
};
export type Layout = { width: number; height: number; ops: DrawOp[]; overflow: boolean };

/** Calcule tout le dessin d'un visuel. Les champs vides laissent place à un texte d'exemple pâle (aperçu seulement). */
export function layoutVisual({ content, format, brand, hasPhoto, measure }: LayoutInput): Layout {
  const { w: W, h: H } = formatOf(format);
  const ops: DrawOp[] = [];
  const f = STUDIO_FONTS[brand.font] ?? STUDIO_FONTS.classique;
  // unité : 1 px sur un carré 1080 ; textes agrandis sur les formats hauts, vus en plein écran sur téléphone.
  const u = (Math.min(W, H) / 1080) * (format === "story" ? 1.25 : format === "portrait" ? 1.08 : 1);
  const pad = Math.round((format === "facebook" ? 44 : 64) * u * (format === "story" ? 1.1 : 1));
  const landscape = W > H;
  const ghost = alpha(brand.text, 0.35);
  let overflow = false;
  const text = (
    x: number,
    y: number,
    s: string,
    font: string,
    color: string,
    align: "left" | "center" | "right" = "center",
  ) => ops.push({ k: "text", x, y, text: s, font, color, align });
  const block = (
    lines: string[],
    x: number,
    y: number,
    size: number,
    font: string,
    color: string,
    align: "left" | "center" | "right" = "center",
    lh = 1.22,
  ) => {
    lines.forEach((l, i) => text(x, y + size + i * size * lh, l, font, color, align));
    return y + (lines.length ? size + (lines.length - 1) * size * lh : 0);
  };

  ops.push({ k: "rect", x: 0, y: 0, w: W, h: H, fill: brand.background });

  // Pied : nom de l'établissement, compte Instagram ou contact.
  const footerSize = Math.round(26 * u);
  const footer = [brand.handle ? `@${brand.handle.replace(/^@/, "")}` : null, brand.contact]
    .filter(Boolean)
    .join("   ·   ");
  const footerY = H - pad;
  // En-tête : logo, ou nom de l'établissement.
  const headerH = brand.hasLogo ? Math.round(110 * u) : Math.round(40 * u);

  const drawHeader = (x: number, w: number, y: number, color = brand.primary) => {
    if (brand.hasLogo)
      ops.push({ k: "image", src: "logo", x: x + w / 2 - headerH, y, w: headerH * 2, h: headerH, fit: "contain" });
    else
      text(
        x + w / 2,
        y + Math.round(32 * u),
        brand.name.toUpperCase(),
        fontCss(f.body, 28 * u, { weight: 600 }),
        color,
      );
    return y + headerH;
  };
  const drawFooter = (x: number, w: number, color = brand.text) => {
    if (!footer) return footerY;
    text(x + w / 2, footerY, footer, fontCss(f.body, footerSize), alpha(color, 0.8));
    return footerY - footerSize - Math.round(16 * u);
  };
  const frame = () =>
    ops.push({
      k: "rect",
      x: pad / 2,
      y: pad / 2,
      w: W - pad,
      h: H - pad,
      fill: "transparent",
      stroke: alpha(brand.primary, 0.7),
      lineWidth: Math.max(2, Math.round(3 * u)),
    });

  switch (content.template) {
    case "plat": {
      const d = content.data;
      const price = formatPrice(d.price);
      if (hasPhoto) {
        const photo = landscape
          ? { x: 0, y: 0, w: Math.round(W * 0.5), h: H }
          : { x: 0, y: 0, w: W, h: Math.round(H * (format === "story" ? 0.56 : 0.6)) };
        ops.push({ k: "image", src: "photo", ...photo, fit: "cover" });
        const area = landscape
          ? { x: photo.w + pad, y: pad, w: W - photo.w - pad * 2 }
          : { x: pad, y: photo.h + Math.round(44 * u), w: W - pad * 2 };
        if (d.badge) {
          const bs = Math.round(26 * u),
            bf = fontCss(f.body, bs, { weight: 700 }),
            bw = measure(d.badge.toUpperCase(), bf) + bs * 1.6;
          const bx = landscape ? Math.round(pad * 0.6) : pad,
            by = landscape ? Math.round(pad * 0.6) : photo.h - bs * 2.4 - Math.round(24 * u);
          ops.push({ k: "rect", x: bx, y: by, w: bw, h: bs * 2.2, fill: brand.primary, r: bs * 1.1 });
          text(bx + bw / 2, by + bs * 1.45, d.badge.toUpperCase(), bf, readableOn(brand.primary));
        }
        const bottom = drawFooter(area.x, area.w);
        const cx = area.x + area.w / 2;
        const t = fitText(d.name ?? "Nom du plat", area.w, f.title, measure, {
          max: Math.round((landscape ? 64 : 76) * u),
          min: Math.round(36 * u),
          maxLines: 2,
          weight: 700,
        });
        let y = block(t.lines, cx, area.y, t.size, t.font, d.name ? brand.text : ghost);
        const descSize = Math.round((landscape ? 28 : 32) * u);
        const room = bottom - y - (price ? 110 * u : 30 * u);
        const maxLines = Math.max(1, Math.floor(room / (descSize * 1.3)));
        if (d.description) {
          const dw = wrapText(d.description, area.w, fontCss(f.body, descSize), measure, Math.min(maxLines, 4));
          overflow ||= dw.truncated;
          y = block(
            dw.lines,
            cx,
            y + Math.round(18 * u),
            descSize,
            fontCss(f.body, descSize),
            alpha(brand.text, 0.85),
            "center",
            1.3,
          );
        }
        if (price)
          text(
            cx,
            Math.min(bottom - 10 * u, y + Math.round(90 * u)),
            price,
            fontCss(f.title, 60 * u, { weight: 700 }),
            brand.primary,
          );
      } else {
        frame();
        let y = drawHeader(0, W, pad + Math.round(24 * u));
        const bottom = drawFooter(0, W) - Math.round(30 * u);
        if (d.badge) {
          y += Math.round(60 * u);
          text(W / 2, y, d.badge.toUpperCase(), fontCss(f.body, 30 * u, { weight: 700 }), brand.primary);
        }
        const t = fitText(d.name ?? "Nom du plat", W - pad * 3, f.title, measure, {
          max: Math.round(110 * u),
          min: Math.round(48 * u),
          maxLines: 3,
          weight: 700,
        });
        const descSize = Math.round(36 * u);
        const desc = d.description
          ? wrapText(d.description, W - pad * 3, fontCss(f.body, descSize), measure, 6)
          : { lines: [], truncated: false };
        overflow ||= desc.truncated;
        const blockH =
          t.size * (1 + (t.lines.length - 1) * 1.22) +
          (desc.lines.length ? 40 * u + descSize * (1 + (desc.lines.length - 1) * 1.3) : 0) +
          (price ? 140 * u : 0);
        y = Math.max(y + 40 * u, (y + bottom) / 2 - blockH / 2);
        y = block(t.lines, W / 2, y, t.size, t.font, d.name ? brand.text : ghost);
        ops.push({
          k: "line",
          x1: W / 2 - 60 * u,
          y1: y + 34 * u,
          x2: W / 2 + 60 * u,
          y2: y + 34 * u,
          color: brand.primary,
          width: Math.max(2, 4 * u),
        });
        if (desc.lines.length)
          y = block(
            desc.lines,
            W / 2,
            y + 50 * u,
            descSize,
            fontCss(f.body, descSize),
            alpha(brand.text, 0.85),
            "center",
            1.3,
          );
        if (price) text(W / 2, y + 120 * u, price, fontCss(f.title, 72 * u, { weight: 700 }), brand.primary);
      }
      break;
    }

    case "menu_du_jour": {
      const d = content.data;
      frame();
      let y = drawHeader(0, W, pad + Math.round(20 * u));
      const bottom = drawFooter(0, W) - Math.round(20 * u);
      const inner = W - pad * (landscape ? 4 : 3);
      const left = (W - inner) / 2,
        right = left + inner;
      const items = d.items.length ? d.items : [{ label: "Plat", name: null, description: null, price: null }];
      // On réduit l'échelle jusqu'à ce que tout tienne entre l'en-tête et le pied.
      let s = landscape ? 0.8 : 1;
      const measureH = (k: number) => {
        let h = 100 * u * k + (d.date ? 46 * u * k : 0) + 40 * u * k;
        for (const it of items)
          h += (it.label ? 34 * u * k : 0) + 50 * u * k + (it.description ? 34 * u * k : 0) + 34 * u * k;
        if (d.offers.length) h += 30 * u * k + d.offers.length * 62 * u * k;
        if (d.note) h += 60 * u * k;
        return h;
      };
      while (s > 0.45 && measureH(s) > bottom - y - 30 * u) s -= 0.05;
      overflow ||= measureH(s) > bottom - y - 30 * u;
      y += Math.max(20 * u, (bottom - y - measureH(s)) / 2);
      y = block(
        [d.heading ?? "Menu du jour"],
        W / 2,
        y,
        92 * u * s,
        fontCss(f.title, 92 * u * s, { weight: 700 }),
        brand.text,
      );
      if (d.date)
        y = block(
          [d.date],
          W / 2,
          y + 14 * u * s,
          32 * u * s,
          fontCss(f.body, 32 * u * s, { italic: true }),
          brand.primary,
        );
      y += 40 * u * s;
      for (const it of items) {
        if (it.label)
          y = block(
            [it.label.toUpperCase()],
            W / 2,
            y,
            24 * u * s,
            fontCss(f.body, 24 * u * s, { weight: 700 }),
            brand.primary,
          );
        const nameSize = 42 * u * s,
          nf = fontCss(f.title, nameSize, { weight: 600 });
        const price = formatPrice(it.price);
        const priceW = price ? measure(price, fontCss(f.title, nameSize, { weight: 700 })) + 30 * u : 0;
        const nw = wrapText(it.name ?? "Nom du plat", inner - priceW * 2, nf, measure, 1);
        overflow ||= nw.truncated;
        y = block(nw.lines, W / 2, y + 6 * u * s, nameSize, nf, it.name ? brand.text : ghost);
        if (price) text(right, y, price, fontCss(f.title, nameSize * 0.85, { weight: 700 }), brand.primary, "right");
        if (it.description) {
          const ds = 28 * u * s,
            df = fontCss(f.body, ds, { italic: true });
          const dw = wrapText(it.description, inner - priceW * 2, df, measure, 1);
          overflow ||= dw.truncated;
          y = block(dw.lines, W / 2, y + 6 * u * s, ds, df, alpha(brand.text, 0.75));
        }
        y += 34 * u * s;
      }
      if (d.offers.length) {
        y += 10 * u * s;
        ops.push({
          k: "line",
          x1: left + inner * 0.3,
          y1: y,
          x2: right - inner * 0.3,
          y2: y,
          color: alpha(brand.primary, 0.8),
          width: Math.max(2, 3 * u),
        });
        y += 20 * u * s;
        for (const o of d.offers) {
          const os = 36 * u * s;
          y = block(
            [`${o.label ?? "Formule"}  ·  ${formatPrice(o.price) ?? "Prix"}`],
            W / 2,
            y + 10 * u * s,
            os,
            fontCss(f.title, os, { weight: 700 }),
            o.label && o.price ? brand.text : ghost,
          );
          y += 16 * u * s;
        }
      }
      if (d.note) {
        const ns = 26 * u * s,
          nf = fontCss(f.body, ns, { italic: true });
        const nw = wrapText(d.note, inner, nf, measure, 2);
        block(nw.lines, W / 2, y + 24 * u * s, ns, nf, alpha(brand.text, 0.7));
      }
      break;
    }

    case "evenement": {
      const d = content.data;
      if (hasPhoto) {
        ops.push({ k: "image", src: "photo", x: 0, y: 0, w: W, h: H, fit: "cover" });
        ops.push({
          k: "gradient",
          x: 0,
          y: 0,
          w: W,
          h: H,
          from: alpha(brand.background, 0.25),
          to: alpha(brand.background, 0.92),
        });
      } else frame();
      drawHeader(0, W, pad + Math.round(20 * u));
      const bottom = drawFooter(0, W) - Math.round(30 * u);
      const inner = W - pad * (landscape ? 4 : 2.6);
      const t = fitText(d.title ?? "Titre de l'événement", inner, f.title, measure, {
        max: Math.round((landscape ? 90 : 120) * u),
        min: Math.round(48 * u),
        maxLines: 3,
        weight: 700,
      });
      const whenSize = Math.round(42 * u),
        descSize = Math.round(32 * u);
      const desc = d.description
        ? wrapText(d.description, inner, fontCss(f.body, descSize), measure, landscape ? 2 : format === "story" ? 8 : 4)
        : { lines: [], truncated: false };
      overflow ||= desc.truncated;
      const ctaSize = Math.round(30 * u);
      const blockH =
        t.size * (1 + (t.lines.length - 1) * 1.15) +
        30 * u +
        whenSize +
        (desc.lines.length ? 40 * u + descSize * (1 + (desc.lines.length - 1) * 1.3) : 0) +
        (d.cta ? 60 * u + ctaSize * 2.4 : 0);
      let y =
        hasPhoto && !landscape
          ? Math.max(H * 0.35, bottom - blockH)
          : Math.max(pad + headerH + 30 * u, (pad + headerH + bottom) / 2 - blockH / 2);
      y = block(t.lines, W / 2, y, t.size, t.font, d.title ? brand.text : ghost, "center", 1.15);
      y = block(
        [d.when ?? "Date et heure"],
        W / 2,
        y + 30 * u,
        whenSize,
        fontCss(f.body, whenSize, { weight: 700 }),
        d.when ? brand.primary : ghost,
      );
      if (desc.lines.length)
        y = block(
          desc.lines,
          W / 2,
          y + 40 * u,
          descSize,
          fontCss(f.body, descSize),
          alpha(brand.text, 0.88),
          "center",
          1.3,
        );
      if (d.cta) {
        const cf = fontCss(f.body, ctaSize, { weight: 700 }),
          cw = Math.min(inner, measure(d.cta, cf) + ctaSize * 2.4),
          ch = ctaSize * 2.4;
        const cy = y + 60 * u;
        ops.push({ k: "rect", x: W / 2 - cw / 2, y: cy, w: cw, h: ch, fill: brand.primary, r: ch / 2 });
        text(W / 2, cy + ch / 2 + ctaSize * 0.36, d.cta, cf, readableOn(brand.primary));
      }
      break;
    }

    case "avis": {
      const d = content.data;
      frame();
      drawHeader(0, W, pad + Math.round(20 * u));
      const bottom = drawFooter(0, W) - Math.round(30 * u);
      const inner = W - pad * (landscape ? 5 : 3);
      const top = pad + headerH + 40 * u;
      const qs = Math.round((landscape ? 150 : 220) * u);
      const avail = bottom - top - qs * 0.55 - 60 * u - 120 * u;
      const maxLines = Math.max(2, Math.floor(avail / (40 * u * 1.3)));
      const t = fitText(`${d.text ?? "Texte de l'avis client"}`, inner, f.title, measure, {
        max: Math.round((landscape ? 44 : 58) * u),
        min: Math.round(26 * u),
        maxLines,
        italic: true,
      });
      overflow ||= wrapText(d.text ?? "", inner, t.font, measure, maxLines).truncated;
      const blockH = qs * 0.55 + 60 * u + t.size * (1 + (t.lines.length - 1) * 1.3) + 60 * u + 60 * u;
      let y = Math.max(top, (top + bottom) / 2 - blockH / 2);
      text(W / 2, y + qs * 0.7, "“", fontCss(f.title, qs, { weight: 700 }), brand.primary);
      y += qs * 0.55;
      const sr = 26 * u;
      for (let i = 0; i < 5; i++)
        ops.push({
          k: "star",
          cx: W / 2 + (i - 2) * sr * 2.5,
          cy: y + sr,
          r: sr,
          fill: i < d.rating ? brand.primary : alpha(brand.text, 0.2),
        });
      y += sr * 2 + 40 * u;
      y = block(t.lines, W / 2, y, t.size, t.font, d.text ? brand.text : ghost, "center", 1.3);
      const who = [shortAuthor(d.author), d.source ? `avis ${d.source}` : null].filter(Boolean).join(", ");
      if (who) text(W / 2, y + 70 * u, `— ${who}`, fontCss(f.body, 30 * u, { weight: 600 }), alpha(brand.text, 0.8));
      break;
    }
  }
  return { width: W, height: H, ops, overflow };
}

/** Nom du fichier PNG exporté : « menu-du-jour-carre-2026-11-29.png ». */
export function exportFileName(c: StudioContent, format: StudioFormat, day: string): string {
  const base =
    visualTitle(c)
      .replace(/œ/g, "oe")
      .replace(/Œ/g, "OE")
      .replace(/æ/g, "ae")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 50) || "visuel";
  return `${base}-${format}-${day}.png`;
}

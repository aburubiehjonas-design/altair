/** Visuel du studio : mesures, fond, en-tête et pied communs aux quatre modèles (voir `mise-en-page.ts`). */
import {
  alpha,
  fontCss,
  formatOf,
  STUDIO_FONTS,
  type Brand,
  type DrawOp,
  type Measure,
  type StudioContent,
  type StudioFormat,
} from "./rules";

export type LayoutInput = {
  content: StudioContent;
  format: StudioFormat;
  brand: Brand;
  hasPhoto: boolean;
  measure: Measure;
};

/** Mesures, couleurs et gestes de dessin ; chaque geste ajoute ses opérations à `ops`. */
export type Toile = ReturnType<typeof preparerToile>;

export function preparerToile({ format, brand, hasPhoto, measure }: Omit<LayoutInput, "content">) {
  const { w: W, h: H } = formatOf(format);
  const ops: DrawOp[] = [];
  const f = STUDIO_FONTS[brand.font] ?? STUDIO_FONTS.classique;
  // unité : 1 px sur un carré 1080 ; textes agrandis sur les formats hauts, vus en plein écran sur téléphone.
  const u = (Math.min(W, H) / 1080) * (format === "story" ? 1.25 : format === "portrait" ? 1.08 : 1);
  const pad = Math.round((format === "facebook" ? 44 : 64) * u * (format === "story" ? 1.1 : 1));
  const landscape = W > H;
  const ghost = alpha(brand.text, 0.35);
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
  return {
    ops,
    W,
    H,
    f,
    u,
    pad,
    landscape,
    ghost,
    headerH,
    text,
    block,
    frame,
    drawHeader,
    drawFooter,
    brand,
    format,
    hasPhoto,
    measure,
  };
}

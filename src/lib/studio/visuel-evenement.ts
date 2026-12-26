/** Visuel « Événement ». */
import { alpha, fitText, fontCss, readableOn, wrapText, type EventContent } from "./rules";
import type { Toile } from "./toile";

/** Vrai si un texte a dû être coupé. */
export function dessinerEvenement(d: EventContent, toile: Toile): boolean {
  const {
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
  } = toile;
  let overflow = false;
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
  return overflow;
}

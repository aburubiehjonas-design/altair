/** Visuel « Plat à la une ». */
import { alpha, fitText, fontCss, formatPrice, readableOn, wrapText, type PlatContent } from "./rules";
import type { Toile } from "./toile";

/** Vrai si un texte a dû être coupé. */
export function dessinerPlat(d: PlatContent, toile: Toile): boolean {
  return toile.hasPhoto ? platAvecPhoto(d, toile) : platSansPhoto(d, toile);
}

/** Photo en haut (ou à gauche en paysage), textes à côté. */
function platAvecPhoto(d: PlatContent, toile: Toile): boolean {
  const { ops, W, H, f, u, pad, landscape, ghost, text, block, drawFooter, brand, format, measure } = toile;
  let overflow = false;
  const price = formatPrice(d.price);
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
  return overflow;
}

/** Textes seuls, centrés dans un cadre. */
function platSansPhoto(d: PlatContent, toile: Toile): boolean {
  const { ops, W, f, u, pad, ghost, text, block, frame, drawHeader, drawFooter, brand, measure } = toile;
  let overflow = false;
  const price = formatPrice(d.price);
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
  return overflow;
}

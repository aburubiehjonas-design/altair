/** Visuel « Menu du jour ». */
import { alpha, fontCss, formatPrice, wrapText, type MenuContent } from "./rules";
import type { Toile } from "./toile";

/** Vrai si un texte a dû être coupé. */
export function dessinerMenu(d: MenuContent, toile: Toile): boolean {
  const { ops, W, f, u, pad, landscape, ghost, text, block, frame, drawHeader, drawFooter, brand, measure } = toile;
  let overflow = false;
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
  return overflow;
}

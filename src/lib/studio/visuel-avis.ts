/** Visuel « Avis client ». */
import { alpha, fitText, fontCss, shortAuthor, wrapText, type ReviewContent } from "./rules";
import type { Toile } from "./toile";

/** Vrai si un texte a dû être coupé. */
export function dessinerAvis(d: ReviewContent, toile: Toile): boolean {
  const { ops, W, f, u, pad, landscape, ghost, headerH, text, block, frame, drawHeader, drawFooter, brand, measure } =
    toile;
  let overflow = false;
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
  return overflow;
}

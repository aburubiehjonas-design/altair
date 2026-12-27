/** Tableau d'un document PDF : en-tête répété, lignes hautes coupées d'une page à l'autre. */
import "@/lib/documents/pdf-rapide";
import { rgb, type PDFFont } from "pdf-lib";
import type { Bloc } from "@/lib/documents/pdf-blocs";
import { A4, M, type Feuille } from "@/lib/documents/pdf-feuille";

export async function tracerTableau(feuille: Feuille, b: Bloc<"table">) {
  const { pen, reg, bold, width, souffler, nouvellePage, ensure, wrap } = feuille;
  const size = b.size ?? 7.5,
    lh = size * 1.3,
    pad = 3;
  const total = b.columns.reduce((a, c) => a + c.width, 0);
  const xs: number[] = [];
  let acc = M.left;
  const ws = b.columns.map((c) => {
    xs.push(acc);
    const w = (c.width / total) * width;
    acc += w;
    return w;
  });
  const row = (cells: string[], font: PDFFont, shade: boolean) => {
    const wrapped = b.columns.map((_, i) => wrap(cells[i] ?? "", font, size, ws[i]! - pad * 2));
    const h = Math.max(1, ...wrapped.map((l) => l.length)) * lh + pad * 2;
    return { wrapped, h, font, shade };
  };
  const paint = (r: ReturnType<typeof row>) => {
    if (r.shade)
      feuille.page.drawRectangle({ x: M.left, y: feuille.y - r.h, width, height: r.h, color: rgb(0.93, 0.93, 0.95) });
    r.wrapped.forEach((lines, i) =>
      lines.forEach((l, k) => {
        const x = b.columns[i]!.align === "right" ? xs[i]! + ws[i]! - pad - pen.width(l, r.font, size) : xs[i]! + pad;
        pen.draw(feuille.page, l, {
          x,
          y: feuille.y - pad - size - k * lh + 1,
          size,
          font: r.font,
          color: rgb(0.08, 0.08, 0.1),
        });
      }),
    );
    feuille.y -= r.h;
    feuille.page.drawLine({
      start: { x: M.left, y: feuille.y },
      end: { x: M.left + width, y: feuille.y },
      thickness: 0.4,
      color: rgb(0.8, 0.8, 0.84),
    });
  };
  const head = row(
    b.columns.map((c) => c.label),
    bold,
    true,
  );
  // L'en-tête ne reste jamais seul en bas de page : la première ligne le suit, entière ou coupée (C06-120).
  const first = b.rows[0] ? row(b.rows[0], reg, false).h : 0;
  ensure(head.h + Math.min(Math.max(first, lh * 2), lh * 5 + pad * 2));
  paint(head);
  for (const [n, cells] of b.rows.entries()) {
    await souffler();
    const r = row(cells, reg, false);
    const nextPage = () => {
      nouvellePage();
      paint(head);
    };
    const tall = r.h > A4.h - M.top - M.bottom - head.h;
    if (!tall && (n > 0 || feuille.y - r.h >= M.bottom)) {
      if (feuille.y - r.h < M.bottom) nextPage();
      paint(r);
      continue;
    }
    // Ligne plus haute qu'une page (80 extincteurs notés un par ligne) : elle continue page suivante. Avant, la fin
    // était tracée sous le bas du papier et manquait au registre, sans un mot (C06-119).
    const count = Math.max(...r.wrapped.map((l) => l.length));
    for (let from = 0; from < count;) {
      let fits = Math.floor((feuille.y - M.bottom - pad * 2) / lh);
      if (fits < Math.min(5, count - from)) {
        nextPage();
        fits = Math.floor((feuille.y - M.bottom - pad * 2) / lh);
      }
      const part = Math.min(fits, count - from);
      paint({ ...r, wrapped: r.wrapped.map((l) => l.slice(from, from + part)), h: part * lh + pad * 2 });
      from += part;
    }
  }
  feuille.y -= 8;
}

/** Images d'un document PDF : QR code à scanner, photos et cachet de vérification. */
import "@/lib/documents/pdf-rapide";
import { rgb } from "pdf-lib";
import { logged } from "@/lib/fallback";
import type { Bloc } from "@/lib/documents/pdf-blocs";
import { M, type Feuille } from "@/lib/documents/pdf-feuille";

export async function tracerQr(feuille: Feuille, b: Bloc<"qr">) {
  const { doc, width, ensure } = feuille;
  ensure(b.side + 12);
  const qr = await doc.embedPng(b.png);
  feuille.page.drawImage(qr, {
    x: M.left + (width - b.side) / 2,
    y: feuille.y - b.side,
    width: b.side,
    height: b.side,
  });
  feuille.y -= b.side + 12;
}

export async function tracerPhotos(feuille: Feuille, b: Bloc<"photos">) {
  const { doc, width, ensure } = feuille;
  const gap = 12,
    boxW = (width - gap) / 2,
    boxH = 200;
  const images = (
    await Promise.all(b.jpegs.map((j) => doc.embedJpg(j).catch(logged("photo absente du PDF", null))))
  ).filter((x) => x !== null);
  for (let k = 0; k < images.length; k += 2) {
    const pair = images.slice(k, k + 2).map((img) => {
      const f = Math.min(boxW / img.width, boxH / img.height, 1);
      return { img, w: img.width * f, h: img.height * f };
    });
    const h = Math.max(...pair.map((p) => p.h));
    ensure(h + gap);
    pair.forEach((p, n) =>
      feuille.page.drawImage(p.img, { x: M.left + n * (boxW + gap), y: feuille.y - p.h, width: p.w, height: p.h }),
    );
    feuille.y -= h + gap;
  }
}

export async function tracerCachet(feuille: Feuille, b: Bloc<"seal">) {
  const { doc, pen, reg, bold, width, ensure, wrap } = feuille;
  const side = 78,
    pad = 8,
    textX = M.left + side + pad * 2,
    textW = width - side - pad * 3;
  const lines = b.lines.flatMap((t, i) =>
    wrap(t, i === 0 ? bold : reg, 8.5, textW).map((l) => ({ l, f: i === 0 ? bold : reg })),
  );
  const h = Math.max(side, lines.length * 12) + pad * 2;
  ensure(h + 6);
  feuille.page.drawRectangle({
    x: M.left,
    y: feuille.y - h,
    width,
    height: h,
    borderColor: rgb(0.6, 0.62, 0.68),
    borderWidth: 0.8,
  });
  const img = await doc.embedPng(b.qr);
  feuille.page.drawImage(img, { x: M.left + pad, y: feuille.y - pad - side, width: side, height: side });
  lines.forEach(({ l, f }, i) =>
    pen.draw(feuille.page, l, {
      x: textX,
      y: feuille.y - pad - 9 - i * 12,
      size: 8.5,
      font: f,
      color: rgb(0.08, 0.08, 0.1),
    }),
  );
  feuille.y -= h + 8;
}

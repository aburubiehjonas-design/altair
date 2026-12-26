/** Bloc de signatures d'un document PDF : noms, signatures tracées, dates et tampon de la société. */
import "@/lib/documents/pdf-rapide";
import { rgb } from "pdf-lib";
import { embedPngSafe } from "@/lib/images/safe-image";
import { logged } from "@/lib/fallback";
import type { Bloc, Offset } from "@/lib/documents/pdf-blocs";
import { M, type Feuille } from "@/lib/documents/pdf-feuille";

const clampOff = (v: number | undefined, max: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(-max, Math.min(max, Math.round(v))) : 0;

export async function tracerSignatures(feuille: Feuille, b: Bloc<"signatures">) {
  const { doc, pen, reg, bold, clean, width, ensure, wrap } = feuille;
  const colW = width / 2 - 10;
  const police = (i: number) => (i === 0 ? bold : reg);
  const lignes = (items: string[]) => items.reduce((n, t, i) => n + wrap(t, police(i), 10, colW).length, 0);
  // Hauteur réelle du bloc : un nom ou un titre sur deux lignes envoyait la date de signature et le tampon sur le pied de
  // page et les paraphes (C12-154). Le bloc peut descendre 20 points dans la marge, au-dessus du pied de page.
  const image = b.leftImage || b.rightImage;
  const dessous = b.leftStamp || b.rightStamp || (image && (b.leftCaption || b.rightCaption)) ? 56 : image ? 46 : 40;
  ensure(Math.max(image ? 150 : 110, 26 + 14 * Math.max(lignes(b.left), lignes(b.right)) + dessous - 20));
  feuille.y -= 16;
  const top = feuille.y;
  const column = (items: string[], x: number) => {
    let cy = top - 10;
    items.forEach((t, i) => {
      for (const l of wrap(t, police(i), 10, colW)) {
        pen.draw(feuille.page, l, { x, y: cy, size: 10, font: police(i) });
        cy -= 14;
      }
    });
    return cy;
  };
  const lb = column(b.left, M.left),
    rb = column(b.right, M.left + width / 2 + 10);
  const off = (o?: Offset) => ({ dx: clampOff(o?.dx, 120), dy: clampOff(o?.dy, 40) });
  const stamp = async (png: Uint8Array | null | undefined, x: number, bottom: number, caption?: string, o?: Offset) => {
    if (!png) return;
    const img = await embedPngSafe(doc, png).catch(logged("signature absente du PDF", null));
    if (!img) return;
    const scale = Math.min(150 / img.width, 50 / img.height, 1);
    const { dx, dy } = off(o);
    feuille.page.drawImage(img, {
      x: x + dx,
      y: bottom - 52 + (50 - img.height * scale) / 2 + dy,
      width: img.width * scale,
      height: img.height * scale,
    });
    if (caption)
      pen.draw(feuille.page, clean(caption), { x, y: bottom - 62, size: 8, font: reg, color: rgb(0.35, 0.35, 0.4) });
  };
  // Tampon de la société : à droite de la signature par défaut, déplaçable.
  const seal = async (
    s: { bytes: Uint8Array; mime: string } | null | undefined,
    x: number,
    bottom: number,
    o?: Offset,
  ) => {
    if (!s) return;
    const img = await (s.mime === "image/jpeg" ? doc.embedJpg(s.bytes) : embedPngSafe(doc, s.bytes)).catch(
      logged("tampon absent du PDF", null),
    );
    if (!img) return;
    const scale = Math.min(110 / img.width, 60 / img.height, 1);
    const { dx, dy } = off(o);
    feuille.page.drawImage(img, {
      x: x + 120 + dx,
      y: bottom - 62 + dy,
      width: img.width * scale,
      height: img.height * scale,
      opacity: 0.9,
    });
  };
  await stamp(b.leftImage, M.left, lb + 6, b.leftCaption, b.leftOffset);
  await stamp(b.rightImage, M.left + width / 2 + 10, rb + 6, b.rightCaption, b.rightOffset);
  await seal(b.leftStamp, M.left, lb + 6, b.leftStampOffset);
  await seal(b.rightStamp, M.left + width / 2 + 10 - 120 + (colW - 110), rb + 6, b.rightStampOffset);
  feuille.y =
    Math.min(lb, rb) -
    ((b.leftImage && b.leftCaption) || (b.rightImage && b.rightCaption) || b.leftStamp || b.rightStamp ? 72 : 60);
}

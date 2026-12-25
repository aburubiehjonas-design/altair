/**
 * AltairPDF, « Rendre un scan cherchable » : texte invisible d'une page posée de travers, ou photographiée déformée. Tesseract a lu l'image redressée ;
 * chaque mot est reposé sur sa place dans la page d'origine, mais à l'horizontale : les lecteurs de PDF coupent un mot dont les
 * lettres montent, et la recherche ne le trouverait plus.
 */
import { PDFName, type PDFDocument } from "pdf-lib";
import { bent, type Bend } from "./flatten";
import { straightSize } from "./skew";
import { pageContentBytes } from "./page-objects";

const NUM = String.raw`(-?[\d.]+)`;
/** Ce que Tesseract écrit : repère d'une ligne, corps, puis pour chaque mot décalage, étirement et lettres (4 chiffres chacune). */
const TOKEN = new RegExp(
  [
    [NUM, NUM, NUM, NUM, NUM, NUM, "Tm"].join(" "),
    `(/\\S+) ${NUM} Tf`,
    `${NUM} ${NUM} Td`,
    `${NUM} Tz`,
    String.raw`\[ <([0-9A-Fa-f]+)> \] TJ`,
  ].join("|"),
  "g",
);

/** Texte de Tesseract (page redressée de `tilt`, de `w` sur `h`) → texte de la page d'origine, de `to.w` sur `to.h`. Règle pure. */
export function settleWords(
  content: string,
  { w, h }: { w: number; h: number },
  to: { w: number; h: number },
  tilt: number,
  bend: Bend | null = null,
): string {
  const [cos, sin] = [Math.cos((tilt * Math.PI) / 180), Math.sin((tilt * Math.PI) / 180)];
  let [a, b, c, d, x, y] = [1, 0, 0, 1, 0, 0];
  let [font, size, stretch] = ["", 0, 100];
  const out: string[] = [];
  for (const m of content.matchAll(TOKEN)) {
    const n = m.map(Number);
    if (m[1] !== undefined) [a, b, c, d, x, y] = [n[1]!, n[2]!, n[3]!, n[4]!, n[5]!, n[6]!];
    else if (m[7] !== undefined) [font, size] = [m[7], n[8]!];
    else if (m[9] !== undefined) [x, y] = [x + n[9]! * a + n[10]! * c, y + n[9]! * b + n[10]! * d];
    else if (m[11] !== undefined) stretch = n[11]!;
    else {
      // Milieu du mot sans son espace finale : une lettre fait la moitié du corps, avant étirement.
      const letters = m[12]!.replace(/(?:0020)+$/, "").length / 4;
      const [half, up] = [(letters * size * stretch) / 400, size * 0.3];
      const [mx, my] = [x + half * a + up * c, y + half * b + up * d];
      const [dx, dy] = [mx - w / 2, (bend ? h * (1 - bent(bend, mx / w, 1 - my / h)) : my) - h / 2];
      const [px, py] = [to.w / 2 + dx * cos + dy * sin, to.h / 2 - dx * sin + dy * cos];
      // Ligne à peine montante selon Tesseract : même écrite d'un trait, elle serait coupée au milieu d'un mot.
      const level = Math.abs(b) < 0.1 * Math.abs(a);
      const flat: [number, number, number, number] = level ? [Math.hypot(a, b), 0, 0, Math.hypot(c, d)] : [a, b, c, d];
      const [ox, oy] = [px - half * flat[0] - up * flat[2], py - half * flat[1] - up * flat[3]];
      const at = [...flat, ox, oy].map((v) => v.toFixed(3)).join(" ");
      out.push(`BT 3 Tr ${at} Tm ${font} ${size} Tf ${stretch} Tz [ <${m[12]}> ] TJ ET`);
    }
  }
  return out.join("\n");
}

/** Remet la couche de texte d'une page penchée aux dimensions et aux places de la page d'origine. */
export function settleLayer(layer: PDFDocument, index: number, tilt: number, bend: Bend | null = null) {
  const page = layer.getPage(index);
  const [from, to] = [page.getSize(), straightSize(page.getWidth(), page.getHeight(), tilt)];
  const text = Buffer.from(pageContentBytes(page)).toString("latin1");
  const moved = settleWords(text, { w: from.width, h: from.height }, to, tilt, bend);
  const { context } = layer;
  page.node.set(PDFName.of("Contents"), context.register(context.flateStream(Buffer.from(moved, "latin1"))));
  page.setMediaBox(0, 0, to.w, to.h);
}

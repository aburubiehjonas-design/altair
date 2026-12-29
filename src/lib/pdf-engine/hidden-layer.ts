/**
 * AltairPDF (chantier 20, tour 85) : scans rendus cherchables. Le texte lu par OCR y est posé sur l'image sans être dessiné
 * (« 3 Tr »). LibreOffice l'écrit en noir par-dessus : chaque mot paraissait deux fois dans Word et PowerPoint. Ces pages sont
 * repérées ici, et traitées comme des scans. Serveur seulement.
 */
import { readFile } from "node:fs/promises";
import { PDFDict, PDFName, PDFStream, type PDFDocument, type PDFPage } from "pdf-lib";
import { openPdf } from "./open-pdf";
import { blockContent, pageContentBytes } from "./page-objects";
import { operators } from "./page-operators";

const N = PDFName.of;
/** Blocs réutilisables ouverts par page, et profondeur suivie : une vraie couche de texte tient dans un seul. */
const MOST_BLOCKS = 40;
const DEEPEST = 3;

export interface TextSeen {
  hidden: number;
  shown: number;
  images: number;
}

/** Longueur de texte écrite sans être dessinée, et dessinée, dans un contenu. `named` : bloc ou image appelé par son nom. */
export function countText(
  content: Uint8Array,
  named: (name: string, mode: number) => TextSeen | null,
  mode = 0,
): TextSeen {
  const seen: TextSeen = { hidden: 0, shown: 0, images: 0 };
  const stack: number[] = [];
  for (const o of operators(content)) {
    if (o.name === "q") stack.push(mode);
    else if (o.name === "Q") mode = stack.pop() ?? mode;
    else if (o.name === "Tr") mode = Number(o.args.at(-1)?.s) || 0;
    else if (["Tj", "TJ", "'", '"'].includes(o.name)) seen[mode === 3 ? "hidden" : "shown"] += o.end - o.start;
    else if (o.name === "Do") {
      const inside = named(o.args.at(-1)?.s.slice(1) ?? "", mode);
      if (!inside) continue;
      seen.hidden += inside.hidden;
      seen.shown += inside.shown;
      seen.images += inside.images;
    }
  }
  return seen;
}

function textOf(page: PDFPage): TextSeen {
  let blocks = 0;
  const reader = (from: PDFDict | undefined, depth: number) => (name: string, mode: number) => {
    const list = from?.lookup(N("XObject"));
    const o = list instanceof PDFDict ? list.lookup(N(name)) : undefined;
    if (!(o instanceof PDFStream)) return null;
    if (o.dict.get(N("Subtype")) === N("Image")) return { hidden: 0, shown: 0, images: 1 };
    if (depth >= DEEPEST || ++blocks > MOST_BLOCKS) return null;
    const own = o.dict.lookup(N("Resources"));
    return countText(blockContent(o), reader(own instanceof PDFDict ? own : from, depth + 1), mode);
  };
  return countText(pageContentBytes(page), reader(page.node.Resources(), 0));
}

/** Une image, et surtout du texte non dessiné. Un numéro de page tamponné sur le scan n'y change rien. Règle pure. */
export const isSearchableScan = (t: TextSeen) => t.images > 0 && t.hidden > 0 && t.hidden > t.shown;

/** Numéros des pages scannées qui portent une couche de texte invisible. */
export async function searchableScans(path: string): Promise<Set<number>> {
  const doc: PDFDocument = await openPdf(await readFile(path), { updateMetadata: false });
  const found = new Set<number>();
  for (const [i, page] of doc.getPages().entries()) {
    if (isSearchableScan(textOf(page))) found.add(i + 1);
    // Les autres demandes sont servies entre deux pages.
    if (i % 5 === 4) await new Promise((go) => setImmediate(go));
  }
  return found;
}

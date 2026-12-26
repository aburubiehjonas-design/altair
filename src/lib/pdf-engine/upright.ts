/**
 * AltairPDF : pages dont le texte est couché ou à l'envers, remises droites avant d'en lire les lignes (chantier 20, tour 10).
 * Une page scannée à plat ou tournée par erreur donnait un Excel et un Word illisibles. Serveur seulement.
 */
import { join } from "node:path";
import { runEngine } from "./exec";
import { pageByPage } from "./page-by-page";
import type { PlacedWord } from "./rows";
import { parseLayout } from "./word-layout";

/** Quart de tour à donner à la page pour que son texte se lise ; 0 si la plupart de ses lignes sont déjà droites. Règle pure. */
export function turnOf(lines: PlacedWord[][]): 0 | 90 | 180 | 270 {
  const votes = { 0: 0, 90: 0, 180: 0, 270: 0 };
  for (const line of lines) {
    const [a, b] = [line[0]!, line.at(-1)!];
    if (a === b) continue;
    const dx = (b.x0 + b.x1 - a.x0 - a.x1) / 2;
    const dy = (b.y0 + b.y1 - a.y0 - a.y1) / 2;
    if (Math.abs(dx) >= Math.abs(dy)) votes[dx >= 0 ? 0 : 180] += line.length;
    // Le texte descend : la page a tourné d'un quart de tour vers la droite.
    else votes[dy > 0 ? 270 : 90] += line.length;
  }
  const best = ([0, 90, 180, 270] as const).reduce((m, t) => (votes[t] > votes[m] ? t : m), 0 as 0 | 90 | 180 | 270);
  return best;
}

/** Texte et mise en page du document, pages remises droites. `path` est inchangé si aucune n'est à tourner. */
export async function uprightText(dir: string, path: string) {
  const read = async (file: string) => {
    const r = await runEngine("pdftotext", ["-q", "-bbox-layout", "-enc", "UTF-8", file, "-"], {
      cwd: dir,
      maxOutputBytes: 512 * 1024 * 1024,
    });
    return pageByPage(r.stdout.toString("utf8"), parseLayout);
  };
  const pages = await read(path);
  const turns = pages.map((p) => turnOf(p.blocks.flat()));
  const rotations = ([90, 180, 270] as const).flatMap((t) => {
    const list = turns.flatMap((x, i) => (x === t ? [i + 1] : []));
    return list.length ? [`--rotate=+${t}:${list.join(",")}`] : [];
  });
  if (!rotations.length) return { path, pages, turned: 0 };
  const out = join(dir, "pages-droites.pdf");
  const r = await runEngine("qpdf", [path, ...rotations, out], { cwd: dir });
  if (r.code !== 0 && r.code !== 3) return { path, pages, turned: 0 };
  return { path: out, pages: await read(out), turned: turns.filter(Boolean).length };
}

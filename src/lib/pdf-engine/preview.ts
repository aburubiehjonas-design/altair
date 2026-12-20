/**
 * ALTAÏR PDF : miniatures des pages pour l'ordre par glisser-déposer (v0.664). Serveur seulement.
 * Rendu réel par Poppler (JPEG, 140 px de haut), 300 pages au plus ; rien n'est gardé sur le serveur.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PdfEngineError, oneJobAtATime, runEngine, withWorkDir } from "./exec";
import { RENDER_MAX_PAGES } from "./limits";
import { preparePdf, type InputFile } from "./prepare";

export interface PagePreview {
  pages: number;
  thumbs: string[];
  textPages: number[];
  passwordKind: string;
}

export async function previewPages(f: InputFile): Promise<PagePreview> {
  return oneJobAtATime(() =>
    withWorkDir(async (dir) => {
      const p = await preparePdf(dir, 0, f);
      if (p.info.pages > RENDER_MAX_PAGES)
        throw new PdfEngineError(
          `${p.info.pages} pages : miniatures affichées jusqu'à ${RENDER_MAX_PAGES} pages ; indiquez l'ordre à la main.`,
        );
      const r = await runEngine(
        "pdftoppm",
        ["-q", "-scale-to", "140", "-jpeg", "-jpegopt", "quality=70", p.path, join(dir, "m")],
        { cwd: dir },
      );
      if (r.code !== 0) throw new PdfEngineError("Les miniatures n'ont pas pu être affichées.");
      const width = String(p.info.pages).length;
      const thumbs: string[] = [];
      for (let i = 1; i <= p.info.pages; i++) {
        const name = join(dir, `m-${String(i).padStart(width, "0")}.jpg`);
        try {
          thumbs.push(`data:image/jpeg;base64,${(await readFile(name)).toString("base64")}`);
        } catch {
          thumbs.push("");
        }
      }
      return { pages: p.info.pages, thumbs, textPages: p.info.textPages, passwordKind: p.info.passwordKind };
    }),
  );
}

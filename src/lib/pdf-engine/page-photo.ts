/** Page d'un PDF en image JPEG, pour la montrer dans l'application (la vue web n'affiche pas un PDF). Serveur seulement. */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { oneJobAtATime, runEngine, withWorkDir } from "./exec";

/** Page `page` (à partir de 1), 1 800 points pour le grand côté ; null si elle n'existe pas ou ne peut être rendue. */
export async function pdfPagePhoto(pdf: Uint8Array, page: number): Promise<Uint8Array | null> {
  return oneJobAtATime(
    () =>
      withWorkDir(async (dir) => {
        const src = join(dir, "document.pdf");
        await writeFile(src, pdf);
        const n = String(page);
        const out = join(dir, "page");
        const args = ["-q", "-scale-to", "1800", "-jpeg", "-jpegopt", "quality=82", "-f", n, "-l", n, "-singlefile"];
        const r = await runEngine("pdftoppm", [...args, src, out], { cwd: dir });
        return r.code === 0 ? await readFile(`${out}.jpg`).catch(() => null) : null;
      }),
    "court",
  );
}

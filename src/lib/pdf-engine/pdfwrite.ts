/**
 * ALTAÏR PDF : un PDF réécrit par Ghostscript, relu signe par signe (chantier 20, tour 57). Serveur seulement.
 *
 * Le nouvel interpréteur de Ghostscript 10.00, la version du serveur, affiche certaines polices comme avant mais y note mal
 * les signes : « l’étude » se copie, se cherche et se convertit alors en « l9étude ». L'ancien les garde.
 */
import { rename } from "node:fs/promises";
import { logged } from "@/lib/fallback";
import { runEngine } from "./exec";
import { nameLetters } from "./named-letters";
import { signsChanged, type SignsChanged } from "./retention";

const BASE = ["-q", "-dSAFER", "-dNOPAUSE", "-dBATCH", "-sDEVICE=pdfwrite", "-dAutoRotatePages=/None"];

/** Texte tel que Poppler le lit ; null s'il ne sait pas lire ce fichier. */
export async function plainText(dir: string, path: string): Promise<string | null> {
  const r = await runEngine("pdftotext", ["-q", "-enc", "UTF-8", path, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  return r.code === 0 ? r.stdout.toString("utf8") : null;
}

/** Réécrit `src` dans `out`. Rend le code de Ghostscript et les signes qui, malgré tout, ne se copient plus tels quels. */
export async function pdfwrite(
  dir: string,
  args: string[],
  src: string,
  out: string,
): Promise<{ code: number; changed: SignsChanged }> {
  const write = (to: string, more: string[] = []) =>
    runEngine("gs", [...BASE, ...args, ...more, `-sOutputFile=${to}`, src], { cwd: dir });
  const { code } = await write(out);
  const before = code === 0 ? await plainText(dir, src) : null;
  if (before === null) return { code, changed: { count: 0, signs: [] } };
  const read = async (path: string) => signsChanged(before, (await plainText(dir, path)) ?? "");
  let changed = await read(out);
  if (changed.count) {
    const old = `${out}.ancien`;
    const again = (await write(old, ["-dNEWPDF=false"])).code === 0 ? await read(old) : changed;
    if (again.count < changed.count) {
      await rename(old, out);
      changed = again;
    }
  }
  // Lettres nommées pour les autres lecteurs, gardées seulement si Poppler lit toujours le même texte.
  const named = await nameLetters(dir, src, out).catch(logged("altair-pdf.lettres-nommees", null));
  const reread = named ? await read(named) : null;
  if (named && reread && reread.count <= changed.count) {
    await rename(named, out);
    changed = reread;
  }
  return { code, changed };
}

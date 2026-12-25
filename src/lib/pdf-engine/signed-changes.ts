/**
 * AltairPDF : ce qui a changé à l'affichage depuis chaque signature (tour 30). Serveur seulement.
 *
 * La version signée est toujours dans le fichier : ce sont ses premiers octets, jusqu'à la fin de la plage signée. Elle est
 * rendue par Poppler et comparée, point par point, au document reçu. Un second signataire ou un horodatage ne touche aucune
 * page ; une somme retouchée se voit et se situe.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runEngine } from "./exec";
import { passwordArgs, requiresPassword } from "./inspect";
import { renderPages, type Raster } from "./page-raster";
import type { SignedChanges } from "./signature-verdict";
import type { SignatureReport } from "./signatures";

const DPI = 60;
/** Pages rendues en tout, versions comprises. Au-delà, le résultat dit que les pages n'ont pas été comparées. */
const RENDERS_MAX = 400;

const same = (a: Raster | undefined, b: Raster | undefined) =>
  Boolean(a && b && a.width === b.width && a.height === b.height && Buffer.from(a.data).equals(b.data));

/** Pages différentes entre deux versions rendues, ajoutées comprises. Règle pure. */
export function changedPages(signed: Map<number, Raster>, now: Map<number, Raster>): number[] {
  return [...now.keys()].filter((n) => !same(signed.get(n), now.get(n))).sort((a, b) => a - b);
}

/** Copie lisible sans mot de passe, et son nombre de pages ; null si elle ne s'ouvre pas. */
async function readable(dir: string, path: string, password?: string | null) {
  let open = path;
  if (await requiresPassword(dir, path)) {
    open = `${path}.clair.pdf`;
    await runEngine("qpdf", [...(await passwordArgs(dir, password)), "--decrypt", path, open], { cwd: dir });
  }
  const r = await runEngine("qpdf", ["--show-npages", open], { cwd: dir });
  const pages = Number(r.stdout.toString("utf8").trim());
  return pages ? { path: open, pages } : null;
}

/** Complète chaque signature intacte qui ne couvre pas tout le fichier avec les pages changées depuis. */
export async function compareWithSigned(
  dir: string,
  bytes: Uint8Array,
  report: SignatureReport,
  password?: string | null,
): Promise<void> {
  const older = report.signatures.filter(
    (s) => s.signatureOk && s.digestOk !== false && !s.problem && !s.coversWholeDocument,
  );
  if (!older.length) return;
  const write = async (name: string, data: Uint8Array) => {
    const path = join(dir, name);
    await writeFile(path, data);
    return readable(dir, path, password);
  };
  const now = await write("recu.pdf", bytes);
  if (!now) return;
  let left = RENDERS_MAX - now.pages;
  const render = (path: string, pages: number, extra: string[] = []) =>
    renderPages(dir, path, [[1, pages]], DPI, false, extra);
  let last: Map<number, Raster> | null = null;
  for (const s of older) {
    const signed = await write(`signee-${s.index}.pdf`, bytes.subarray(0, bytes.length - s.bytesAfter));
    if (!signed || signed.pages > left) continue;
    left -= signed.pages;
    last ??= await render(now.path, now.pages);
    const before = await render(signed.path, signed.pages);
    // Une page que Poppler n'a pas rendue ne permet aucune conclusion.
    if (last.size !== now.pages || before.size !== signed.pages) continue;
    const changed = changedPages(before, last);
    const content: number[] = [];
    for (const n of changed) {
      // Sans les champs, notes et tampons : ce qui diffère encore est le contenu même de la page.
      const bare = await Promise.all(
        [signed, now].map((v) => (n > v.pages ? null : renderPages(dir, v.path, [[n, n]], DPI, false, NO_MARKS))),
      );
      if (!same(bare[0]?.get(n), bare[1]?.get(n))) content.push(n);
    }
    s.after = {
      content,
      marks: changed.filter((n) => !content.includes(n)),
      removed: Math.max(0, signed.pages - now.pages),
    } satisfies SignedChanges;
  }
}

const NO_MARKS = ["-hide-annotations"];

/**
 * AltairPDF : ce qui a changé à l'affichage depuis chaque signature (tour 30). Serveur seulement.
 *
 * La version signée est toujours dans le fichier : ce sont ses premiers octets, jusqu'à la fin de la plage signée. Elle est
 * rendue par Poppler et comparée, point par point, au document reçu. Un second signataire ou un horodatage ne touche aucune
 * page ; une somme retouchée se voit et se situe.
 */
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runEngine } from "./exec";
import { passwordArgs, requiresPassword } from "./inspect";
import { renderPages } from "./page-raster";
import { pageRuns } from "./qc";
import type { SignedChanges } from "./signature-verdict";
import type { SignatureReport } from "./signatures";

const DPI = 60;
/** Pages rendues en tout, versions comprises. Au-delà, le résultat dit que les pages n'ont pas été comparées. */
const RENDERS_MAX = 400;

/** Pages gardées en mémoire à la fois. */
const BATCH = 20;

/**
 * Empreinte de l'image de chaque page : deux versions se comparent sans garder leurs centaines d'images en mémoire (C13-118).
 * Une page que Poppler n'a pas rendue manque.
 */
async function pagePrints(dir: string, path: string, pages: number[], extra: string[] = []) {
  const out = new Map<number, string>();
  for (let at = 0; at < pages.length; at += BATCH) {
    const seen = await renderPages(dir, path, pageRuns(pages.slice(at, at + BATCH)), DPI, false, extra);
    for (const [n, { width, height, data }] of seen)
      out.set(n, `${width}x${height}:${createHash("sha256").update(data).digest("base64")}`);
  }
  return out;
}

/** Pages différentes entre deux versions, ajoutées comprises. Règle pure. */
export function changedPages(signed: Map<number, string>, now: Map<number, string>): number[] {
  return [...now].flatMap(([n, print]) => (signed.get(n) === print ? [] : [n])).sort((a, b) => a - b);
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
  const all = (pages: number) => Array.from({ length: pages }, (_, i) => i + 1);
  let last: Map<number, string> | null = null;
  for (const s of older) {
    const signed = await write(`signee-${s.index}.pdf`, bytes.subarray(0, bytes.length - s.bytesAfter));
    if (!signed || signed.pages > left) continue;
    left -= signed.pages;
    last ??= await pagePrints(dir, now.path, all(now.pages));
    const before = await pagePrints(dir, signed.path, all(signed.pages));
    // Une page que Poppler n'a pas rendue ne permet aucune conclusion.
    if (last.size !== now.pages || before.size !== signed.pages) continue;
    const changed = changedPages(before, last);
    // Sans les champs, notes et tampons : ce qui diffère encore est le contenu même de la page. Une page ajoutée en est un.
    const kept = changed.filter((n) => n <= signed.pages);
    const bare = await pagePrints(dir, signed.path, kept, NO_MARKS);
    const bareNow = await pagePrints(dir, now.path, kept, NO_MARKS);
    const content = changed.filter((n) => !bare.has(n) || bare.get(n) !== bareNow.get(n));
    s.after = {
      content,
      marks: changed.filter((n) => !content.includes(n)),
      removed: Math.max(0, signed.pages - now.pages),
    } satisfies SignedChanges;
  }
}

const NO_MARKS = ["-hide-annotations"];

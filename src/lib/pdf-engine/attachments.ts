/**
 * AltairPDF : fichiers joints d'un PDF, ceux du document et ceux posés sur une page (trombone). Serveur seulement.
 *
 * Chaque fichier est lu par qpdf d'après le numéro de son objet : le nom écrit dans le PDF ne sert ni à le retrouver, ni de
 * chemin (il peut contenir « ../ » ou des lettres qu'une commande ne transmet pas).
 */
import { readFile } from "node:fs/promises";
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFRef, PDFString } from "pdf-lib";
import { parseQpdfJson } from "./qpdf-json";
import { PdfEngineError, runEngine } from "./exec";
import { openPdf } from "./open-pdf";
import { tooManyAnnots } from "./stream-bytes";

export interface JoinedFile {
  name: string;
  /** Objet du contenu : « 9 0 R ». */
  object: string;
  /** Page où il est posé ; null s'il est joint au document entier. */
  page: number | null;
}

const text = (v: unknown) => (v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : null);

/** Fichiers posés sur les pages ; aucun si le document ne s'ouvre pas de cette façon. */
async function pinned(path: string): Promise<JoinedFile[]> {
  const doc = await openPdf(await readFile(path)).catch(() => null);
  // Une même liste de notes, posée sur des milliers de pages, se relirait à chaque page (C13-119).
  if (doc && tooManyAnnots(doc))
    throw new PdfEngineError("Ce PDF contient trop de notes à vérifier : découpez-le, puis traitez chaque partie.");
  const out: JoinedFile[] = [];
  for (const [i, page] of (doc?.getPages() ?? []).entries()) {
    const annots = page.node.lookup(PDFName.of("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    for (let k = 0; k < annots.size(); k++) {
      const a = annots.lookup(k);
      if (!(a instanceof PDFDict) || a.lookup(PDFName.of("Subtype")) !== PDFName.of("FileAttachment")) continue;
      const spec = a.lookup(PDFName.of("FS"));
      const files = spec instanceof PDFDict ? spec.lookup(PDFName.of("EF")) : null;
      if (!(spec instanceof PDFDict) || !(files instanceof PDFDict)) continue;
      const ref = files.get(PDFName.of("UF")) ?? files.get(PDFName.of("F"));
      if (!(ref instanceof PDFRef)) continue;
      const name = text(spec.lookup(PDFName.of("UF"))) ?? text(spec.lookup(PDFName.of("F")));
      out.push({ name: name || "piece-jointe", object: ref.toString(), page: i + 1 });
    }
  }
  return out;
}

/** Tous les fichiers joints, chacun une fois. */
export async function joinedFiles(dir: string, path: string): Promise<JoinedFile[]> {
  const j = await runEngine("qpdf", ["--json=2", "--json-key=attachments", path], { cwd: dir });
  const { attachments = {} } = await parseQpdfJson<{
    attachments?: Record<string, { preferredname?: string; preferredcontents?: string }>;
  }>(j.stdout);
  const whole = Object.entries(attachments).map(([key, a]) => ({
    name: a.preferredname || key,
    object: a.preferredcontents ?? "",
    page: null,
  }));
  const seen = new Set<string>();
  return [...whole, ...(await pinned(path))].filter((f) => !f.object || (!seen.has(f.object) && seen.add(f.object)));
}

/** Contenu d'un fichier joint ; null s'il est abîmé. */
export async function joinedContent(dir: string, path: string, file: JoinedFile): Promise<Uint8Array | null> {
  const id = /^(\d+) (\d+) R$/.exec(file.object);
  if (!id) return null;
  const args = [`--show-object=${id[1]},${id[2]}`, "--filtered-stream-data", path];
  const r = await runEngine("qpdf", args, { cwd: dir });
  return r.code === 0 || r.code === 3 ? r.stdout : null;
}

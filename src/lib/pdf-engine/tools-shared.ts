/** ALTAÏR PDF : options lues, pages demandées, fichiers rendus en archive et notes, partagés par les outils. */
import { readSettings } from "./document-settings";
import { type Guide, carryGuide } from "./bookmarks";
import { pluriel } from "@/lib/format/pluriel";
import { open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Zip, ZipPassThrough, ZipDeflate } from "fflate";
import { PDFDocument, PDFString, PDFHexString, PDFName, PDFArray, PDFDict } from "pdf-lib";
import { PdfEngineError, runEngine } from "./exec";
import { type Opts, type Produced } from "./helpers";
import { parseSetting, parsePageRanges } from "./parse";
import { type PreparedPdf } from "./prepare";
import { pageInk, qcVerdict } from "./qc";
import { onPages } from "./signature-verdict";

export const optBool = (o: Opts, k: string, d: boolean) => (o[k] === undefined ? d : o[k] === "1" || o[k] === "true");
/** Réglage chiffré : un nombre refusé est dit, jamais remplacé en silence par un autre. */
export const optNum = (o: Opts, k: string, d: number, min: number, max: number, label: string, whole = true) => {
  const r = parseSetting(o[k], d, min, max, whole);
  if (r === null)
    throw new PdfEngineError(
      `${label} : indiquez un nombre${whole ? " entier" : ""} entre ${String(min).replace(".", ",")} et ${max}.`,
    );
  return r;
};

export function pagesOrThrow(input: string | undefined, total: number, emptyMeansAll = true): number[] {
  if (!input?.trim() && !emptyMeansAll) throw new PdfEngineError("Indiquez les pages (exemple : 1-3, 5).");
  const r = parsePageRanges(input ?? "", total);
  if ("error" in r) throw new PdfEngineError(r.error);
  return r.pages;
}

/** Encre des pages de la source, mesurée par le contrôle seulement pour les pages sorties blanches. */
export const inkOf = (dir: string, p: PreparedPdf) => (pages: number[]) => pageInk(dir, p.path, pages);

/** Fichiers déjà compressés : les recompresser bloquait tout le serveur plusieurs secondes sans rien gagner. */
const PACKED = /\.(pdf|png|jpe?g|webp|tiff?|gif|jp2|zip|docx|xlsx|pptx)$/i;

/** Archive écrite au fil de l'eau : un seul fichier en mémoire à la fois. */
export async function zipOut(
  dir: string,
  files: { name: string; read: () => Promise<Uint8Array> }[],
  name: string,
): Promise<Produced> {
  const path = join(dir, `sortie-${Date.now()}.zip`);
  const file = await open(path, "w");
  const used = new Set<string>();
  let failed: Error | null = null;
  let parts: Uint8Array[] = [];
  const zip = new Zip((err, part) => {
    if (err) failed = err;
    else parts.push(part);
  });
  const flush = async () => {
    if (failed) throw new PdfEngineError("L'archive n'a pas pu être écrite.");
    const ready = parts;
    parts = [];
    for (const p of ready) await file.write(p);
  };
  try {
    for (const f of files) {
      let n = f.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 120) || "fichier";
      while (used.has(n)) n = `1-${n}`;
      used.add(n);
      const entry = PACKED.test(n) ? new ZipPassThrough(n) : new ZipDeflate(n, { level: 6 });
      zip.add(entry);
      entry.push(await f.read(), true);
      await flush();
    }
    zip.end();
    await flush();
  } finally {
    await file.close();
  }
  return {
    name,
    path,
    mime: "application/zip",
    checks: [
      {
        label: "Archive",
        status: files.length ? "ok" : "echec",
        detail: `${files.length} fichier${files.length > 1 ? "s" : ""}`,
      },
    ],
  };
}

/** Fichiers proposés un par un au plus ; au-delà, seulement l'archive (une liste de 1 000 liens ne sert à personne). */
export const SEPARATE_FILES_MAX = 100;

/**
 * Ajoute l'archive de tous les fichiers. Un fichier refusé par le contrôle n'y entre jamais : il reste dans la liste,
 * avec son problème expliqué, et l'archive dit qu'il manque.
 */
export async function withZip(dir: string, outputs: Produced[], name: string): Promise<Produced[]> {
  if (outputs.length < 2) return outputs;
  const failed = outputs.filter((x) => qcVerdict(x.checks) === "echec");
  const good = outputs.filter((x) => !failed.includes(x));
  if (good.length < 2) return outputs;
  const zip = await zipOut(
    dir,
    good.map((x) => ({ name: x.name, read: () => readFile(x.path) })),
    name,
  );
  const warned = good.filter((x) => qcVerdict(x.checks) === "attention");
  if (failed.length || warned.length)
    zip.checks.push({
      label: "Contrôle des fichiers",
      status: "attention",
      detail: [
        failed.length ? `${pluriel(failed.length, "fichier")} en échec, absents de l'archive` : "",
        warned.length
          ? `à relire : ${warned
              .slice(0, 5)
              .map((x) => x.name)
              .join(", ")}`
          : "",
      ]
        .filter(Boolean)
        .join(" ; "),
    });
  return outputs.length > SEPARATE_FILES_MAX ? [...failed, zip] : [...outputs, zip];
}

/** Signets et liens du document `p` remis dans un fichier fait de ses pages `pages`. */
export async function keepGuide(guide: Guide | null, file: string, pages: number[], layers = false) {
  if (guide) await carryGuide(file, [{ guide, pages }], layers);
}

/** Un fichier fait de zéro ne reprend pas les repères de lecture (titres, tableaux, description des images) : c'est dit. */
export async function untaggedNote(dir: string, pdfs: PreparedPdf[]): Promise<string[]> {
  for (const p of pdfs)
    if ((await readSettings(dir, p.path)).tagged)
      return [
        "Les repères pour lecteurs d'écran (titres, tableaux, description des images) ne sont pas repris : gardez l'original pour une personne malvoyante.",
      ];
  return [];
}

/** Lignes de `pdfimages -list` : page, numéro, type, largeur, hauteur… */
export async function imageRows(dir: string, pdf: string): Promise<string[][]> {
  const list = await runEngine("pdfimages", ["-list", pdf], { cwd: dir, maxOutputBytes: 32 * 1024 * 1024 });
  return list.stdout
    .toString("utf8")
    .split("\n")
    .slice(2)
    .map((l) => l.trim().split(/\s+/))
    .filter((r) => r.length > 5);
}

/** Commentaires encore dans le document : gardés, mais dits, car un avis interne part sinon avec le contrat. */
export function commentsNote(doc: PDFDocument): string {
  const text = (v: unknown) => (v instanceof PDFString || v instanceof PDFHexString ? v.decodeText().trim() : "");
  let count = 0;
  const pages = doc.getPages().flatMap((page, i) => {
    const annots = doc.context.lookup(page.node.get(PDFName.of("Annots")));
    const here = (annots instanceof PDFArray ? annots.asArray() : []).filter((raw) => {
      const a = doc.context.lookup(raw);
      if (!(a instanceof PDFDict)) return false;
      const kind = String(doc.context.lookup(a.get(PDFName.of("Subtype"))));
      // Un texte posé sur la page se voit : seuls comptent ceux qui s'ouvrent au clic.
      if (["/Widget", "/Link", "/Popup", "/FreeText"].includes(kind)) return false;
      return text(doc.context.lookup(a.get(PDFName.of("Contents")))) !== "";
    }).length;
    count += here;
    return here ? [i + 1] : [];
  });
  if (!count) return "";
  return `Attention : ${pluriel(count, "commentaire reste lisible", "commentaires restent lisibles")} dans le fichier (${onPages(pages)}), sans le nom de leur auteur. Relisez-les avant l'envoi.`;
}

// ───────────────────────────── Réparer et alléger ─────────────────────────────

/** Sans quoi Ghostscript jette ce qui se voit à l'écran sans être marqué pour l'impression (cachet, logo en annotation). */
export const PRINTED = ["-dPrinted=false"];

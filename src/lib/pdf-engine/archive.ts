/**
 * AltairPDF : PDF d'archivage (PDF/A) et factures électroniques (Factur-X, un PDF/A avec ses données jointes), chantier 20,
 * tour 121. Une copie doit rester conforme, sinon la plateforme ou l'expert-comptable la refuse ; et quand un outil ne peut
 * pas la garder conforme, la personne doit le savoir avant de l'envoyer. Serveur seulement.
 */
import { readFile, rename } from "node:fs/promises";
import { PDFArray, PDFDict, PDFName, type PDFDocument } from "pdf-lib";
import { readSettings } from "./document-settings";
import { runEngine } from "./exec";
import type { QcCheck } from "./qc";

/** Noms sous lesquels une facture électronique range ses données dans le PDF. */
const INVOICE_DATA = /(?:^|[-_ ])(?:factur-?x|zugferd-invoice|xrechnung)\.xml$/i;

/** Ce document se dit-il d'archivage ? Une police non rangée dans le fichier y est alors interdite. */
export function isArchive(doc: PDFDocument): boolean {
  const intents = doc.context.lookup(doc.catalog.get(PDFName.of("OutputIntents")));
  if (!(intents instanceof PDFArray)) return false;
  for (let i = 0; i < Math.min(5, intents.size()); i++) {
    const intent = intents.lookup(i);
    if (intent instanceof PDFDict && intent.lookup(PDFName.of("S")) === PDFName.of("GTS_PDFA1")) return true;
  }
  return false;
}

/** Facture électronique d'après les fichiers joints et la marque d'archivage. */
export const isInvoice = (info: { archive: boolean; attachments: string[] }) =>
  info.archive && info.attachments.some((n) => INVOICE_DATA.test(n));

/** Première norme (PDF/A-1) : les objets regroupés y sont interdits. Elle impose d'écrire sa marque en clair. */
async function oldArchive(path: string): Promise<boolean> {
  const b = await readFile(path);
  const at = b.indexOf("pdfaid:part");
  return at >= 0 && /^pdfaid:part\s*(?:>|=\s*["'])\s*1\b/.test(b.toString("latin1", at, at + 60));
}

/**
 * Copie `path` du PDF d'archivage `source`, remise dans l'écriture que la norme demande. Faux si ce n'est plus un PDF
 * d'archivage : marque retirée, ou document chiffré.
 */
export async function keptArchive(dir: string, path: string, source: string): Promise<boolean> {
  if (!(await readSettings(dir, path)).archive) return false;
  const done = `${path}.archive`;
  const groups = (await oldArchive(source)) ? ["--object-streams=disable"] : [];
  const r = await runEngine("qpdf", ["--newline-before-endstream", ...groups, path, done], { cwd: dir });
  if (r.code !== 0 && r.code !== 3) return false;
  await rename(done, path);
  return true;
}

/** Ce qu'il faut dire d'une copie qui a perdu sa conformité. */
export const lostArchive = (invoice: boolean): QcCheck =>
  invoice
    ? {
        label: "Facture électronique",
        status: "attention",
        detail:
          "L'original est une facture électronique (Factur-X) ; cette copie n'en est plus une. Gardez l'original, c'est lui qu'il faut transmettre.",
      }
    : {
        label: "Format d'archivage",
        status: "attention",
        detail: "L'original est au format d'archivage (PDF/A) ; cette copie ne l'est plus. Gardez aussi l'original.",
      };

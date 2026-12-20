/**
 * ALTAÏR PDF : préparation des fichiers d'entrée d'un traitement (v0.645). Serveur seulement.
 *
 * Chaque fichier est écrit dans le dossier de travail, son format réel vérifié (jamais d'après son nom), puis, pour un
 * PDF : analysé, et déchiffré dans une copie de travail si son mot de passe est fourni. Les restrictions d'un PDF
 * (modification, assemblage, copie, impression) sont respectées : sans le mot de passe propriétaire, un traitement qui
 * les contournerait est refusé. Le fichier d'origine n'est jamais modifié.
 */
import { join } from "node:path";
import { PdfEngineError, runEngine } from "./exec";
import { inspectPdf, passwordArgs, putInput, type PdfInspection, type PdfPermissions } from "./inspect";
import { PDF_MAX_FILE_BYTES, PDF_MAX_PAGES, frBytes } from "./limits";
import { splitPages } from "./parse";
import { sniffFormat, type RealFormat } from "./sniff";

export interface InputFile {
  name: string;
  bytes: Uint8Array;
  password?: string | null;
}

export interface PreparedPdf {
  name: string;
  /** Copie de travail déchiffrée (ou le fichier tel quel s'il n'est pas chiffré). */
  path: string;
  /** Fichier d'origine écrit tel quel (jamais modifié). */
  originalPath: string;
  info: PdfInspection;
  /** Texte natif page par page (contrôle de conservation du texte). */
  textPages: string[];
  /** Mot de passe propriétaire reconnu (déverrouillage autorisé des restrictions). */
  ownerMatched: boolean;
}

export interface PreparedFile {
  name: string;
  path: string;
  format: RealFormat;
  size: number;
}

const safeName = (i: number, ext: string) => `entree-${i}.${ext}`;

export async function prepareFile(dir: string, i: number, f: InputFile): Promise<PreparedFile> {
  if (!f.bytes.length) throw new PdfEngineError(`${f.name} : fichier vide.`);
  if (f.bytes.length > PDF_MAX_FILE_BYTES)
    throw new PdfEngineError(`${f.name} : ${frBytes(f.bytes.length)}, ${frBytes(PDF_MAX_FILE_BYTES)} au plus.`);
  const format = sniffFormat(f.bytes.subarray(0, 2048));
  if (format === "unknown" || format === "zip")
    throw new PdfEngineError(`${f.name} : format non reconnu d'après son contenu.`);
  const path = await putInput(dir, safeName(i, format), f.bytes);
  return { name: f.name, path, format, size: f.bytes.length };
}

/** Écrit, vérifie et analyse un PDF ; refuse un mot de passe manquant ou faux, sans jamais deviner. */
export async function preparePdf(dir: string, i: number, f: InputFile): Promise<PreparedPdf> {
  const file = await prepareFile(dir, i, f);
  if (file.format !== "pdf") throw new PdfEngineError(`${f.name} n'est pas un PDF (contenu ${file.format}).`);
  const info = await inspectPdf(dir, file.path, { password: f.password, size: file.size });
  if (info.locked)
    throw new PdfEngineError(
      f.password
        ? `${f.name} : mot de passe incorrect. ALTAÏR ne cherche jamais à retrouver un mot de passe inconnu.`
        : `${f.name} est protégé par un mot de passe d'ouverture : indiquez-le pour continuer.`,
      { reason: "mot_de_passe" },
    );
  if (info.pages > PDF_MAX_PAGES)
    throw new PdfEngineError(`${f.name} : ${info.pages} pages, ${PDF_MAX_PAGES} au plus en une fois.`);
  let path = file.path;
  let ownerMatched = false;
  if (info.encryption) {
    path = join(dir, `clair-${i}.pdf`);
    const pw = await passwordArgs(dir, f.password);
    const r = await runEngine("qpdf", [...pw, "--decrypt", file.path, path], { cwd: dir });
    if (r.code !== 0 && r.code !== 3) throw new PdfEngineError(`${f.name} : impossible d'ouvrir le document chiffré.`);
    if (f.password) {
      const j = await runEngine("qpdf", [...pw, "--json=2", "--json-key=encrypt", file.path], { cwd: dir });
      try {
        ownerMatched = Boolean(
          (JSON.parse(j.stdout.toString("utf8")) as { encrypt?: { ownerpasswordmatched?: boolean } }).encrypt
            ?.ownerpasswordmatched,
        );
      } catch {
        ownerMatched = false;
      }
    }
  }
  const t = await runEngine("pdftotext", ["-q", "-enc", "UTF-8", path, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  return {
    name: f.name,
    path,
    originalPath: file.path,
    info,
    textPages: splitPages(t.stdout.toString("utf8"), info.pages),
    ownerMatched,
  };
}

const PERM_LABEL: Record<keyof PdfPermissions, string> = {
  print: "l'impression",
  printHigh: "l'impression haute qualité",
  modify: "la modification",
  copy: "la copie du contenu",
  annotate: "les annotations",
  forms: "le remplissage des formulaires",
  assemble: "l'assemblage des pages",
  accessibility: "l'accessibilité",
};

/**
 * Respect des restrictions : si le PDF interdit `perm` et que le mot de passe propriétaire n'a pas été fourni, refus
 * explicite (ALTAÏR ne contourne pas une protection sans autorisation).
 */
export function requirePdfPermission(p: PreparedPdf, ...perms: (keyof PdfPermissions)[]): void {
  if (!p.info.encryption || p.ownerMatched) return;
  const denied = perms.filter((k) => !p.info.permissions[k]);
  if (denied.length)
    throw new PdfEngineError(
      `${p.name} interdit ${denied.map((k) => PERM_LABEL[k]).join(" et ")}. Avec le mot de passe propriétaire, utilisez d'abord « Déverrouiller ».`,
      { reason: "restriction" },
    );
}

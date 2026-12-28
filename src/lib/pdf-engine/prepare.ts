/**
 * ALTAÏR PDF : préparation des fichiers d'entrée d'un traitement (v0.664). Serveur seulement.
 *
 * Chaque fichier est écrit dans le dossier de travail, son format réel vérifié (jamais d'après son nom), puis, pour un
 * PDF : analysé, et déchiffré dans une copie de travail si son mot de passe est fourni. Les restrictions d'un PDF
 * (modification, assemblage, copie, impression) sont respectées : sans le mot de passe propriétaire, un traitement qui
 * les contournerait est refusé. Le fichier d'origine n'est jamais modifié.
 */
import { splitPages } from "./parse";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { openPdf } from "./open-pdf";
import { PdfEngineError, runEngine } from "./exec";
import { croppedPages, pageView } from "./geometry";
import { inspectPdf, passwordArgs, putInput, type PdfInspection, type PdfPermissions } from "./inspect";
import { PDF_MAX_FILE_BYTES, PDF_MAX_PAGES, frBytes } from "./limits";
import { parseQpdfJson } from "./qpdf-json";
import { sniffFormat, type RealFormat } from "./sniff";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export interface InputFile {
  name: string;
  bytes: Uint8Array;
  password?: string | null;
}

export interface PreparedPdf {
  name: string;
  /** Copie de travail déchiffrée (ou le fichier tel quel s'il n'est pas chiffré). */
  path: string;
  /** Copie limitée à la zone visible (/CropBox) pour l'affichage et la lecture ; `path` si aucune page n'est recadrée. */
  viewPath: string;
  /** Fichier d'origine écrit tel quel (jamais modifié). */
  originalPath: string;
  info: PdfInspection;
  /** Texte natif page par page (contrôle de conservation du texte). */
  textPages: string[];
  /** Même texte sans ce que le recadrage cache : celui de `viewPath`, à comparer à une conversion ou à une lecture. */
  seenText: string[];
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

/** Ce que ce mot de passe permet : tout changer (propriétaire), ouvrir, ou les deux quand le document n'en a qu'un. */
export async function passwordRoles(dir: string, path: string, password?: string | null) {
  const none = { owner: false, opens: false };
  if (!password) return none;
  const pw = await passwordArgs(dir, password);
  const j = await runEngine("qpdf", [...pw, "--json=2", "--json-key=encrypt", path], { cwd: dir });
  try {
    const { encrypt } = await parseQpdfJson<{
      encrypt?: { ownerpasswordmatched?: boolean; userpasswordmatched?: boolean };
    }>(j.stdout);
    return { owner: Boolean(encrypt?.ownerpasswordmatched), opens: Boolean(encrypt?.userpasswordmatched) };
  } catch {
    return none;
  }
}

/** Le mot de passe fourni est-il celui du propriétaire du document, qui lève ses restrictions ? */
export const isOwnerPassword = async (dir: string, path: string, password?: string | null) =>
  (await passwordRoles(dir, path, password)).owner;

/** Document fermé : mot de passe manquant ou faux. */
export const passwordError = (name: string, password?: string | null) =>
  new PdfEngineError(
    password
      ? `${name} : mot de passe incorrect. ALTAIR ne cherche jamais à retrouver un mot de passe inconnu.`
      : `${name} est protégé par un mot de passe d'ouverture : indiquez-le pour continuer.`,
    { reason: "mot_de_passe" },
  );

/** Écrit, vérifie et analyse un PDF ; refuse un mot de passe manquant ou faux, sans jamais deviner. */
export async function preparePdf(dir: string, i: number, f: InputFile): Promise<PreparedPdf> {
  const file = await prepareFile(dir, i, f);
  if (file.format !== "pdf") throw new PdfEngineError(`${f.name} n'est pas un PDF (contenu ${file.format}).`);
  let textPages: string[] = [];
  const info = await inspectPdf(dir, file.path, {
    // Dans une fusion, dire lequel.
    name: f.name,
    password: f.password,
    size: file.size,
    onText: (pages) => (textPages = pages),
  });
  if (info.locked) throw passwordError(f.name, f.password);
  if (info.pages < 1)
    throw new PdfEngineError(`${f.name} ne contient aucune page : le fichier est vide ou n'a pas été reçu en entier.`);
  if (info.pages > PDF_MAX_PAGES)
    throw new PdfEngineError(`${f.name} : ${info.pages} pages, ${PDF_MAX_PAGES} au plus en une fois.`);
  let path = file.path;
  let ownerMatched = false;
  if (info.encryption) {
    path = join(dir, `clair-${i}.pdf`);
    const pw = await passwordArgs(dir, f.password);
    const r = await runEngine("qpdf", [...pw, "--decrypt", file.path, path], { cwd: dir });
    if (r.code !== 0 && r.code !== 3) throw new PdfEngineError(`${f.name} : impossible d'ouvrir le document chiffré.`);
    ownerMatched = await isOwnerPassword(dir, file.path, f.password);
  }
  const viewPath = await visibleCopy(dir, i, path, info.pages);
  let seenText = textPages;
  if (viewPath !== path) {
    const r = await runEngine("pdftotext", ["-q", "-enc", "UTF-8", viewPath, "-"], {
      cwd: dir,
      maxOutputBytes: 128 * 1024 * 1024,
    });
    seenText = splitPages(r.stdout.toString("utf8"), info.pages);
  }
  return {
    name: f.name,
    path,
    viewPath,
    originalPath: file.path,
    info,
    textPages,
    seenText,
    ownerMatched,
  };
}

/**
 * Un lecteur de PDF n'affiche que la zone visible (/CropBox) ; Poppler, lui, lit et rend la page entière. Quand des pages
 * sont recadrées, on travaille sur une copie dont la page EST la zone visible : positions justes dans l'éditeur, et ce que
 * l'utilisateur a rogné ne réapparaît ni dans une image, ni dans un texte, ni sous un caviardage.
 */
export async function visibleCopy(dir: string, i: number, path: string, pages: number): Promise<string> {
  const r = await runEngine("pdfinfo", ["-box", "-f", "1", "-l", String(pages), path], {
    cwd: dir,
    maxOutputBytes: 32 * 1024 * 1024,
  });
  const cropped = croppedPages(r.stdout.toString("utf8"));
  if (!cropped.length) return path;
  const bytes = await readFile(path);
  let doc: PDFDocument;
  try {
    doc = await openPdf(bytes, { updateMetadata: false });
  } catch {
    return path;
  }
  for (const n of cropped) {
    const page = doc.getPage(n - 1);
    const { box } = pageView(page);
    page.setMediaBox(box.x, box.y, box.width, box.height);
    page.setCropBox(box.x, box.y, box.width, box.height);
  }
  const out = join(dir, `vue-${i}.pdf`);
  await writeFile(out, await enregistrerPdf(doc, { useObjectStreams: true }));
  return out;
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

/**
 * ALTAÏR PDF : analyse complète d'un PDF avant tout traitement (v0.664). Serveur seulement.
 *
 * Moteurs : qpdf (structure, chiffrement, permissions, objets, pièces jointes, vérification), Poppler (`pdftotext` pour
 * savoir quelles pages ont du texte natif, `pdffonts` pour les polices incorporées ou non). Le résultat sert à choisir le
 * bon moteur (OCR seulement sur les pages sans texte, réparation si la structure est abîmée…), à prévenir l'utilisateur
 * (contenu actif, signature, police non incorporée) et au contrôle qualité (pages, texte attendus).
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { PdfEngineError, qpdfArgFile, runEngine } from "./exec";
import {
  parsePdfFonts,
  imageShares,
  garble,
  nativeTextPages,
  scanActiveContent,
  scanByPieces,
  splitPages,
  type ActiveContent,
  type FontInfo,
} from "./parse";
import { parseQpdfJson } from "./qpdf-json";
import { checkStructure } from "./structure";

export type PasswordKind = "aucun" | "ouverture" | "restrictions";

export interface PdfPermissions {
  print: boolean;
  printHigh: boolean;
  modify: boolean;
  copy: boolean;
  annotate: boolean;
  forms: boolean;
  assemble: boolean;
  accessibility: boolean;
}

export interface PdfInspection {
  size: number;
  pages: number;
  pdfVersion: string | null;
  /** Mot de passe d'ouverture, simples restrictions (mot de passe propriétaire) ou rien. */
  passwordKind: PasswordKind;
  /** Mot de passe d'ouverture demandé et pas (ou mal) fourni : rien d'autre n'a pu être lu. */
  locked: boolean;
  encryption: { method: string; bits: number; revision: number } | null;
  permissions: PdfPermissions;
  /** Pages (numérotées à partir de 1) qui contiennent du texte natif sélectionnable. */
  textPages: number[];
  /** Pages dont le texte n'est qu'une suite de signes sans sens : à lire dans l'image, comme un scan. */
  garbledPages: number[];
  /** Pages lisibles, sauf quelques passages aux signes sans sens. */
  oddPages: number[];
  /** Caractères de texte natif par page. */
  textChars: number[];
  fonts: FontInfo[];
  imagesCount: number;
  attachments: string[];
  formFields: number;
  outlines: number;
  active: ActiveContent;
  /** Structure : « saine », « avertissements » (lisible, réparable) ou « abîmée ». */
  structure: "saine" | "avertissements" | "abimee";
  structureMessages: string[];
  /** Format d'archivage (PDF/A), celui des factures électroniques aussi. */
  archive: boolean;
}

const PERM_NONE: PdfPermissions = {
  print: false,
  printHigh: false,
  modify: false,
  copy: false,
  annotate: false,
  forms: false,
  assemble: false,
  accessibility: false,
};

type QpdfJson = {
  pages?: { images?: unknown[] }[];
  encrypt?: {
    encrypted: boolean;
    userpasswordmatched: boolean;
    ownerpasswordmatched: boolean;
    capabilities: Record<string, boolean>;
    parameters: { bits: number; R: number; method: string };
  };
  acroform?: { fields?: unknown[]; hasacroform?: boolean };
  attachments?: Record<string, { filespec?: string; preferredname?: string }>;
  outlines?: unknown[];
  qpdf?: [{ pdfversion?: string }, ...unknown[]];
};

/** Arguments qpdf du mot de passe (par fichier d'arguments, jamais en ligne de commande). */
export async function passwordArgs(dir: string, password: string | null | undefined): Promise<string[]> {
  return password ? [await qpdfArgFile(dir, [`--password=${password}`])] : [];
}

/** Le fichier demande-t-il un mot de passe d'ouverture ? (qpdf --requires-password : 0 oui, 2 non chiffré, 3 non.) */
export async function requiresPassword(dir: string, file: string): Promise<boolean> {
  const r = await runEngine("qpdf", ["--requires-password", file], { cwd: dir });
  return r.code === 0;
}

export async function inspectPdf(
  dir: string,
  file: string,
  /** `onText` : reçoit le texte page par page, pour ne pas le relire ensuite. */
  opts: { name?: string; password?: string | null; size: number; onText?: (pages: string[]) => void },
): Promise<PdfInspection> {
  const needs = await requiresPassword(dir, file);
  const pw = await passwordArgs(dir, opts.password);
  const base: PdfInspection = {
    size: opts.size,
    pages: 0,
    pdfVersion: null,
    passwordKind: needs ? "ouverture" : "aucun",
    locked: false,
    encryption: null,
    permissions: { ...PERM_NONE },
    textPages: [],
    garbledPages: [],
    oddPages: [],
    textChars: [],
    fonts: [],
    imagesCount: 0,
    attachments: [],
    formFields: 0,
    outlines: 0,
    active: scanActiveContent(""),
    structure: "saine",
    structureMessages: [],
    archive: false,
  };

  const describe = (...keys: string[]) =>
    runEngine("qpdf", [...pw, "--json=2", ...keys.map((k) => `--json-key=${k}`), file], {
      cwd: dir,
      maxOutputBytes: 256 * 1024 * 1024,
    });
  const keys = ["qpdf", "pages", "encrypt", "attachments", "outlines"];
  let meta = await describe(...keys, "acroform");
  // Formulaire mal écrit : qpdf s'arrête net en le décrivant, alors que le document s'ouvre très bien sans cette partie.
  if (meta.code === 2 && meta.stdout.length) meta = await describe(...keys);
  const errText = meta.stderr.toLowerCase();
  if (meta.code === 2 && errText.includes("invalid password")) {
    return { ...base, locked: true, passwordKind: "ouverture" };
  }
  // Mots exacts de qpdf 11 : chiffrement par certificat (« Adobe.PubSec ») plutôt que par mot de passe.
  if (meta.code === 2 && errText.includes("unsupported encryption filter"))
    throw new PdfEngineError(
      `${opts.name ?? "Ce PDF"} est protégé par un certificat, pas par un mot de passe. Seul le logiciel où ce certificat est installé peut l'ouvrir : enregistrez-y une copie sans protection.`,
      { reason: "mot_de_passe" },
    );
  let json: QpdfJson;
  try {
    json = await parseQpdfJson<QpdfJson>(meta.stdout);
  } catch {
    throw new PdfEngineError(`${opts.name ?? "Ce fichier"} n'est pas un PDF lisible : essayez l'outil « Réparer ».`, {
      reason: "illisible",
    });
  }
  const enc = json.encrypt;
  const caps = enc?.capabilities ?? {};
  const permissions: PdfPermissions = {
    print: caps.printlow !== false,
    printHigh: caps.printhigh !== false,
    modify: caps.modifyother !== false,
    copy: caps.extract !== false,
    annotate: caps.modifyannotations !== false,
    forms: caps.modifyforms !== false,
    assemble: caps.modifyassembly !== false,
    accessibility: caps.accessibility !== false,
  };
  const objectsText = meta.stdout.toString("utf8");
  const structure = await checkStructure(dir, file, pw);

  // Texte natif par page (Poppler) ; un fichier chiffré passe par une copie déchiffrée temporaire.
  let textSource = file;
  if (enc?.encrypted) {
    textSource = join(dir, `clair-${Date.now()}.pdf`);
    await runEngine("qpdf", [...pw, "--decrypt", file, textSource], { cwd: dir });
  }
  const txt = await runEngine("pdftotext", ["-q", "-enc", "UTF-8", textSource, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  const pagesCount = json.pages?.length ?? 0;
  const pageTexts = splitPages(txt.stdout.toString("utf8"), pagesCount);
  opts.onText?.(pageTexts);
  const states = pageTexts.map(garble);
  const pagesThat = (s: "all" | "some") => states.flatMap((x, i) => (x === s ? [i + 1] : []));
  const garbledPages = pagesThat("all");
  const textChars = pageTexts.map((t) => t.replace(/\s+/g, "").length);
  // Peu de texte : c'est la place prise par les images qui dit si la page est un scan.
  let shares: number[] = [];
  if (textChars.some((n) => n > 0 && n < 100)) {
    const quiet = { cwd: dir, maxOutputBytes: 32 * 1024 * 1024 };
    const list = await runEngine("pdfimages", ["-list", textSource], quiet);
    const sizes = await runEngine("pdfinfo", ["-f", "1", "-l", String(pagesCount), textSource], quiet);
    shares = imageShares(list.stdout.toString("utf8"), sizes.stdout.toString("utf8"), pagesCount);
  }
  const fontsOut = await runEngine("pdffonts", ["-q", textSource], { cwd: dir });

  return {
    ...base,
    pages: pagesCount,
    pdfVersion: json.qpdf?.[0]?.pdfversion ?? null,
    passwordKind: needs ? "ouverture" : enc?.encrypted ? "restrictions" : "aucun",
    encryption: enc?.encrypted
      ? { method: enc.parameters.method, bits: enc.parameters.bits, revision: enc.parameters.R }
      : null,
    permissions,
    textChars,
    textPages: nativeTextPages(textChars, shares).filter((n) => !garbledPages.includes(n)),
    garbledPages,
    oddPages: pagesThat("some"),
    fonts: parsePdfFonts(fontsOut.stdout.toString("utf8")),
    imagesCount: (json.pages ?? []).reduce((s, p) => s + (p.images?.length ?? 0), 0),
    attachments: Object.values(json.attachments ?? {}).map((a) => a.preferredname ?? a.filespec ?? "pièce jointe"),
    formFields: json.acroform?.fields?.length ?? 0,
    outlines: json.outlines?.length ?? 0,
    active: await parMorceaux(scanByPieces(objectsText)),
    structure: structure.state,
    structureMessages: structure.messages,
    archive: objectsText.includes('"/GTS_PDFA1"'),
  };
}

/** Écrit un fichier d'entrée dans le dossier de travail et rend son chemin. */
export async function putInput(dir: string, name: string, bytes: Uint8Array): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, bytes);
  return path;
}

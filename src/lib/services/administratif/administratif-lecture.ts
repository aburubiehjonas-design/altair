/**
 * Lecture d'un fichier avant son dépôt (v0.897) : texte du PDF, sinon lecture optique sur le serveur (photo, scan), puis
 * proposition de la pièce et des dates. Signale aussi un fichier déjà rangé. Rien n'est enregistré, rien ne sort d'ALTAIR.
 */
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { guessDocument, type DocumentGuess } from "@/lib/administratif/read-document";
import { readResult } from "@/lib/administratif/report-result";
import { pdfText } from "@/lib/business-docs/date-detect";
import { visualText } from "@/lib/files/pdf-lignes";
import { readPdfSandboxed } from "@/lib/files/pdf-sandbox";
import { logged } from "@/lib/fallback";
import { loadImageSafe, readImageHeader, safeToDecode } from "@/lib/images/safe-image";
import { firstPagePhoto, ocrDocument, photoTurn, turnedPhoto, type OcrMime } from "@/lib/ocr/tesseract";
import { fileSha256, type DocFile } from "@/lib/services/finance/business-docs-commun";
import { findDuplicate, type DuplicateInfo } from "@/lib/services/finance/business-docs";
import { pdfProblem } from "@/lib/pdf-engine/print-copy";
import { withoutInvisible } from "@/lib/web/action-args";
import { sniffMime } from "@/lib/services/team/employee-commun";

export interface DepositReading extends DocumentGuess {
  duplicate: DuplicateInfo;
  /** Défauts relevés par le rapport d'un contrôle : proposés, jamais notés sans la personne (C06-423). */
  result: ReturnType<typeof readResult>;
  /** Le PDF ne s'ouvre qu'avec un mot de passe : un contrôleur ne pourrait pas le lire. */
  locked: boolean;
  /** Fichier abîmé (envoi coupé, photo incomplète) ou d'un format que personne n'ouvrirait ici (C05-118). */
  unreadable: "abime" | "format" | null;
  /** Photo, ou scan, couchée ou à l'envers, donc illisible : degrés à tourner. Elle est lue droite ici, l'écran la redresse avant de l'envoyer (C05-157). */
  turn: 90 | 180 | 270 | null;
}

/** Photo sans taille lisible, ou que le décodeur refuse. Une photo très grande n'est pas décodée, on n'affirme rien. */
async function brokenPhoto(bytes: Uint8Array): Promise<boolean> {
  if (!readImageHeader(bytes)) return true;
  if (!safeToDecode(bytes)) return false;
  return loadImageSafe(bytes).then(
    () => false,
    () => true,
  );
}

/** Ce qui empêcherait un contrôleur d'ouvrir ce fichier ; `null` s'il s'ouvre, ou si on ne peut pas le dire. */
export async function fileProblem(bytes: Uint8Array): Promise<"mot_de_passe" | "abime" | "format" | null> {
  const mime = sniffMime(bytes);
  if (!mime) return "format";
  if (mime !== "application/pdf") return (await brokenPhoto(bytes)) ? "abime" : null;
  const p = await pdfProblem(bytes);
  return p === "illisible" ? "abime" : p;
}

/** Pages lues d'un rapport : ses dates et sa conclusion sont dans les premières. */
const READ_PAGES = 12;
/** Texte du PDF comme on le voit ; vide pour un scan ou un PDF que la lecture refuse. */
async function seenText(bytes: Uint8Array): Promise<string> {
  const pdf = await readPdfSandboxed(bytes, { items: true, maxPages: READ_PAGES }).catch(
    logged("lecture-document-lignes", null),
  );
  return withoutInvisible(visualText(pdf?.items ?? []));
}
const found = (g: DocumentGuess) => [g.piece, g.issuedOn, g.expiresOn].filter(Boolean).length;

const saysNothing = (g: DocumentGuess) => !g.piece && !g.issuedOn && !g.expiresOn;

/**
 * Photo dont rien n'est lisible : couchée ou à l'envers ? Le sens reconnu est essayé seul. Souvent il ne l'est pas (feuille
 * couchée au milieu d'une table) : les deux côtés sont alors essayés. Gardé seulement si le papier dit enfin quelque chose.
 */
async function readTurned(bytes: Uint8Array, mime: OcrMime, fileName: string) {
  const known = await photoTurn(bytes, mime);
  for (const turn of known ? [known] : ([90, 270] as const)) {
    const text = await turnedPhoto(bytes, turn)
      .then((b) => ocrDocument(b, "image/jpeg"))
      .catch(logged("lecture-tournee", ""));
    if (!saysNothing(guessDocument(text, ""))) return { turn, guess: guessDocument(text, fileName), text };
  }
  return null;
}

export async function readDeposit(ctx: AccessContext, file: DocFile, dbx: DB = defaultDb): Promise<DepositReading> {
  assertPermission(ctx, "documents.manage");
  const mime = sniffMime(file.bytes);
  const dup = await findDuplicate(ctx, fileSha256(file.bytes), null, dbx);
  const problem = await fileProblem(file.bytes);
  const locked = problem === "mot_de_passe";
  let text = "";
  if (mime === "application/pdf") {
    try {
      text = pdfText(file.bytes);
    } catch {
      // PDF abîmé : la lecture optique, puis le nom du fichier, prennent le relais.
    }
  }
  let guess = guessDocument(text, file.fileName);
  // Une date écrite avant son libellé donnait la prochaine visite pour la date du contrôle (C06-475).
  const seen = mime === "application/pdf" && !problem ? await seenText(file.bytes) : "";
  const seenGuess = guessDocument(seen, file.fileName);
  if (seen.trim() && found(seenGuess) >= found(guess)) guess = seenGuess;
  let turn: DepositReading["turn"] = null;
  // Photo, scan, ou PDF dont le texte n'a rien donné. Une lecture en échec laisse la personne choisir.
  if (mime && !locked && !guess.issuedOn && !guess.expiresOn) {
    const read = await ocrDocument(file.bytes, mime as OcrMime).catch(logged("lecture-document", ""));
    if (read.trim()) {
      guess = guessDocument(read, file.fileName);
      text = read;
    }
    if (!problem && !dup && saysNothing(guessDocument(read, ""))) {
      // Scan de plusieurs pages : la première, qui porte le titre, donne le sens (C05-158).
      const pdf = mime === "application/pdf";
      const photo = pdf ? await firstPagePhoto(file.bytes).catch(logged("lecture-page", null)) : file.bytes;
      const turned = photo && (await readTurned(photo, pdf ? "image/jpeg" : (mime as OcrMime), file.fileName));
      if (turned) ({ turn, guess, text } = turned);
    }
  }
  return {
    ...guess,
    result: readResult(seen) ?? readResult(text),
    duplicate: dup?.info ?? null,
    locked,
    unreadable: problem === "mot_de_passe" ? null : problem,
    turn,
  };
}

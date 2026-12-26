/**
 * Lecture d'un fichier avant son dépôt (v0.897) : texte du PDF, sinon lecture optique sur le serveur (photo, scan), puis
 * proposition de la pièce et des dates. Signale aussi un fichier déjà rangé. Rien n'est enregistré, rien ne sort d'ALTAIR.
 */
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { guessDocument, type DocumentGuess } from "@/lib/administratif/read-document";
import { pdfText } from "@/lib/business-docs/date-detect";
import { logged } from "@/lib/fallback";
import { ocrDocument, type OcrMime } from "@/lib/ocr/tesseract";
import { fileSha256, findDuplicate, type DocFile, type DuplicateInfo } from "@/lib/services/finance/business-docs";
import { needsPassword } from "@/lib/pdf-engine/print-copy";
import { sniffMime } from "@/lib/services/team/employee-commun";

export interface DepositReading extends DocumentGuess {
  duplicate: DuplicateInfo;
  /** Le PDF ne s'ouvre qu'avec un mot de passe : un contrôleur ne pourrait pas le lire. */
  locked: boolean;
}

export async function readDeposit(ctx: AccessContext, file: DocFile, dbx: DB = defaultDb): Promise<DepositReading> {
  assertPermission(ctx, "documents.manage");
  const mime = sniffMime(file.bytes);
  const dup = await findDuplicate(ctx, fileSha256(file.bytes), null, dbx);
  const locked = mime === "application/pdf" && (await needsPassword(file.bytes));
  let text = "";
  if (mime === "application/pdf") {
    try {
      text = pdfText(file.bytes);
    } catch {
      // PDF abîmé : la lecture optique, puis le nom du fichier, prennent le relais.
    }
  }
  let guess = guessDocument(text, file.fileName);
  // Photo, scan, ou PDF dont le texte n'a rien donné. Une lecture en échec laisse la personne choisir.
  if (mime && !locked && !guess.issuedOn && !guess.expiresOn) {
    const read = await ocrDocument(file.bytes, mime as OcrMime).catch(logged("lecture-document", ""));
    if (read.trim()) guess = guessDocument(read, file.fileName);
  }
  return { ...guess, duplicate: dup?.info ?? null, locked };
}

/**
 * Contenu des documents cherchable (audit 360° chantier 05, C05-016). Le planificateur lit chaque fichier une fois par version :
 * texte du PDF, sinon lecture optique sur le serveur. Rien ne sort d'ALTAIR. Le texte, sans accents ni majuscules, ne sert qu'à
 * la recherche : il n'est jamais affiché. Les documents « restreint » ne sont pas lus.
 */
import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { readableLevels } from "@/lib/business-docs/rules";
import { logged } from "@/lib/fallback";
import { sansAccent } from "@/lib/format/sans-accent";
import { readPdfSandboxed } from "@/lib/files/pdf-sandbox";
import { plain } from "@/lib/administratif/read-document";
import { ocrDocument, type OcrMime } from "@/lib/ocr/tesseract";
import { requireEstablishment } from "@/lib/services/core/scope";

const B = schema.businessDocuments;
const O = schema.organizations;
/** Fichiers lus par passage : la lecture optique occupe le serveur quelques secondes par document. */
const PER_RUN = 5;
export const MAX_CONTENT = 60_000;
/** En dessous, le PDF est un scan : son texte ne dit rien, on lit l'image. */
const MIN_TEXT = 40;

/** Même forme pour le contenu et pour les mots cherchés : la comparaison en base reste un simple LIKE. */
const searchable = (t: string) => sansAccent(plain(t));

async function textOf(bytes: Uint8Array, mime: string | null): Promise<string> {
  let text = "";
  if (mime === "application/pdf")
    text = (await readPdfSandboxed(bytes, { merged: true }).catch(logged("contenu-document-pdf", null)))?.merged ?? "";
  if (text.trim().length < MIN_TEXT && mime)
    text = `${text} ${await ocrDocument(bytes, mime as OcrMime).catch(logged("contenu-document", ""))}`;
  // Un caractère nul (PDF mal encodé) est refusé par la base : le document bloquerait la lecture de tous les suivants.
  return searchable(text.replace(/[\u0000-\u001f\u007f\ufffe\uffff]+/g, " "))
    .trim()
    .slice(0, MAX_CONTENT);
}

/** Lit les fichiers pas encore lus, ou remplacés depuis. Un fichier illisible est marqué lu : il ne revient pas en boucle. */
export async function indexDocumentContents(dbx: DB = defaultDb, limit = PER_RUN): Promise<number> {
  const due = await dbx
    .select({ id: B.id, org: B.organizationId, version: B.fileVersion })
    .from(B)
    .innerJoin(O, eq(O.id, B.organizationId))
    .where(
      and(
        isNotNull(B.fileVersion),
        sql`${B.contentVersion} IS DISTINCT FROM ${B.fileVersion}`,
        ne(B.sensitivity, "restreint"),
        isNull(O.suspendedAt),
        isNull(O.deletedAt),
      ),
    )
    .orderBy(sql`${B.archivedAt} IS NOT NULL`, asc(B.createdAt))
    .limit(limit);
  let read = 0;
  for (const d of due) {
    const same = and(eq(B.id, d.id), eq(B.organizationId, d.org), eq(B.fileVersion, d.version!));
    const [f] = await dbx.select({ data: B.data, mime: B.mime }).from(B).where(same);
    if (!f) continue;
    const text = f.data ? await textOf(new Uint8Array(f.data), f.mime) : "";
    // Fichier remplacé pendant la lecture : rien n'est écrit, la nouvelle version passera au tour suivant.
    const marquer = (contentText: string | null) =>
      dbx.update(B).set({ contentText, contentVersion: d.version }).where(same);
    try {
      await marquer(text || null);
      read++;
    } catch (e) {
      // Texte refusé par la base : marqué lu sans texte, sinon il reviendrait à chaque passage et bloquerait les suivants.
      logged("contenu-document-base", null)(e);
      await marquer(null);
    }
  }
  return read;
}

const contentHas = (w: string) => sql`${B.contentText} LIKE ${`%${searchable(w).replace(/[\\%_]/g, "\\$&")}%`}`;

/** Texte à jour seulement : après un remplacement, l'ancien contenu ne répond plus. « Restreint » reste exclu s'il l'est devenu. */
export const contentMatches = (words: readonly string[]) =>
  and(ne(B.sensitivity, "restreint"), eq(B.contentVersion, B.fileVersion), ...words.map(contentHas));

/** Documents de l'établissement dont le contenu porte tous les mots, avec les droits de la personne. */
export async function documentsContaining(
  ctx: AccessContext,
  establishmentId: string,
  words: readonly string[],
  dbx: DB = defaultDb,
): Promise<Set<string>> {
  const found = await wordsInDocuments(ctx, establishmentId, words, dbx);
  return new Set([...found].filter(([, has]) => words.every((w) => has.has(w))).map(([id]) => id));
}

/**
 * Mots cherchés que porte le contenu de chaque document, avec les droits de la personne. Un mot peut être dans le nom et
 * l'autre dans le fichier : c'est à l'appelant de réunir les deux (C05-081).
 */
export async function wordsInDocuments(
  ctx: AccessContext,
  establishmentId: string,
  words: readonly string[],
  dbx: DB = defaultDb,
): Promise<Map<string, Set<string>>> {
  if (!hasPermission(ctx, "documents.view") || !words.some((w) => w.length >= 3)) return new Map();
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({ id: B.id, has: sql<boolean[]>`array[${sql.join(words.map(contentHas), sql`, `)}]` })
    .from(B)
    .where(
      and(
        eq(B.organizationId, ctx.organizationId),
        eq(B.establishmentId, est.id),
        inArray(B.sensitivity, readableLevels(ctx)),
        contentMatches([]),
        or(...words.map(contentHas)),
      ),
    );
  return new Map(rows.map((r) => [r.id, new Set(words.filter((_, i) => r.has[i]))]));
}

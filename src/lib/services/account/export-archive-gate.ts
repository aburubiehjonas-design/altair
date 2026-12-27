/**
 * REG-013 (v0.416) : aucune suppression définitive (établissement, société, fermeture du compte) sans archive complète
 * téléchargée dans les 7 derniers jours (organization-export.ts, journal des téléchargements « organization_export »).
 */
import { and, desc, eq, gt } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { DomainError } from "@/lib/errors";

/** Délai pendant lequel une archive téléchargée vaut pour une suppression ou une fermeture. */
export const EXPORT_VALID_DAYS = 7;

/** Date de la dernière archive complète téléchargée dans les 7 derniers jours (null sinon). */
export async function recentExportAt(
  organizationId: string,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<Date | null> {
  const since = new Date(now.getTime() - EXPORT_VALID_DAYS * 86_400_000);
  const [r] = await dbx
    .select({ at: schema.fileDownloads.createdAt })
    .from(schema.fileDownloads)
    .where(
      and(
        eq(schema.fileDownloads.organizationId, organizationId),
        eq(schema.fileDownloads.source, "organization_export"),
        gt(schema.fileDownloads.createdAt, since),
      ),
    )
    .orderBy(desc(schema.fileDownloads.createdAt))
    .limit(1);
  return r?.at ?? null;
}

/** Passé ce délai, la page de suppression rappelle que les saisies faites depuis ne sont pas dans l'archive (C07-173). */
const ARCHIVE_FRAICHE_MS = 3_600_000;

/** L'archive date-t-elle de plus d'une heure ? Elle reste acceptée, mais ce qui a été saisi depuis n'y est pas. */
export function archiveAncienne(at: Date | null, now = new Date()): boolean {
  return at !== null && now.getTime() - at.getTime() > ARCHIVE_FRAICHE_MS;
}

/** Une archive complète a-t-elle été téléchargée ces derniers jours (condition d'une suppression ou d'une fermeture) ? */
export async function hasRecentExport(organizationId: string, dbx: DB = defaultDb, now = new Date()): Promise<boolean> {
  return (await recentExportAt(organizationId, dbx, now)) !== null;
}

export class ArchiveRequiredError extends DomainError {
  constructor() {
    super(
      "Téléchargez d'abord l'archive complète de vos données (Réglages › Journal et données) : rien n'a été effacé.",
    );
    this.name = "ArchiveRequiredError";
  }
}

/** REG-013 : aucune suppression définitive sans archive téléchargée dans les 7 derniers jours. */
export async function assertRecentExport(organizationId: string, dbx: DB = defaultDb): Promise<void> {
  if (!(await hasRecentExport(organizationId, dbx))) throw new ArchiveRequiredError();
}

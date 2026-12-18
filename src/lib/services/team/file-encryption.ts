/**
 * Chiffrement des pièces d'avant (audit 60 métiers A-06, v0.558) : les pièces d'identité et documents de santé déposés avant
 * le chiffrement sont rechiffrés par petits paquets à chaque passage du planificateur, sans rien changer d'autre (titre,
 * taille, empreinte). Sans clé sur le serveur : rien à faire. Toutes organisations : traitement technique, sans session.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { encryptionAvailable } from "@/lib/auth/secret-box";
import { ENCRYPTED_FILE_CATEGORIES, isSealedFile, sealFileData } from "@/lib/team/file-crypt";

const BATCH = 50;

/** Rechiffre au plus `limit` pièces encore en clair ; rend le nombre traité. */
export async function sealLegacyEmployeeFiles(limit = BATCH, dbx: DB = defaultDb): Promise<number> {
  if (!encryptionAvailable()) return 0;
  const F = schema.employeeFiles;
  return withoutTenant(async () => {
    const rows = await dbx
      .select({ id: F.id, category: F.category, data: F.data })
      .from(F)
      .where(
        and(
          inArray(F.category, [...ENCRYPTED_FILE_CATEGORIES]),
          sql`substring(${F.data} from 1 for 17) <> convert_to('ALTAIR-CHIFFRE-1:', 'UTF8')`,
        ),
      )
      .limit(limit);
    let n = 0;
    for (const r of rows) {
      if (isSealedFile(r.data)) continue;
      await dbx
        .update(F)
        .set({ data: sealFileData(r.category, r.data) })
        .where(eq(F.id, r.id));
      n++;
    }
    return n;
  });
}

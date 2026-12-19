/**
 * Chiffrement des pièces d'avant (audit 60 métiers A-06, v0.558 ; toutes catégories depuis l'audit sécurité N-06, v0.593) : les pièces déposées avant
 * le chiffrement sont chiffrées par petits paquets à chaque passage du planificateur, sans rien changer d'autre (titre,
 * taille, empreinte). Sans clé sur le serveur : rien à faire. Toutes organisations : traitement technique, sans session.
 */
import { eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { encryptionAvailable } from "@/lib/auth/secret-box";
import { isSealedFile, sealFileData } from "@/lib/team/file-crypt";

const BATCH = 50;

/** Rechiffre au plus `limit` pièces encore en clair ; rend le nombre traité. */
export async function sealLegacyEmployeeFiles(limit = BATCH, dbx: DB = defaultDb): Promise<number> {
  if (!encryptionAvailable()) return 0;
  const F = schema.employeeFiles;
  return withoutTenant(async () => {
    const rows = await dbx
      .select({ id: F.id, data: F.data })
      .from(F)
      .where(sql`substring(${F.data} from 1 for 17) <> convert_to('ALTAIR-CHIFFRE-1:', 'UTF8')`)
      .limit(limit);
    let n = 0;
    for (const r of rows) {
      if (isSealedFile(r.data)) continue;
      await dbx
        .update(F)
        .set({ data: sealFileData(r.data) })
        .where(eq(F.id, r.id));
      n++;
    }
    return n;
  });
}

/**
 * Documents envoyés en signature avant v0.597 (audit RH RHP-04) : PDF d'origine et PDF signé rechiffrés
 * par petits paquets, empreintes inchangées (elles portent sur le PDF en clair).
 */
export async function sealLegacySignaturePdfs(limit = BATCH, dbx: DB = defaultDb): Promise<number> {
  if (!encryptionAvailable()) return 0;
  const G = schema.signatureRequests;
  const magic = sql`convert_to('ALTAIR-CHIFFRE-1:', 'UTF8')`;
  return withoutTenant(async () => {
    const rows = await dbx
      .select({ id: G.id, doc: G.documentPdf, signed: G.signedPdf })
      .from(G)
      .where(
        sql`(substring(${G.documentPdf} from 1 for 17) <> ${magic} OR (${G.signedPdf} IS NOT NULL AND substring(${G.signedPdf} from 1 for 17) <> ${magic}))`,
      )
      .limit(limit);
    let n = 0;
    for (const r of rows) {
      await dbx
        .update(G)
        .set({
          documentPdf: isSealedFile(r.doc) ? r.doc : sealFileData(r.doc),
          signedPdf: r.signed && !isSealedFile(r.signed) ? sealFileData(r.signed) : r.signed,
        })
        .where(eq(G.id, r.id));
      n++;
    }
    return n;
  });
}

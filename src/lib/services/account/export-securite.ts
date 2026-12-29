/**
 * Registres de sécurité de l'archive complète (audit 360°, chantier 06, C06-138) : chaque version publiée du document unique,
 * le registre de sécurité et celui des accidents bénins, en PDF et par établissement. Les CSV de l'archive les contiennent
 * déjà, mais une version du document unique n'y est qu'un bloc technique illisible, alors qu'elle se garde 40 ans et que
 * l'archive est ce qui reste après une suppression ou une fermeture. La fiche des équipements remis aux salariés s'y ajoute
 * (C06-145).
 *
 * Appelé par `organization-export.ts`, qui a vérifié le propriétaire. Chaque PDF est produit au moment de l'ajouter.
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { accidentsPdf, safetyRegisterPdf } from "@/lib/services/administratif/administratif-registre-pdf";
import { registerDigest } from "@/lib/services/administratif/administratif-registre";
import { workGearPdf } from "@/lib/services/administratif/administratif-remises";
import { duerpPdf, getDuerpVersion } from "@/lib/services/compliance/compliance-duerp-versions";

export interface SafetyArchiveFile {
  path: string[];
  pdf: () => Promise<Uint8Array>;
}

/** Ce qu'il y a à joindre ; rien pour un établissement sans registre. */
export async function safetyArchiveFiles(ctx: AccessContext, dbx: DB): Promise<SafetyArchiveFile[]> {
  assertPermission(ctx, "compliance.manage");
  const E = schema.establishments,
    V = schema.duerpVersions,
    A = schema.accidentRecords,
    D = schema.safetyDevices,
    R = schema.registerEntries;
  const today = todayParis();
  const ests = await dbx
    .select({
      id: E.id,
      name: E.name,
      accidents: sql<boolean>`exists (select 1 from ${A} where ${eq(A.establishmentId, E.id)})`,
      devices: sql<boolean>`exists (select 1 from ${D} where ${and(eq(D.establishmentId, E.id), isNull(D.archivedAt))})`,
      gear: sql<boolean>`exists (select 1 from ${R} where ${and(eq(R.establishmentId, E.id), eq(R.kind, "epi"), isNull(R.cancelledAt))})`,
    })
    .from(E)
    .where(eq(E.organizationId, ctx.organizationId))
    .orderBy(asc(E.name), asc(E.id));
  const versions = await dbx
    .select({ establishmentId: V.establishmentId, versionNo: V.versionNo })
    .from(V)
    .where(eq(V.organizationId, ctx.organizationId))
    .orderBy(asc(V.versionNo));
  const out: SafetyArchiveFile[] = [];
  for (const e of ests) {
    const add = (name: string, pdf: SafetyArchiveFile["pdf"]) =>
      out.push({ path: ["Registres de sécurité", e.name, name], pdf });
    if (e.devices || (await registerDigest(ctx.organizationId, e.id, dbx)).count)
      add("registre-de-securite.pdf", () => safetyRegisterPdf(ctx, e.id, today, dbx));
    if (e.accidents) add("registre-des-accidents-benins.pdf", () => accidentsPdf(ctx, e.id, today, dbx));
    if (e.gear) add("equipements-remis-aux-salaries.pdf", () => workGearPdf(ctx, e.id, today, dbx));
    for (const v of versions.filter((x) => x.establishmentId === e.id))
      add(`document-unique-version-${v.versionNo}.pdf`, async () =>
        duerpPdf((await getDuerpVersion(ctx, e.id, v.versionNo, dbx))!),
      );
  }
  return out;
}

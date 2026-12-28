import { rangerParNom } from "@/lib/format/ordre";
import { and, asc, eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { isUuid, requireAllEstablishments, requireEstablishment } from "@/lib/services/core/scope";
import { importSalesFile } from "@/lib/services/finance/sales";
import {
  convertWithMapping,
  headerSignature,
  isAltairFormat,
  mappingProblems,
  readMapping,
  sniffCsv,
  suggestMapping,
  type SalesMapping,
} from "@/lib/imports/sales-mapping";
import { normalizeHeader, type ImportIssue } from "@/lib/imports/sales-csv";
import type { SalesFormatChoice } from "@/lib/imports/sales-format";
import { DomainError } from "@/lib/errors";

/**
 * Import automatique des fichiers de caisse (v0.102) : un fichier au format ALTAIR passe directement ; un autre export
 * est reconnu par la signature de ses en-têtes et converti avec le profil enregistré, sans aucune saisie ; un export
 * inconnu demande une seule fois l'association des colonnes, qui est ensuite mémorisée. Droit « sales.import ».
 */
export class ImportProfileError extends DomainError {}

type ImportOk = {
  ok: true;
  batchId: string;
  rows: number;
  totals: { ht: string; ttc: string; vat: string };
  warnings: ImportIssue[];
  format: "v1" | "v2";
  payments: number;
  profile: { id: string; name: string } | null;
};
type ImportKo = {
  ok: false;
  errors: ImportIssue[];
  warnings: ImportIssue[];
  profile?: { id: string; name: string } | null;
};
type NeedsMapping = {
  ok: false;
  needsMapping: true;
  headers: string[];
  sample: string[][];
  rowCount: number;
  suggestion: SalesMapping;
  errors: ImportIssue[];
  warnings: ImportIssue[];
};
export type AutoImportOutcome = ImportOk | ImportKo | NeedsMapping;

export async function listImportProfiles(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.view");
  const P = schema.salesImportProfiles;
  return dbx
    .select()
    .from(P)
    .where(eq(P.organizationId, ctx.organizationId))
    .orderBy(asc(P.name))
    .then((l) => rangerParNom(l, (x) => x.name));
}

async function findBySignature(ctx: AccessContext, signature: string, dbx: DB) {
  const P = schema.salesImportProfiles;
  const [p] = await dbx
    .select()
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.headerSignature, signature)));
  return p ?? null;
}

export async function deleteImportProfile(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.import");
  if (!isUuid(id)) throw new ImportProfileError("Profil introuvable.", { code: "introuvable" });
  const P = schema.salesImportProfiles;
  const [p] = await dbx
    .select()
    .from(P)
    .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
  if (!p) throw new ImportProfileError("Profil introuvable.", { code: "introuvable" });
  await requireAllEstablishments(ctx, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(P).where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "sales.profile_delete",
      entityType: "sales_import_profile",
      entityId: id,
      before: { name: p.name, mapping: p.mapping },
    });
  });
}

/** Convertit avec une association puis importe (tous les contrôles v2) ; mémorise l'association si demandé. */
export async function importWithMapping(
  ctx: AccessContext,
  input: {
    establishmentId: string;
    fileName: string;
    content: string;
    today: string;
    mapping: SalesMapping;
    remember?: { name: string } | null;
    profileId?: string | null;
  },
  dbx: DB = defaultDb,
): Promise<ImportOk | ImportKo> {
  assertPermission(ctx, "sales.import");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const conv = convertWithMapping(input.content, input.mapping);
  if (conv.errors.length) return { ok: false, errors: conv.errors.slice(0, 200), warnings: conv.warnings };
  const r = await importSalesFile(
    ctx,
    {
      establishmentId: input.establishmentId,
      fileName: input.fileName,
      content: conv.content,
      today: input.today,
      format: "v2",
      mappedExport: true,
    },
    dbx,
  );
  if (!r.ok) return { ok: false, errors: r.errors, warnings: [...conv.warnings, ...r.warnings] };
  const headers = sniffCsv(input.content).headers;
  const signature = headerSignature(headers);
  const P = schema.salesImportProfiles;
  const profile = await dbx.transaction(async (tx) => {
    let profile: { id: string; name: string } | null = null;
    if (input.profileId) {
      const [p] = await tx
        .update(P)
        .set({ useCount: sql`${P.useCount} + 1`, lastUsedAt: new Date() })
        .where(and(eq(P.id, input.profileId), eq(P.organizationId, ctx.organizationId)))
        .returning({ id: P.id, name: P.name });
      profile = p ?? null;
    } else if (input.remember) {
      const name = input.remember.name.trim().slice(0, 80) || "Export de caisse";
      const [p] = await tx
        .insert(P)
        .values({
          organizationId: ctx.organizationId,
          name,
          headerSignature: signature,
          headers,
          mapping: input.mapping,
          useCount: 1,
          lastUsedAt: new Date(),
          createdBy: ctx.userId,
        })
        .onConflictDoUpdate({
          target: [P.organizationId, P.headerSignature],
          set: {
            name,
            headers,
            mapping: input.mapping,
            updatedAt: new Date(),
            useCount: sql`${P.useCount} + 1`,
            lastUsedAt: new Date(),
          },
        })
        .returning({ id: P.id, name: P.name });
      profile = p ?? null;
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "sales.profile_save",
        entityType: "sales_import_profile",
        entityId: profile?.id ?? null,
        after: { name, headers, mapping: input.mapping },
      });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "sales.import_mapped",
      entityType: "sales_import_batch",
      entityId: r.batchId,
      after: { fileName: input.fileName, profile: profile?.name ?? null, mapping: input.mapping, rows: r.rows },
    });
    return profile;
  });
  return { ...r, warnings: [...conv.warnings, ...r.warnings], profile };
}

const DETAIL_TARGETS = new Set([
  "date_heure",
  "heure",
  "produit",
  "code_article",
  "quantite",
  "serveur",
  "table",
  "service",
  "canal",
  "remise_ttc",
  "offert_ttc",
  "ligne",
]);
/**
 * Un fichier lisible en ALTAIR v1 (colonnes obligatoires reconnues) mais sans `type_ligne`, qui porte des colonnes de détail
 * (produit, quantité, serveur, heure…), perdrait ce détail en v1 : il passe par le profil ou l'association, comme un export.
 */
function losesDetail(headers: readonly string[]): boolean {
  if (headers.some((h) => normalizeHeader(h) === "type_ligne")) return false;
  return Object.keys(suggestMapping(headers).columns).some((k) => DETAIL_TARGETS.has(k));
}

/**
 * Point d'entrée unique de l'import : format ALTAIR (sans détail perdu) → import direct ; export reconnu → profil appliqué sans saisie ;
 * export inconnu → association à valider (suggestion d'après les noms de colonnes).
 */
export async function autoImportSales(
  ctx: AccessContext,
  input: { establishmentId: string; fileName: string; content: string; today: string; format?: SalesFormatChoice },
  dbx: DB = defaultDb,
): Promise<AutoImportOutcome> {
  assertPermission(ctx, "sales.import");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const sniff = sniffCsv(input.content);
  if (
    (input.format && input.format !== "auto") ||
    sniff.errors.length ||
    (isAltairFormat(sniff.headers) && !losesDetail(sniff.headers))
  ) {
    const r = await importSalesFile(ctx, input, dbx);
    return r.ok ? { ...r, profile: null } : r;
  }
  const profile = await findBySignature(ctx, headerSignature(sniff.headers), dbx);
  const mapping = profile ? readMapping(profile.mapping) : null;
  if (profile && mapping && !mappingProblems(mapping, sniff.headers).length) {
    return importWithMapping(ctx, { ...input, mapping, profileId: profile.id }, dbx).then((r) =>
      r.ok ? r : { ...r, profile: { id: profile.id, name: profile.name } },
    );
  }
  return {
    ok: false,
    needsMapping: true,
    headers: sniff.headers,
    sample: sniff.sample,
    rowCount: sniff.rowCount,
    suggestion: mapping ?? suggestMapping(sniff.headers),
    errors: [],
    warnings: [],
  };
}

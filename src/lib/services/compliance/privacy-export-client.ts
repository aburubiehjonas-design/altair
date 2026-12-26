import { and, eq } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { type ZipEntry } from "@/lib/files/zip";
import { writeAudit } from "@/lib/services/core/audit";
import { todayParis } from "@/lib/web/scope";
import { lecteurReel } from "@/lib/services/core/assistance-guard";
import {
  type PersonalExport,
  checkRequest,
  json,
  requestsCsv,
  readme,
  CUSTOMER_EXPORT_TABLES,
  slug,
} from "@/lib/services/compliance/privacy-export-commun";
import { isUuid, PrivacyError, P } from "@/lib/services/compliance/privacy-commun";
import {
  attenteDuClient,
  demandesDuClient,
  devisDuClient,
  reservationsDuClient,
  type Dossier,
} from "@/lib/services/compliance/privacy-export-client-demandes";
import {
  campagnesDuClient,
  fideliteDuClient,
  whatsappDuClient,
} from "@/lib/services/compliance/privacy-export-client-fidelite";

/**
 * Export RGPD d'un client : fiche (consentements, anonymisation), réservations, devis, demandes commerciales, campagnes reçues.
 * privacy.manage ET customers.manage, et accès à toute l'organisation (un export complet est impossible pour un périmètre limité, K-137).
 * Montants repris tels qu'en base (texte), sans conversion en nombre à virgule flottante.
 */
export async function exportCustomerData(
  ctx: AccessContext,
  customerId: string,
  opts: { requestId?: string | null; ip?: string | null } = {},
  dbx: DB = defaultDb,
): Promise<PersonalExport> {
  assertPermission(ctx, "privacy.manage");
  assertPermission(ctx, "customers.manage");
  if (ctx.establishmentIds !== null) throw new PermissionDeniedError("establishment");
  if (!isUuid(customerId)) throw new PrivacyError("Client introuvable.", { code: "introuvable" });
  const org = ctx.organizationId;
  const [c] = await dbx
    .select()
    .from(schema.customers)
    .where(and(eq(schema.customers.id, customerId), eq(schema.customers.organizationId, org)));
  if (!c) throw new PrivacyError("Client introuvable.", { code: "introuvable" });
  const requestId = await checkRequest(ctx, opts.requestId, { customerId: c.id }, dbx);
  const entries: ZipEntry[] = [json("fiche.json", c)];
  const estName = new Map(
    (
      await dbx
        .select({ id: schema.establishments.id, name: schema.establishments.name })
        .from(schema.establishments)
        .where(eq(schema.establishments.organizationId, org))
    ).map((x) => [x.id, x.name]),
  );
  const dossier: Dossier = { org, c, estName, dbx };
  const reservations = await reservationsDuClient(dossier);
  entries.push(
    ...reservations.entries,
    ...(await devisDuClient(dossier)),
    ...(await demandesDuClient(dossier)),
    ...(await attenteDuClient(dossier, reservations.reservees)),
    ...(await campagnesDuClient(dossier)),
    ...(await whatsappDuClient(dossier)),
    ...(await fideliteDuClient(dossier)),
  );

  entries.push(await requestsCsv(ctx, eq(P.customerId, c.id), dbx));
  entries.unshift(
    await readme(
      ctx,
      dbx,
      c.anonymizedAt ? "client anonymisé" : `client ${[c.firstName, c.lastName].filter(Boolean).join(" ")}`,
      CUSTOMER_EXPORT_TABLES,
      [
        "notes de l'équipe et suivi des demandes : à relire avant remise, ils peuvent parler d'une autre personne",
        ...(c.anonymizedAt
          ? [
              `fiche anonymisée le ${c.anonymizedAt.toISOString()} : seules les données restantes figurent dans l'export`,
            ]
          : []),
      ],
    ),
  );

  const fileName = `rgpd-client-${slug(c.anonymizedAt ? "anonymise" : `${c.firstName ?? ""}-${c.lastName}`)}-${todayParis()}.zip`;
  await dbx.transaction(async (tx) => {
    await tx.insert(schema.fileDownloads).values({
      organizationId: org,
      userId: lecteurReel(ctx),
      source: "privacy_export",
      entityId: c.id,
      fileName,
      sensitivity: "confidentiel",
      disposition: "zip",
      ip: opts.ip ?? null,
    });
    await writeAudit(tx, {
      organizationId: org,
      userId: ctx.userId,
      action: "privacy.export_customer",
      entityType: "customer",
      entityId: c.id,
      after: { customerId: c.id, requestId, files: entries.length },
      ip: opts.ip ?? null,
    });
  });
  return { fileName, entries, count: entries.length };
}

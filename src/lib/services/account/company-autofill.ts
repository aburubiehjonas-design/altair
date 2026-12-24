/**
 * Fiche d'établissement remplie depuis le SIRET (annuaire public des entreprises) : la seule saisie est le SIRET.
 * Ne remplace jamais une information déjà renseignée par le restaurant (seuls les champs vides sont remplis) ;
 * la raison sociale n'est reprise que tant que la société n'a pas de SIREN. Tout est tracé dans l'audit.
 */
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { lookupCompanyFacts, type CompanyFacts } from "@/lib/structure/company-facts";
import {
  lookupSiret,
  DirectoryError,
  type DirectoryFetcher,
  type DirectoryRecord,
} from "@/lib/structure/company-directory";
import { compactDigits } from "@/lib/structure/identifiers";
import { isNaf2025, isOutdatedApe } from "@/lib/structure/naf";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";

export { DirectoryError };

export const PREFILL_LABELS: Record<string, string> = {
  siret: "SIRET",
  addressLine: "adresse",
  postalCode: "code postal",
  city: "commune",
  apeCode: "code APE",
  idcc: "convention collective",
  legalName: "raison sociale",
  siren: "SIREN",
  representativeName: "représentant légal",
};

export async function prefillEstablishmentFromSiret(
  ctx: AccessContext,
  establishmentId: string,
  siretRaw: string,
  dbx: DB = defaultDb,
  fetcher?: DirectoryFetcher,
): Promise<{ filled: string[]; record: DirectoryRecord }> {
  assertPermission(ctx, "structure.manage");
  const vu = await requireEstablishment(ctx, establishmentId, dbx);
  const record = await lookupSiret(siretRaw, fetcher);
  if (!record)
    throw new DirectoryError(
      "Aucun établissement ne porte ce SIRET dans l'annuaire public des entreprises : vérifiez le numéro.",
    );
  const E = schema.establishments,
    C = schema.companies;
  let filled: string[] = [];
  await dbx.transaction(async (tx) => {
    // Fiche relue en la tenant après la réponse de l'annuaire (C12-053) : ce qui a été saisi entre-temps est gardé.
    // Même ordre que « Mentions employeur » : la société, puis l'établissement.
    const [company] = await tx
      .select()
      .from(C)
      .where(and(eq(C.id, vu.companyId), eq(C.organizationId, ctx.organizationId)))
      .for("no key update");
    const [est] = await tx
      .select()
      .from(E)
      .where(and(eq(E.id, vu.id), eq(E.organizationId, ctx.organizationId)))
      .for("no key update");
    if (!est) throw new DirectoryError("Établissement introuvable.");
    const estSet: Partial<typeof E.$inferInsert> = {};
    if (compactDigits(est.siret) !== record.siret) estSet.siret = record.siret;
    for (const k of ["addressLine", "postalCode", "city", "apeCode", "idcc"] as const)
      if (!est[k] && record[k]) estSet[k] = record[k];
    // Ancien code APE (NAF rév. 2) : remplacé par celui que l'INSEE a attribué le 1er janvier 2027.
    if (isOutdatedApe(est.apeCode) && isNaf2025(record.apeCode)) estSet.apeCode = record.apeCode;
    const coSet: Partial<typeof C.$inferInsert> = {};
    if (company && !company.siren) {
      coSet.siren = record.siren;
      if (record.legalName) coSet.legalName = record.legalName.slice(0, 160);
    }
    const hr = { ...(company?.hrSettings ?? {}) };
    if (company && record.leader && !hr.representativeName?.trim()) {
      hr.representativeName = record.leader.name;
      if (!hr.representativeTitle?.trim() && record.leader.title) hr.representativeTitle = record.leader.title;
      coSet.hrSettings = hr;
    }
    filled = [
      ...Object.keys(estSet),
      ...Object.keys(coSet).filter((k) => k !== "hrSettings"),
      ...(coSet.hrSettings ? ["representativeName"] : []),
    ];
    if (Object.keys(estSet).length)
      await tx
        .update(E)
        .set(estSet)
        .where(and(eq(E.id, est.id), eq(E.organizationId, ctx.organizationId)));
    if (company && Object.keys(coSet).length)
      await tx
        .update(C)
        .set(coSet)
        .where(and(eq(C.id, company.id), eq(C.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "establishment.prefill_siret",
      entityType: "establishment",
      entityId: est.id,
      before: {
        siret: est.siret,
        addressLine: est.addressLine,
        postalCode: est.postalCode,
        city: est.city,
        apeCode: est.apeCode,
        idcc: est.idcc,
      },
      after: { source: "recherche-entreprises.api.gouv.fr", filled, closed: record.closed },
    });
  });
  return { filled, record };
}

/**
 * Formulaires « Structure et administration » et « Mentions employeur » (v0.282) : dès qu'un SIRET (ou un SIREN) valide est tapé,
 * l'annuaire public renvoie la fiche complète ; le navigateur remplit les champs, qui restent modifiables. Rien n'est enregistré
 * ici (lecture d'une donnée publique) : l'enregistrement passe par le bouton du formulaire, audité.
 */
export async function lookupCompanyForForm(
  ctx: AccessContext,
  raw: string,
  fetcher?: DirectoryFetcher,
): Promise<CompanyFacts> {
  if (!hasPermission(ctx, "structure.manage")) assertPermission(ctx, "team.manage");
  const facts = await lookupCompanyFacts(raw, fetcher);
  if (!facts)
    throw new DirectoryError(
      "Aucune entreprise ne porte ce numéro dans l'annuaire public des entreprises : vérifiez-le.",
    );
  return facts;
}

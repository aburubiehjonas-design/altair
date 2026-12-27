/** Dossier salarié numérique (v0.101) : pièces reçues, signées ou manquantes. */
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { addDays } from "@/lib/team/planning";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { dossierCompletion, dossierItems } from "@/lib/team/dossier";
import { NOT_GENERATED } from "@/lib/team/documents";
import { nextMedicalVisit } from "@/lib/team/medical-visit";
import { nightWorkersForVisits } from "@/lib/services/team/holiday-rights";

import { todayParis, load } from "@/lib/services/team/hr-documents-commun";

/** Pièces propres à une embauche ; les autres (identité, santé) suivent la personne. */
const HIRE_FILES: ReadonlySet<string> = new Set(["contrat", "dpae", "dpae_preparee", "fin_contrat"]);
/** Un contrat ou une DPAE se préparent un peu avant le premier jour. */
const PAPERS_BEFORE_HIRE_DAYS = 30;

/** Pièces du dossier, calculées sans saisie depuis la fiche, les fichiers et les signatures. Santé : seulement avec team.sensitive. */
export async function employeeDossier(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const { e, chains } = await load(ctx, employeeId, dbx);
  const sensitive = hasPermission(ctx, "team.sensitive");
  const files = await dbx
    .select({
      id: schema.employeeFiles.id,
      category: schema.employeeFiles.category,
      createdAt: schema.employeeFiles.createdAt,
    })
    .from(schema.employeeFiles)
    .where(and(eq(schema.employeeFiles.organizationId, ctx.organizationId), eq(schema.employeeFiles.employeeId, e.id)));
  const sigs = await dbx
    .select({
      kind: schema.signatureRequests.kind,
      status: schema.signatureRequests.status,
      contractId: schema.signatureRequests.contractId,
      fileId: schema.signatureRequests.fileId,
      createdAt: schema.signatureRequests.createdAt,
    })
    .from(schema.signatureRequests)
    .where(
      and(
        eq(schema.signatureRequests.organizationId, ctx.organizationId),
        eq(schema.signatureRequests.employeeId, e.id),
      ),
    );
  const chain = chains[0];
  const last = chain?.versions[chain.versions.length - 1];
  // Contrat : seule la signature du contrat en cours (dernière embauche) compte.
  // Réembauche : le contrat, la DPAE et le solde de tout compte de l'emploi d'avant ne valent pas pour celui-ci (C02-227).
  const hiredFrom = chain && chains.length > 1 ? addDays(chain.root.startDate, -PAPERS_BEFORE_HIRE_DAYS) : null;
  const ofThisHire = (at: Date) => !hiredFrom || todayParis(at) >= hiredFrom;
  // Un solde de tout compte dit son contrat : celui d'un emploi d'avant peut être signé après la réembauche (C12-208).
  const ofOtherHire = (x: (typeof sigs)[number]) =>
    x.kind === "contrat"
      ? x.contractId !== chain?.root.id
      : x.kind === "solde_tout_compte" &&
        (x.contractId ? !chain?.versions.some((v) => v.id === x.contractId) : !ofThisHire(x.createdAt));
  const forCurrent = sigs.filter((x) => !ofOtherHire(x));
  const signedForOther = new Set(sigs.filter(ofOtherHire).flatMap((x) => x.fileId ?? []));
  const categories = files
    .filter((f) => !HIRE_FILES.has(f.category) || (ofThisHire(f.createdAt) && !signedForOther.has(f.id)))
    .map((f) => f.category);
  const night = sensitive && (await nightWorkersForVisits(ctx, [e], todayParis(), todayParis(), dbx)).has(e.id);
  const items = dossierItems({
    today: todayParis(),
    hasEmail: !!e.email,
    hasNir: !!e.socialSecurityEnc,
    hasIban: !!e.ibanEnc,
    hasEmergency: !!(e.emergencyContact || e.emergencyPhone),
    nationality: e.nationality,
    // Titre de travail : donnée réservée (ADR-095). Sans ce droit la ligne n'existe pas, elle dirait déjà que la personne
    // en a un ; la fiche masquait la date, le dossier la montrait (C02-132).
    workPermitType: sensitive ? e.workPermitType : null,
    workPermitExpiry: sensitive ? e.workPermitExpiry : null,
    medicalVisitDate: sensitive ? e.medicalVisitDate : undefined,
    medicalVisitNext: sensitive
      ? nextMedicalVisit({
          last: e.medicalVisitDate,
          next: e.medicalVisitNextDue,
          reinforced: e.reinforcedMedical,
          disability: e.disability,
          night,
        })?.on
      : undefined,
    fileCategories: [...new Set(categories)].filter((c) => c !== "sante" || sensitive),
    signedKinds: forCurrent.filter((x) => x.status === "signe").map((x) => x.kind),
    pendingKinds: forCurrent.filter((x) => x.status === "en_attente").map((x) => x.kind),
    hasContract: !!chain && !NOT_GENERATED[chain.root.kind],
    contractKind: last?.kind ?? null,
    contractEnd: last?.endDate ?? null,
    hiredOn: chain?.root.startDate ?? null,
    // La date limite d'un mineur dirait son âge à qui ne lit pas les données de santé.
    birthDate: sensitive ? e.birthDate : null,
  });
  return { items, ...dossierCompletion(items) };
}

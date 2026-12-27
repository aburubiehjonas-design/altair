/**
 * Documents RH générés (lot 4, étape 4) : contrat, avenant, attestation employeur, certificat de travail.
 * Générés à la demande depuis la fiche salarié, sans saisie supplémentaire ; génération tracée dans l'audit.
 */
import { nomFichier } from "@/lib/format/sans-accent";
import { and, desc, eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { renderPdf } from "@/lib/documents/pdf";
import { chainToday, endedChains } from "@/lib/team/hr";
import { HR_DOC_INPUTS, HR_DOC_LABELS, missingFor, type HrDocKind } from "@/lib/team/documents";
import { initialsOf } from "@/lib/documents/drawn-signature";
import { TrameError, trameDocx } from "@/lib/team/contract-trames";
import { writeAudit } from "@/lib/services/core/audit";

import {
  HrDocumentError,
  todayParis,
  load,
  trameFor,
  toData,
  notStarted,
  withNir,
  type DocOptions,
} from "@/lib/services/team/hr-documents-commun";
import { contractDocument, attestationDocument, type DocRequest } from "@/lib/services/team/hr-documents-contrats";
import { inputDocument } from "@/lib/services/team/hr-documents-saisies";
import { withCompanyMarks } from "@/lib/services/team/hr-employeur";

export {
  DOC_OPTION_KEYS,
  HrDocumentError,
  employerOf,
  getEmployer,
  loadEmployer,
  type DocOptions,
} from "@/lib/services/team/hr-documents-commun";
export * from "@/lib/services/team/hr-employeur";
export * from "@/lib/services/team/hr-documents-disponibles";
export * from "@/lib/services/team/hr-dossier";

export async function generateHrDocument(
  ctx: AccessContext,
  employeeId: string,
  kind: HrDocKind,
  contractId: string | null,
  dbx: DB = defaultDb,
  options: DocOptions = {},
) {
  assertPermission(ctx, "team.manage");
  return generate(ctx, employeeId, kind, contractId, dbx, options);
}

/**
 * Espace salarié : le salarié télécharge lui-même son attestation employeur (et son certificat de travail après son départ).
 * Le contrat et les avenants lui sont remis signés par la direction (fichiers de sa fiche).
 */
export async function generateOwnDocument(
  ctx: AccessContext,
  kind: "attestation" | "certificat" | "acompte",
  dbx: DB = defaultDb,
  options: DocOptions = {},
) {
  assertPermission(ctx, "self.view");
  const [me] = await dbx
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.userId, ctx.userId)))
    .orderBy(sql`${schema.employees.archivedAt} IS NULL DESC`, desc(schema.employees.createdAt))
    .limit(1);
  if (!me) throw new HrDocumentError("Votre compte n'est relié à aucune fiche salarié.");
  let contractId: string | null = null;
  if (kind === "certificat") {
    const { chains } = await load(ctx, me.id, dbx);
    // Réembauché : le certificat est celui du dernier emploi terminé (C12-208).
    const t = todayParis();
    contractId = (endedChains(chains, t)[0] ?? chainToday(chains, t))?.root.id ?? null;
  }
  return generate(ctx, me.id, kind, contractId, dbx, options);
}

/**
 * AP2-08 (audit applis v0.705, v0.741) : l'attestation employeur peut-elle être générée tout de suite ? Avant, « Générer »
 * ouvrait une page de texte brut (erreur 422) qui accusait la fiche du salarié alors qu'il manquait souvent le SIRET ou le
 * représentant de l'établissement. Renvoie null si tout est prêt, sinon la raison en clair, montrée à côté du bouton grisé.
 */
export async function ownAttestationBlocker(ctx: AccessContext, dbx: DB = defaultDb): Promise<string | null> {
  assertPermission(ctx, "self.view");
  const [me] = await dbx
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.userId, ctx.userId)))
    .orderBy(sql`${schema.employees.archivedAt} IS NULL DESC`, desc(schema.employees.createdAt))
    .limit(1);
  if (!me) return "Votre compte n'est relié à aucune fiche salarié.";
  const { employer, person, chains } = await load(ctx, me.id, dbx);
  const missing = missingFor("attestation", employer, person, null);
  if (missing.length)
    return `Votre responsable doit d'abord compléter les informations de l'établissement : ${missing.join(" ; ")}.`;
  const t = todayParis();
  const chain = chainToday(chains, t);
  if (!chain) return "Aucun contrat n'est encore enregistré sur votre fiche : votre responsable doit l'ajouter.";
  return notStarted(chain.root.startDate, t);
}

async function generate(
  ctx: AccessContext,
  employeeId: string,
  kind: HrDocKind,
  contractId: string | null,
  dbx: DB,
  options: DocOptions = {},
) {
  const loaded = await load(ctx, employeeId, dbx);
  const { e, employer } = loaded;
  // NIR et numéro de titre de travail : réservés au droit « données sensibles » ou au salarié lui-même ; sinon le
  // document garde un champ à compléter à la main.
  const mayReadSensitive = hasPermission(ctx, "team.sensitive") || (!!e.userId && e.userId === ctx.userId);
  const base = mayReadSensitive ? loaded.person : { ...loaded.person, workPermitNumber: null };
  const person =
    (kind === "contrat" || kind === "avenant") && mayReadSensitive ? withNir(base, e.socialSecurityEnc) : base;
  const t = todayParis();
  const now = new Date();
  const g: DocRequest = { ctx, dbx, loaded, person, kind, contractId, options, today: t, now };
  const contractual = kind === "contrat" || kind === "avenant" || kind === "certificat";
  const made =
    HR_DOC_INPUTS[kind] || kind === "renouvellement_essai"
      ? await inputDocument(g)
      : { blocks: contractual ? await contractDocument(g) : await attestationDocument(g), titleSuffix: "" };
  const { titleSuffix } = made;
  const fileName = `${nomFichier(HR_DOC_LABELS[kind])}-${nomFichier(`${e.firstName}-${e.lastName}`)}-${titleSuffix ? nomFichier(titleSuffix) : t}.pdf`;
  const marked = await withCompanyMarks(ctx.organizationId, loaded.companyId, made.blocks, options, dbx);
  const sig = marked.sig;
  // v0.286 : paraphes de l'employeur et du salarié en bas de chaque page des contrats et avenants.
  let initials: string | undefined;
  if (kind === "contrat" || kind === "avenant") {
    const [mine] = await dbx
      .select({ initials: schema.employeeSignatures.initials })
      .from(schema.employeeSignatures)
      .where(
        and(
          eq(schema.employeeSignatures.organizationId, ctx.organizationId),
          eq(schema.employeeSignatures.employeeId, e.id),
        ),
      );
    const boss = sig?.initials ?? initialsOf(sig?.signerName ?? employer.representativeName);
    initials = [boss, mine?.initials ?? initialsOf(e.firstName, e.lastName)].filter(Boolean).join(" · ") || undefined;
  }
  const bytes = await renderPdf(marked.blocks, {
    title: `${HR_DOC_LABELS[kind]} · ${e.firstName} ${e.lastName}`,
    author: employer.companyName,
    footer: `${employer.companyName} · ${HR_DOC_LABELS[kind]} · ${e.firstName} ${e.lastName}`,
    initials,
  });
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "document.generate",
    entityType: "employee",
    entityId: e.id,
    after: {
      kind,
      contractId,
      fileName,
      ...(kind === "avertissement" ? { warningKind: options.warningKind, rank: options.rank, date: options.date } : {}),
    },
  });
  return {
    bytes,
    fileName,
    info: {
      title: `${HR_DOC_LABELS[kind]} · ${e.firstName} ${e.lastName}${titleSuffix}`,
      companyName: employer.companyName,
      representative: employer.representativeName || employer.companyName,
      establishmentId: e.establishmentId,
      email: e.email,
      firstName: e.firstName,
      lastName: e.lastName,
    },
  };
}

/** CDI rempli au format Word, depuis la trame de l'établissement (mêmes contrôles que le PDF). */
export async function generateContractDocx(
  ctx: AccessContext,
  employeeId: string,
  contractId: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const loaded = await load(ctx, employeeId, dbx);
  const { e, employer, chains } = loaded;
  const chain = chains.find((ch) => ch.root.id === contractId);
  if (!chain) throw new HrDocumentError("Contrat introuvable.", { code: "introuvable" });
  const trame = await trameFor(toData(chain.root), dbx, ctx.organizationId, e.establishmentId);
  if (!trame)
    throw new HrDocumentError(
      "Pas de trame déposée par l'établissement pour ce contrat (CDI d'un poste de la liste, 35, 39 ou 42 h).",
    );
  const person = hasPermission(ctx, "team.sensitive") ? withNir(loaded.person, e.socialSecurityEnc) : loaded.person;
  const t = todayParis();
  let bytes: Uint8Array;
  try {
    bytes = trameDocx(trame.bytes, {
      employer,
      person,
      contract: toData(chain.root),
      today: t,
      trameTitle: trame.trameTitle,
    });
  } catch (err) {
    if (err instanceof TrameError) throw new HrDocumentError(err.message);
    throw err;
  }
  const fileName = `contrat-${nomFichier(`${e.firstName}-${e.lastName}`)}-${t}.docx`;
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "document.generate",
    entityType: "employee",
    entityId: e.id,
    after: { kind: "contrat", contractId, fileName, format: "docx" },
  });
  return { bytes, fileName };
}

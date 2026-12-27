/**
 * Documents RH générés (lot 4, étape 4) : contrat, avenant, attestation employeur, certificat de travail.
 * Générés à la demande depuis la fiche salarié, sans saisie supplémentaire ; génération tracée dans l'audit.
 */
import { secteurParDefaut } from "@/lib/team/secteur-mobilite";
import { fusionner } from "@/lib/web/saisie-fusion";
import { nomFichier } from "@/lib/format/sans-accent";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { isCalendarDay } from "@/lib/format/date-heure";
import { and, desc, eq, gte, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { absenceWhileEmployed, expectedShift } from "@/lib/services/team/expected-shifts";
import { addDays } from "@/lib/team/planning";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { dossierCompletion, dossierItems } from "@/lib/team/dossier";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { open as openSecret } from "@/lib/auth/secret-box";
import { D } from "@/lib/finance";
import {
  SETTLEMENT_LINES,
  WARNING_KINDS,
  advanceRequestDoc,
  finalSettlementDoc,
  timesheetDoc,
  cdiDoc,
  extraDoc,
  hoursAmendmentDoc,
  titleAmendmentDoc,
  trialEndDoc,
  trialNotice,
  trialRenewalDoc,
  warningDoc,
  workAttestationDoc,
} from "@/lib/team/templates";
import {
  categoryLabel,
  chainToday,
  contractChains,
  contractKindLabel,
  versionInPeriod,
  versionToday,
} from "@/lib/team/hr";
import { monthDays, timesheetDays } from "@/lib/team/timesheet";
import {
  HR_DOC_INPUTS,
  HR_DOC_LABELS,
  NOT_GENERATED,
  amendmentDoc,
  certificateDoc,
  contractDoc,
  missingFor,
  trialRenewalBlocked,
  type ContractData,
  type Employer,
  type HrDocKind,
  type Person,
} from "@/lib/team/documents";
import { apeField, siretField } from "@/lib/structure/identifiers-champs";
import { departmentOf } from "@/lib/structure/company-facts";
import { changerMentionsRestaurant, estChampRestaurant, mentionsRestaurant } from "@/lib/team/mentions-restaurant";
import { mentionInvraisemblable } from "@/lib/team/mentions-controle";
import {
  DrawnSignatureError,
  cleanInitials,
  initialsOf,
  parseDrawnSignature,
  parseStampImage,
  withEmployerSignature,
} from "@/lib/documents/drawn-signature";
import { TRAME_WEEKLY_HOURS, TrameError, trameBlocks, trameDocx, trameMissing } from "@/lib/team/contract-trames";
import { avantComme, writeAudit } from "@/lib/services/core/audit";
import { coversCompany, requireEstablishment, requireWholeCompany } from "@/lib/services/core/scope";
import { withAgreedEnds } from "@/lib/services/team/contract-terms";
import { trameForPosition } from "@/lib/services/team/contract-trames";
import { nextMedicalVisit } from "@/lib/team/medical-visit";
import { sameSigner } from "@/lib/team/signataire";
import { extensionText } from "@/lib/team/trial-extension";
import { renewedTrialEnds, trialExtension } from "@/lib/services/team/trial-renewals";
import { DomainError } from "@/lib/errors";

export class HrDocumentError extends DomainError {}
const todayParis = (at = new Date()) => at.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;

/** Mentions employeur d'un établissement et de sa société, déjà lus. */
export function employerOf(
  establishment: typeof schema.establishments.$inferSelect,
  company: Pick<typeof schema.companies.$inferSelect, "legalName" | "legalForm" | "siren" | "hrSettings">,
): Employer {
  const h = company.hrSettings ?? {};
  const address =
    [establishment.addressLine, [establishment.postalCode, establishment.city].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", ") || null;
  return {
    companyName: company.legalName,
    legalForm: company.legalForm,
    siren: company.siren,
    siret: establishment.siret,
    apeCode: establishment.apeCode,
    establishmentName: establishment.name,
    address,
    city: establishment.city,
    representativeName: h.representativeName ?? null,
    representativeTitle: h.representativeTitle ?? null,
    representativeCivility: h.representativeCivility ?? null,
    rcsCity: h.rcsCity ?? null,
    mobilityDefault: secteurParDefaut(departmentOf(establishment.postalCode ?? null), establishment.city),
    // C07-110 : URSSAF, santé au travail, secteur et caméras sont ceux du restaurant (URSSAF déduite de l'adresse à défaut).
    ...mentionsRestaurant(h, establishment),
    pensionFund: h.pensionFund ?? null,
    healthInsurer: h.healthInsurer ?? null,
    welfareFund: h.welfareFund ?? null,
  };
}

export async function getEmployer(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  return loadEmployer(ctx, establishmentId, dbx);
}

export async function loadEmployer(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx
    .select({ e: schema.establishments, c: schema.companies })
    .from(schema.establishments)
    .innerJoin(schema.companies, eq(schema.companies.id, schema.establishments.companyId))
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)),
    );
  if (!r) throw new HrDocumentError("Établissement introuvable.", { code: "introuvable" });
  return { employer: employerOf(r.e, r.c), establishment: r.e, company: r.c };
}

const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
export const employerSchema = z.object({
  representativeName: opt(120),
  representativeTitle: opt(80),
  urssaf: opt(80),
  representativeCivility: z
    .enum(["Monsieur", "Madame", ""])
    .optional()
    .nullable()
    .transform((v) => v || null),
  rcsCity: opt(60),
  urssafNumber: opt(40),
  mobilityArea: opt(200),
  pensionFund: opt(120),
  healthInsurer: opt(120),
  welfareFund: opt(120),
  occupationalHealth: opt(160),
  // v0.338 : codes demandés par le fichier DPAE officiel (code URSSAF et code du service de santé au travail, 3 caractères chacun).
  urssafCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^([0-9A-Z]{3})?$/, "Code URSSAF : 3 caractères.")
    .optional()
    .nullable()
    .transform((v) => v || null),
  occupationalHealthCode: z
    .string()
    .trim()
    .regex(/^(\d{3})?$/, "Code du service de santé au travail : 3 chiffres.")
    .optional()
    .nullable()
    .transform((v) => v || null),
  /** Caméras dans l'établissement (RH-003) : « non » retire la clause vidéo des contrats ALTAIR. */
  videoSurveillance: z
    .enum(["oui", "non", ""])
    .optional()
    .nullable()
    .transform((v) => v || null),
  siret: siretField,
  apeCode: apeField,
  addressLine: opt(160),
  postalCode: opt(10),
  city: opt(80),
});

/** Mentions employeur : représentant et caisses (société), SIRET, APE et adresse (établissement). */
export async function updateEmployer(
  ctx: AccessContext,
  establishmentId: string,
  input: z.input<typeof employerSchema>,
  dbx: DB = defaultDb,
  opts: {
    keepEstablishment?: boolean;
    /** Champs que la personne n'a pas touchés : ils gardent la valeur enregistrée entre-temps (C07-017). */
    untouched?: ReadonlySet<string>;
  } = {},
) {
  assertPermission(ctx, "team.manage");
  const { company: owner } = await getEmployer(ctx, establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    // Société verrouillée avant la lecture : deux fiches enregistrées en même temps s'ajoutent au lieu de s'écraser.
    await tx
      .select({ id: schema.companies.id })
      .from(schema.companies)
      .where(and(eq(schema.companies.id, owner.id), eq(schema.companies.organizationId, ctx.organizationId)))
      .for("no key update");
    const { establishment, company, employer } = await loadEmployer(ctx, establishmentId, tx);
    const merged = fusionner(
      input,
      {
        ...employer,
        addressLine: establishment.addressLine,
        postalCode: establishment.postalCode,
        city: establishment.city,
      },
      opts.untouched ?? new Set(),
    );
    // v0.286 : depuis Réglages › Mes restaurants, SIRET, APE et adresse se saisissent dans la fiche de l'établissement : on les garde.
    const v = employerSchema.parse(
      opts.keepEstablishment
        ? {
            ...merged,
            siret: establishment.siret ?? "",
            apeCode: establishment.apeCode ?? "",
            addressLine: establishment.addressLine ?? "",
            postalCode: establishment.postalCode ?? "",
            city: establishment.city ?? "",
          }
        : merged,
    );
    const invraisemblable = mentionInvraisemblable(v, { ...employer });
    if (invraisemblable) throw new HrDocumentError(invraisemblable);
    const { siret, apeCode, addressLine, postalCode, city, ...hr } = v;
    // Les clés hors de ce formulaire (adresse du siège remplie depuis le SIRET, v0.282) sont conservées ; un champ vidé est retiré.
    const hrSettings = { ...(company.hrSettings ?? {}) } as Record<string, unknown>;
    const shared = Object.entries(hr).filter(([k]) => !estChampRestaurant(k));
    for (const [k, x] of shared) {
      if (x === null) delete hrSettings[k];
      else hrSettings[k] = x;
    }
    // C07-110 : URSSAF, santé au travail, secteur et caméras valent pour ce restaurant seulement.
    const own = changerMentionsRestaurant(company.hrSettings, establishment, hr);
    const restaurants = { ...company.hrSettings?.restaurants, [establishment.id]: own };
    if (!Object.keys(own).length) delete restaurants[establishment.id];
    if (Object.keys(restaurants).length) hrSettings.restaurants = restaurants;
    // Les autres mentions valent pour toute la société ; l'adresse et le SIRET, seulement pour cet établissement (C13-022).
    const whole = await coversCompany(ctx, company.id, tx);
    const shown: Record<string, unknown> = { ...employer };
    const changed = shared.some(([k, x]) => (x ?? "") !== (shown[k] ?? ""));
    if (!whole && changed) await requireWholeCompany(ctx, company.id, tx);
    await tx
      .update(schema.companies)
      .set({ hrSettings: hrSettings as NonNullable<typeof company.hrSettings> })
      .where(eq(schema.companies.id, company.id));
    await tx
      .update(schema.establishments)
      .set({ siret, apeCode, addressLine, postalCode, city })
      .where(eq(schema.establishments.id, establishment.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employer.update",
      entityType: "establishment",
      entityId: establishment.id,
      before: avantComme(
        {
          ...employer,
          siret: establishment.siret,
          apeCode: establishment.apeCode,
          addressLine: establishment.addressLine,
          postalCode: establishment.postalCode,
          city: establishment.city,
        },
        v,
      ),
      after: v,
    });
  });
}

/* ── Signature de l'employeur (v0.101) ──────────────────────────────────── */

/** Signature tracée une fois par le représentant : apposée automatiquement sur tous les documents RH générés de la société.
 *  v0.286 : paraphe (initiales) et tampon de la société en plus, réglés dans Réglages › Mes restaurants. */
export async function employerSignatureInfo(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  const { company, employer } = await getEmployer(ctx, establishmentId, dbx);
  const T = schema.employerSignatures;
  const [r] = await dbx
    .select({
      png: T.png,
      signerName: T.signerName,
      initials: T.initials,
      stamp: T.stamp,
      stampMime: T.stampMime,
      updatedAt: T.updatedAt,
    })
    .from(T)
    .where(and(eq(T.companyId, company.id), eq(T.organizationId, ctx.organizationId)));
  // Le président ou le gérant a changé : l'ancienne signature et l'ancien paraphe ne servent plus (C07-037).
  const current = !r || sameSigner(r.signerName, employer.representativeName);
  const signerName = current ? (r?.signerName ?? employer.representativeName ?? null) : employer.representativeName;
  return {
    dataUrl: r?.png && current ? `data:image/png;base64,${Buffer.from(r.png).toString("base64")}` : null,
    signerName,
    /** Ancien signataire dont la signature n'est plus apposée : le nouveau doit tracer la sienne. */
    replacedSigner: r?.png && !current ? r.signerName : null,
    representativeName: employer.representativeName ?? null,
    representativeTitle: employer.representativeTitle ?? null,
    initials: (current ? r?.initials : null) ?? initialsOf(signerName),
    initialsCustom: current && !!r?.initials,
    /** Paraphe repris si la case est vidée (C07-134) : jamais le paraphe choisi. */
    autoInitials: initialsOf(signerName),
    stampDataUrl:
      r?.stamp && r.stampMime ? `data:${r.stampMime};base64,${Buffer.from(r.stamp).toString("base64")}` : null,
    updatedAt: r?.updatedAt ?? null,
  };
}

/** Ligne de la société créée au besoin (le tampon ou le paraphe peuvent précéder la signature). */
async function upsertEmployerMarks(
  ctx: AccessContext,
  establishmentId: string,
  marks: Partial<typeof schema.employerSignatures.$inferInsert>,
  audit: { action: string; after: Record<string, unknown> },
  dbx: DB,
) {
  assertPermission(ctx, "team.manage");
  const { company, employer } = await getEmployer(ctx, establishmentId, dbx);
  await requireWholeCompany(ctx, company.id, dbx);
  if (!employer.representativeName)
    throw new HrDocumentError("Renseignez d'abord le nom du président ou du gérant qui signe.");
  const T = schema.employerSignatures;
  await dbx.transaction(async (tx) => {
    // Première marque du nouveau signataire : celles de l'ancien partent, le tampon (celui de la société) reste.
    const [prev] = await tx
      .select({ signerName: T.signerName })
      .from(T)
      .where(and(eq(T.companyId, company.id), eq(T.organizationId, ctx.organizationId)))
      .for("update");
    const personal = "png" in marks || "initials" in marks;
    const set =
      personal && prev && !sameSigner(prev.signerName, employer.representativeName)
        ? { png: null, initials: null, signerName: employer.representativeName!, ...marks }
        : marks;
    await tx
      .insert(T)
      .values({
        organizationId: ctx.organizationId,
        companyId: company.id,
        signerName: employer.representativeName!,
        updatedBy: ctx.userId,
        ...set,
      })
      .onConflictDoUpdate({ target: T.companyId, set: { ...set, updatedBy: ctx.userId, updatedAt: new Date() } });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: audit.action,
      entityType: "company",
      entityId: company.id,
      after: audit.after,
    });
  });
}

export async function saveEmployerSignature(
  ctx: AccessContext,
  establishmentId: string,
  drawing: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const { employer } = await getEmployer(ctx, establishmentId, dbx);
  let png: Uint8Array | null;
  try {
    png = parseDrawnSignature(drawing);
  } catch (e) {
    throw new HrDocumentError(e instanceof DrawnSignatureError ? e.message : "Signature illisible.");
  }
  if (!png) throw new HrDocumentError("Tracez la signature dans le cadre.");
  await upsertEmployerMarks(
    ctx,
    establishmentId,
    { png: Buffer.from(png), signerName: employer.representativeName ?? "" },
    { action: "employer.signature_set", after: { signerName: employer.representativeName, bytes: png.length } },
    dbx,
  );
}

/** Paraphe du signataire (vide : initiales automatiques du nom). */
export async function saveEmployerInitials(
  ctx: AccessContext,
  establishmentId: string,
  raw: string,
  dbx: DB = defaultDb,
) {
  let initials: string | null;
  try {
    initials = cleanInitials(raw);
  } catch (e) {
    throw new HrDocumentError(e instanceof DrawnSignatureError ? e.message : "Paraphe invalide.");
  }
  await upsertEmployerMarks(
    ctx,
    establishmentId,
    { initials },
    { action: "employer.initials_set", after: { initials } },
    dbx,
  );
}

/** Tampon de la société : image PNG ou JPEG (300 Ko au plus), apposé à côté de la signature. */
export async function saveEmployerStamp(
  ctx: AccessContext,
  establishmentId: string,
  dataUrl: string,
  dbx: DB = defaultDb,
) {
  let img: ReturnType<typeof parseStampImage>;
  try {
    img = parseStampImage(dataUrl);
  } catch (e) {
    throw new HrDocumentError(e instanceof DrawnSignatureError ? e.message : "Tampon illisible.");
  }
  if (!img) throw new HrDocumentError("Choisissez l'image du tampon.");
  await upsertEmployerMarks(
    ctx,
    establishmentId,
    { stamp: Buffer.from(img.bytes), stampMime: img.mime },
    { action: "employer.stamp_set", after: { bytes: img.bytes.length, mime: img.mime } },
    dbx,
  );
}

async function clearEmployerMark(ctx: AccessContext, establishmentId: string, what: "signature" | "stamp", dbx: DB) {
  assertPermission(ctx, "team.manage");
  const { company } = await getEmployer(ctx, establishmentId, dbx);
  await requireWholeCompany(ctx, company.id, dbx);
  const T = schema.employerSignatures;
  const mine = and(eq(T.companyId, company.id), eq(T.organizationId, ctx.organizationId));
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(T)
      .set(
        what === "signature"
          ? { png: null, updatedBy: ctx.userId, updatedAt: new Date() }
          : { stamp: null, stampMime: null, updatedBy: ctx.userId, updatedAt: new Date() },
      )
      .where(mine)
      .returning({ id: T.id });
    if (done.length)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: what === "signature" ? "employer.signature_delete" : "employer.stamp_delete",
        entityType: "company",
        entityId: company.id,
      });
  });
}

export const deleteEmployerSignature = (ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) =>
  clearEmployerMark(ctx, establishmentId, "signature", dbx);
export const deleteEmployerStamp = (ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) =>
  clearEmployerMark(ctx, establishmentId, "stamp", dbx);

async function load(ctx: AccessContext, employeeId: string, dbx: DB) {
  if (!isUuid(employeeId)) throw new HrDocumentError("Salarié introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new HrDocumentError("Salarié introuvable.", { code: "introuvable" });
  const { employer, company } = await loadEmployer(ctx, e.establishmentId, dbx);
  const contracts = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(eq(schema.employeeContracts.employeeId, e.id));
  const person: Person = {
    gender: e.gender,
    firstName: e.firstName,
    lastName: e.lastName,
    birthName: e.birthName,
    birthDate: e.birthDate,
    birthPlace: e.birthPlace,
    birthCountry: e.birthCountry,
    nationality: e.nationality,
    address: [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null,
    workPermitType: e.workPermitType,
    workPermitNumber: e.workPermitNumber,
    workPermitExpiry: e.workPermitExpiry,
  };
  return { e, employer, companyId: company.id, person, contracts, chains: contractChains(contracts) };
}

/** NIR en clair pour les documents contractuels (jamais affiché ailleurs sans team.sensitive). */
function withNir(person: Person, enc: string | null): Person {
  if (!enc) return person;
  try {
    return {
      ...person,
      socialSecurity: openSecret(enc).replace(
        /^(\d)(\d{2})(\d{2})(\w{2})(\d{3})(\d{3})(\d{2})$/,
        "$1 $2 $3 $4 $5 $6 $7",
      ),
    };
  } catch {
    return person;
  }
}

export interface AvailableDoc {
  kind: HrDocKind;
  contractId: string | null;
  label: string;
  detail: string;
  missing: string[];
  blocked: string | null;
  needsInput?: boolean;
  /** CDI rempli depuis la trame de l'établissement : Word disponible aussi. */ docx?: boolean;
}

/**
 * Trame applicable à un contrat (v0.656) : CDI d'un poste de la liste, à 35, 39 ou 42 h, dont l'établissement du salarié
 * a déposé la trame. Les trames ne sont plus partagées (demande de Jonas du 20/12) : sans trame, modèle ALTAIR.
 */
async function trameFor(c: ContractData, dbx: DB, organizationId: string, establishmentId: string) {
  if (c.kind !== "cdi" || !c.weeklyHours || !TRAME_WEEKLY_HOURS.some((h) => new D(h).eq(new D(c.weeklyHours!))))
    return null;
  return trameForPosition(organizationId, establishmentId, c.position, dbx);
}

/** Documents proposés sur la fiche : un contrat par embauche, un avenant par version modifiée, attestation, certificat si sorti. */
export async function availableDocuments(
  ctx: AccessContext,
  employeeId: string,
  dbx: DB = defaultDb,
): Promise<AvailableDoc[]> {
  assertPermission(ctx, "team.view");
  const { e, employer, person, chains } = await load(ctx, employeeId, dbx);
  const out: AvailableDoc[] = [];
  const t = todayParis();
  for (const { root, versions } of chains) {
    const trame = await trameFor(root, dbx, ctx.organizationId, e.establishmentId);
    const detail = `${root.kind.toUpperCase()} du ${root.startDate.split("-").reverse().join("/")}`;
    if (trame) {
      // Le NIR n'est vérifié que présent : il n'est déchiffré qu'à la génération.
      const missing = trameMissing(trame.bytes, {
        employer,
        person: { ...person, socialSecurity: e.socialSecurityEnc ? "•" : null },
        contract: toData(root),
        today: t,
        trameTitle: trame.trameTitle,
      });
      out.push({
        kind: "contrat",
        contractId: root.id,
        label: HR_DOC_LABELS.contrat,
        detail: `${detail} · trame de l'établissement`,
        missing,
        blocked: null,
        docx: true,
      });
    } else
      out.push({
        kind: "contrat",
        contractId: root.id,
        label: HR_DOC_LABELS.contrat,
        detail,
        missing: missingFor("contrat", employer, person, root),
        blocked: NOT_GENERATED[root.kind] ?? null,
      });
    versions.slice(1).forEach((v, i) =>
      out.push({
        kind: "avenant",
        contractId: v.id,
        label: `${HR_DOC_LABELS.avenant} n° ${i + 1}`,
        detail: `effet au ${v.startDate.split("-").reverse().join("/")}`,
        missing: missingFor("avenant", employer, person, v, versions[i]!),
        blocked: NOT_GENERATED[root.kind] ?? null,
      }),
    );
  }
  if (chains.length) {
    out.push({
      kind: "releve_heures",
      contractId: null,
      label: HR_DOC_LABELS.releve_heures,
      detail: "planning, pointages et absences du mois choisi",
      missing: missingFor("attestation", employer, person, null),
      blocked: null,
      needsInput: true,
    });
    out.push({
      kind: "attestation",
      contractId: null,
      label: HR_DOC_LABELS.attestation,
      detail: "datée du jour",
      missing: missingFor("attestation", employer, person, null),
      blocked: notStarted(chainToday(chains, t)!.root.startDate, t),
    });
    const last = chainToday(chains, t)!;
    const end = last.versions[last.versions.length - 1]!.endDate;
    // Départ prévu ou passé : reçu pour solde de tout compte (projet, montants du dernier bulletin).
    if (end)
      out.push({
        kind: "solde_tout_compte",
        contractId: last.root.id,
        label: HR_DOC_LABELS.solde_tout_compte,
        detail: `fin de contrat le ${end.split("-").reverse().join("/")} · montants du dernier bulletin de paie`,
        missing: missingFor("attestation", employer, person, null),
        blocked: null,
        needsInput: true,
      });
    if (end && end <= t)
      out.push({
        kind: "certificat",
        contractId: last.root.id,
        label: HR_DOC_LABELS.certificat,
        detail: `sortie le ${end.split("-").reverse().join("/")}`,
        missing: missingFor("certificat", employer, person, null),
        blocked: null,
      });
    const current = last.versions.find((v) => v.startDate <= t && (!v.endDate || v.endDate >= t));
    const base = missingFor("attestation", employer, person, null);
    if (current) {
      const renewed = (await renewedTrialEnds(ctx.organizationId, [last.root], dbx)).get(last.root.id);
      const trialEnd = renewed ?? last.root.trialEndDate;
      const away = trialEnd ? await trialExtension(ctx.organizationId, last.root, trialEnd, t, dbx) : null;
      const longer = away?.longer;
      if (trialEnd && (longer?.end ?? trialEnd) >= t) {
        const notice = trialNotice(last.root.startDate, t);
        const fr = (d: string) => d.split("-").reverse().join("/");
        // Le renouvellement se signe avant la fin d'origine : l'absence ne donne pas de délai de plus pour l'accord (choix prudent).
        if (trialEnd >= t)
          out.push({
            kind: "renouvellement_essai",
            contractId: last.root.id,
            label: HR_DOC_LABELS.renouvellement_essai,
            detail: `essai ${renewed ? "renouvelé " : ""}jusqu'au ${fr(trialEnd)}`,
            missing: base,
            blocked: renewed ? RENEWED_ONCE : trialRenewalBlocked(last.root),
          });
        out.push({
          kind: "fin_essai",
          contractId: last.root.id,
          label: HR_DOC_LABELS.fin_essai,
          detail: `essai jusqu'au ${fr(trialEnd)}${longer ? `, fin ${extensionText(longer)}` : ""} · délai à respecter : ${notice.label}, soit jusqu'au ${fr(notice.until)}`,
          missing: base,
          blocked: away?.refused ?? null,
          needsInput: true,
        });
      }
      out.push({
        kind: "avertissement",
        contractId: null,
        label: HR_DOC_LABELS.avertissement,
        detail: "retard, vol ou autre manquement",
        missing: base,
        blocked: null,
        needsInput: true,
      });
      out.push({
        kind: "acompte",
        contractId: null,
        label: HR_DOC_LABELS.acompte,
        detail: "montant et mois",
        missing: base,
        blocked: null,
        needsInput: true,
      });
    }
  }
  return out;
}

/** L1221-21 : la période d'essai se renouvelle une fois. */
const RENEWED_ONCE = "La période d'essai a déjà été renouvelée : elle ne se renouvelle qu'une fois.";

/** Pas d'attestation d'emploi avant le premier jour : elle affirmerait un emploi qui n'a pas commencé. */
const notStarted = (startDate: string, today: string) =>
  startDate > today
    ? `Le contrat commence le ${startDate.split("-").reverse().join("/")} : attestation possible à partir de cette date.`
    : null;

const toData = (c: typeof schema.employeeContracts.$inferSelect): ContractData => c;

/** Saisies des documents qui en demandent (avertissement, fin d'essai, acompte) et durée de vacation d'un extra. */
export interface DocOptions {
  warningKind?: string;
  rank?: string;
  date?: string;
  detail?: string;
  endDate?: string;
  amount?: string;
  month?: string;
  vacationHours?: string;
  /** Reçu pour solde de tout compte : montants bruts repris du dernier bulletin (facultatifs : sans montant, le reçu reste un projet). */
  stc_salaire?: string;
  stc_conges?: string;
  stc_fin_contrat?: string;
  stc_rupture?: string;
  stc_autres?: string;
  /** v0.286 : emplacement de la signature et du tampon glissés à l'écran (décalages en points PDF), tampon retiré (« 1 »). */
  sigDx?: string;
  sigDy?: string;
  stampDx?: string;
  stampDy?: string;
  noStamp?: string;
}
/** Clés des saisies acceptées par les formulaires et la route de génération. */
export const DOC_OPTION_KEYS = [
  "warningKind",
  "rank",
  "date",
  "detail",
  "endDate",
  "amount",
  "month",
  "vacationHours",
  "stc_salaire",
  "stc_conges",
  "stc_fin_contrat",
  "stc_rupture",
  "stc_autres",
  "sigDx",
  "sigDy",
  "stampDx",
  "stampDy",
  "noStamp",
] as const;
const parseAmount = (raw: string | undefined, label: string): D | null => {
  const v = typedNumber(raw ?? "");
  if (!v) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) throw new HrDocumentError(`Montant invalide : ${label}.`);
  return new D(v);
};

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
    contractId = chainToday(chains, todayParis())?.root.id ?? null;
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

/** Signature et tampon de l'employeur (enregistrés une fois) apposés sur le bloc « L'Employeur » d'un document. */
export async function withCompanyMarks(
  organizationId: string,
  companyId: string,
  blocks: Block[],
  options: DocOptions = {},
  dbx: DB = defaultDb,
) {
  const ES = schema.employerSignatures;
  const [found] = await dbx
    .select({ png: ES.png, stamp: ES.stamp, stampMime: ES.stampMime, initials: ES.initials, signerName: ES.signerName })
    .from(ES)
    .where(and(eq(ES.companyId, companyId), eq(ES.organizationId, organizationId)));
  const [company] = await dbx
    .select({ hr: schema.companies.hrSettings })
    .from(schema.companies)
    .where(and(eq(schema.companies.id, companyId), eq(schema.companies.organizationId, organizationId)));
  const now = company?.hr?.representativeName;
  // Jamais la signature ni le paraphe d'un ancien représentant sous le nom du nouveau (C07-037).
  const sig =
    found && !sameSigner(found.signerName, now) ? { ...found, png: null, initials: null, signerName: now! } : found;
  // v0.286 : tampon de la société et emplacements glissés à l'écran avant « Signer et tamponner ».
  const num = (v: string | undefined) => {
    const n = Number(v);
    return v && Number.isFinite(n) ? n : 0;
  };
  const marked = withEmployerSignature(blocks, sig?.png ? new Uint8Array(sig.png) : null, new Date(), {
    stamp:
      sig?.stamp && sig.stampMime && options.noStamp !== "1"
        ? { bytes: new Uint8Array(sig.stamp), mime: sig.stampMime }
        : null,
    signatureOffset: { dx: num(options.sigDx), dy: num(options.sigDy) },
    stampOffset: { dx: num(options.stampDx), dy: num(options.stampDy) },
  });
  return { blocks: marked, sig };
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
  const { e, employer, chains } = loaded;
  // NIR et numéro de titre de travail : réservés au droit « données sensibles » ou au salarié lui-même ; sinon le
  // document garde un champ à compléter à la main.
  const mayReadSensitive = hasPermission(ctx, "team.sensitive") || (!!e.userId && e.userId === ctx.userId);
  const base = mayReadSensitive ? loaded.person : { ...loaded.person, workPermitNumber: null };
  const person =
    (kind === "contrat" || kind === "avenant") && mayReadSensitive ? withNir(base, e.socialSecurityEnc) : base;
  const t = todayParis();
  const now = new Date();
  let blocks: Block[];
  let titleSuffix = "";
  if (HR_DOC_INPUTS[kind] || kind === "renouvellement_essai") {
    const missing = missingFor("attestation", employer, person, null);
    if (missing.length) throw new HrDocumentError(`Informations manquantes : ${missing.join(" ; ")}.`);
    const chain = chainToday(chains, t);
    if (!chain) throw new HrDocumentError("Aucun contrat pour ce salarié.");
    const current =
      chain.versions.find((v) => v.startDate <= t && (!v.endDate || v.endDate >= t)) ??
      chain.versions[chain.versions.length - 1]!;
    if (kind === "releve_heures") {
      const month = options.month && /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(options.month) ? options.month : null;
      if (!month || month > t.slice(0, 7)) throw new HrDocumentError("Choisissez un mois passé ou le mois en cours.");
      const from = `${month}-01`,
        to = monthDays(month).at(-1)!;
      const org = ctx.organizationId;
      const [shifts, events, absences] = await Promise.all([
        dbx
          .select()
          .from(schema.shifts)
          .where(
            and(
              eq(schema.shifts.organizationId, org),
              eq(schema.shifts.employeeId, e.id),
              expectedShift(),
              gte(schema.shifts.date, from),
              lte(schema.shifts.date, to),
            ),
          ),
        dbx
          .select({
            kind: schema.clockEvents.kind,
            at: schema.clockEvents.at,
            status: schema.clockEvents.status,
            day: schema.clockEvents.day,
          })
          .from(schema.clockEvents)
          .where(
            and(
              eq(schema.clockEvents.organizationId, org),
              eq(schema.clockEvents.employeeId, e.id),
              gte(schema.clockEvents.day, from),
              lte(schema.clockEvents.day, to),
              ne(schema.clockEvents.status, "annule"),
            ),
          ),
        dbx
          .select({
            date: schema.planningAbsences.date,
            kind: schema.planningAbsences.kind,
            part: schema.planningAbsences.part,
          })
          .from(schema.planningAbsences)
          .where(
            and(
              eq(schema.planningAbsences.organizationId, org),
              eq(schema.planningAbsences.employeeId, e.id),
              gte(schema.planningAbsences.date, from),
              lte(schema.planningAbsences.date, to),
              absenceWhileEmployed(),
            ),
          ),
      ]);
      // Contrat du mois demandé, même d'une embauche précédente (C02-073).
      const inMonth = versionInPeriod(chains, from, to);
      // Mois en cours : les services à venir ne sont pas des heures faites, le relevé signé s'arrête à aujourd'hui (C02-072).
      const until = to > t ? t : null;
      const contractLabel =
        inMonth &&
        `${contractKindLabel(inMonth.kind)}${inMonth.weeklyHours ? `, ${inMonth.weeklyHours.replace(/\.0+$/, "").replace(".", ",")} h par semaine` : ""}`;
      blocks = timesheetDoc(
        employer,
        person,
        month,
        timesheetDays(month, shifts, events, absences).filter((d) => !until || d.date <= until),
        { contractLabel, position: inMonth?.position ?? null, until },
        now,
      );
      titleSuffix = ` · ${month.split("-").reverse().join("/")}`;
    } else if (kind === "solde_tout_compte") {
      const last = chain.versions[chain.versions.length - 1]!;
      if (!last.endDate) throw new HrDocumentError("Renseignez d'abord la date de fin du contrat.");
      const amounts = Object.fromEntries(
        SETTLEMENT_LINES.map((l) => [
          l.code,
          parseAmount(options[`stc_${l.code}` as keyof DocOptions], l.label.toLowerCase()),
        ]).filter(([, v]) => v),
      ) as Record<string, D>;
      blocks = finalSettlementDoc(
        employer,
        person,
        {
          hiredOn: chain.root.startDate,
          endDate: last.endDate,
          position: last.position,
          contractKind: chain.root.kind,
          amounts,
        },
        now,
      );
    } else if (kind === "avertissement") {
      const wk = WARNING_KINDS.find((w) => w.code === options.warningKind)?.code ?? "retard";
      const rank = options.rank === "2" ? 2 : options.rank === "3" ? 3 : 1;
      if (!options.date || !isCalendarDay(options.date) || options.date > t)
        throw new HrDocumentError("Date des faits obligatoire (passée ou du jour).");
      const detail = (options.detail ?? "").trim().slice(0, 1500);
      if (wk !== "retard" && detail.length < 10) throw new HrDocumentError("Décrivez précisément les faits constatés.");
      blocks = warningDoc(employer, person, { kind: wk, rank, date: options.date, detail }, now);
    } else if (kind === "fin_essai" || kind === "renouvellement_essai") {
      const root = chain.root;
      if (!root.trialEndDate) throw new HrDocumentError("Le contrat ne prévoit pas de période d'essai.");
      const renewed = (await renewedTrialEnds(ctx.organizationId, [root], dbx)).get(root.id) ?? null;
      const trialEnd = renewed ?? root.trialEndDate;
      const away = kind === "fin_essai" ? await trialExtension(ctx.organizationId, root, trialEnd, t, dbx) : null;
      const longer = away?.longer;
      const lastDay = longer?.end ?? trialEnd;
      if (lastDay < t) throw new HrDocumentError("La période d'essai est déjà terminée.");
      if (away?.refused) throw new HrDocumentError(away.refused);
      if (kind === "fin_essai") {
        if (!options.endDate || !isCalendarDay(options.endDate) || options.endDate < t || options.endDate > lastDay)
          throw new HrDocumentError("Date de fin : entre aujourd'hui et la fin de la période d'essai.");
        blocks = trialEndDoc(employer, person, toData(root), options.endDate, now, renewed, longer ?? null);
      } else {
        const refused = renewed ? RENEWED_ONCE : trialRenewalBlocked(root);
        if (refused) throw new HrDocumentError(refused);
        blocks = trialRenewalDoc(employer, person, toData(root), now);
      }
    } else {
      const amount = options.amount ? typedNumber(options.amount) : "";
      if (amount && !/^\d{1,6}(\.\d{1,2})?$/.test(amount)) throw new HrDocumentError("Montant illisible (ex. 150,50).");
      const month = options.month && /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(options.month) ? options.month : null;
      blocks = advanceRequestDoc(
        employer,
        person,
        { position: current.position, hiredOn: chain.root.startDate, amount: amount ? new D(amount) : null, month },
        now,
      );
    }
  } else if (kind === "contrat" || kind === "avenant" || kind === "certificat") {
    const chain = chains.find((ch) => ch.versions.some((v) => v.id === contractId));
    if (!chain) throw new HrDocumentError("Contrat introuvable.", { code: "introuvable" });
    if (NOT_GENERATED[chain.root.kind] && kind !== "certificat")
      throw new HrDocumentError(NOT_GENERATED[chain.root.kind]!);
    // Contrat et avenant se relisent avec leur terme d'origine, pas la veille de l'avenant suivant (C02-198).
    if (kind !== "certificat") {
      chain.versions = await withAgreedEnds(ctx.organizationId, chain.versions, dbx);
      chain.root = chain.versions.find((v) => v.id === chain.root.id)!;
    }
    const target = chain.versions.find((v) => v.id === contractId)!;
    const trame =
      kind === "contrat" ? await trameFor(toData(chain.root), dbx, ctx.organizationId, e.establishmentId) : null;
    const before = chain.versions[chain.versions.indexOf(target) - 1] ?? null;
    const missing = missingFor(kind, employer, person, target, before);
    if (missing.length) throw new HrDocumentError(`Informations manquantes : ${missing.join(" ; ")}.`);
    const extras = { team: e.team, mobilityArea: employer.mobilityArea };
    if (trame) {
      try {
        blocks = trameBlocks(trame.bytes, {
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
    } else if (kind === "contrat")
      blocks =
        chain.root.kind === "cdi"
          ? cdiDoc(employer, person, toData(chain.root), extras, now)
          : chain.root.kind === "extra"
            ? extraDoc(employer, person, toData(chain.root), { ...extras, vacationHours: options.vacationHours }, now)
            : contractDoc(employer, person, toData(chain.root));
    else if (kind === "avenant") {
      const i = chain.versions.findIndex((v) => v.id === contractId);
      if (i < 1) throw new HrDocumentError("Ce contrat n'est pas un avenant.");
      const prev = toData(chain.versions[i - 1]!),
        next = toData(target);
      const same = (a: unknown, b: unknown) => (a ?? "") === (b ?? "");
      const payOrHours =
        !same(prev.weeklyHours, next.weeklyHours) ||
        !same(prev.hourlyRateGross, next.hourlyRateGross) ||
        !same(prev.monthlyGross, next.monthlyGross);
      const otherTerms =
        !same(prev.kind, next.kind) ||
        !same(prev.level, next.level) ||
        !same(prev.step, next.step) ||
        !same(prev.category, next.category) ||
        !same(prev.mealBenefit, next.mealBenefit) ||
        (!payOrHours && !same(prev.partTimeSchedule, next.partTimeSchedule)) ||
        (next.kind !== "cdi" && !same(prev.endDate, next.endDate));
      blocks =
        !otherTerms && payOrHours && prev.position === next.position
          ? hoursAmendmentDoc(employer, person, toData(chain.root), prev, next, now)
          : !otherTerms && !payOrHours && prev.position !== next.position
            ? titleAmendmentDoc(employer, person, toData(chain.root), prev, next, now)
            : amendmentDoc(employer, person, toData(chain.root), prev, next, i);
    } else {
      const last = chain.versions[chain.versions.length - 1]!;
      if (!last.endDate || last.endDate > t)
        throw new HrDocumentError("Le certificat de travail se remet à la fin du contrat.");
      blocks = certificateDoc(
        employer,
        person,
        chain.versions.map((v) => ({
          from: v.startDate,
          to: v.endDate ?? last.endDate!,
          position: v.position,
          classification: `${v.level ? `niveau ${v.level}${v.step ? ` échelon ${v.step}` : ""}, ` : ""}${categoryLabel(v.category).toLowerCase()}`,
        })),
        last.endDate,
        t,
        last.endReason !== "faute_lourde",
      );
    }
  } else {
    const missing = missingFor("attestation", employer, person, null);
    if (missing.length) throw new HrDocumentError(`Informations manquantes : ${missing.join(" ; ")}.`);
    const chain = chainToday(chains, t);
    if (!chain) throw new HrDocumentError("Aucun contrat : impossible d'attester l'emploi.");
    const early = notStarted(chain.root.startDate, t);
    if (early) throw new HrDocumentError(early);
    const last = chain.versions[chain.versions.length - 1]!;
    blocks = workAttestationDoc(
      employer,
      person,
      {
        hiredOn: chain.root.startDate,
        // Un avenant qui prend effet plus tard ne change pas encore le poste attesté.
        position: versionToday(chain.versions, t).position,
        trialEndDate: chain.root.trialEndDate,
        endDate: last.endDate,
      },
      t,
      now,
    );
  }
  const fileName = `${nomFichier(HR_DOC_LABELS[kind])}-${nomFichier(`${e.firstName}-${e.lastName}`)}-${titleSuffix ? nomFichier(titleSuffix) : t}.pdf`;
  const marked = await withCompanyMarks(ctx.organizationId, loaded.companyId, blocks, options, dbx);
  blocks = marked.blocks;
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
  const bytes = await renderPdf(blocks, {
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

/* ── Dossier salarié numérique (v0.101) ─────────────────────────────────── */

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
  const forCurrent = sigs.filter((x) =>
    x.kind === "contrat" ? x.contractId === chain?.root.id : x.kind !== "solde_tout_compte" || ofThisHire(x.createdAt),
  );
  const signedForOther = new Set(
    sigs.filter((x) => x.kind === "contrat" && x.contractId !== chain?.root.id).map((x) => x.fileId),
  );
  const categories = files
    .filter((f) => !HIRE_FILES.has(f.category) || (ofThisHire(f.createdAt) && !signedForOther.has(f.id)))
    .map((f) => f.category);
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
      ? nextMedicalVisit({ last: e.medicalVisitDate, next: e.medicalVisitNextDue, reinforced: e.reinforcedMedical })?.on
      : undefined,
    fileCategories: [...new Set(categories)].filter((c) => c !== "sante" || sensitive),
    signedKinds: forCurrent.filter((x) => x.status === "signe").map((x) => x.kind),
    pendingKinds: forCurrent.filter((x) => x.status === "en_attente").map((x) => x.kind),
    hasContract: !!chain && !NOT_GENERATED[chain.root.kind],
    contractEnd: last?.endDate ?? null,
  });
  return { items, ...dossierCompletion(items) };
}

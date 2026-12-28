/**
 * Socle de conformité (lot 11, v0.86).
 *
 * Règles (CLAUDE.md, ADR-092 à ADR-095) :
 * - Chaque fonction : assertPermission, filtrage organization_id, requireEstablishment, writeAudit pour toute écriture.
 * - `regulatory_obligations` est un référentiel GLOBAL de la plateforme (aucune donnée de client) : c'est la seule table lue
 *   sans filtre organization_id, par exception assumée (ADR-092). Validation et activation réservées aux super-administrateurs
 *   (assertPlatformAdmin), audit avec organizationId null ; des contraintes CHECK en base forment une seconde barrière.
 * - ALTAIR n'invente aucune obligation, aucun délai, aucun seuil ni aucune sanction. Sans validation par un professionnel, une
 *   obligation reste « à valider par un professionnel » et n'est jamais présentée comme une exigence.
 * - L'absence de suivi vaut « non vérifiable » (jamais « conforme »). « Vérifié » exige un justificatif du module Documents,
 *   du même établissement ; l'échéance est lue en direct sur la version courante du document.
 * - Suivi RH de conformité (page /conformite/rh et alertes conformite_rh : titre de travail, visite médicale, DPAE) : team.view
 *   ET team.sensitive (ADR-095), parce qu'il regroupe titre de séjour et suivi médical. La DPAE elle-même n'est pas une donnée
 *   personnelle sensible : sur la fiche salarié, elle reste lisible avec team.view et saisie avec team.manage (team.ts, recordDpae).
 *   Ces alertes ne sont jamais transmises à l'assistant IA (assistant.ts) et n'ouvrent aucun déclencheur d'automatisation.
 */
import { ordreNom } from "@/lib/db/contient";
import { pluriel } from "@/lib/format/pluriel";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import type { Figure } from "@/lib/finance";
import { canReadSensitivity, dueState } from "@/lib/business-docs/rules";
import { contractChains } from "@/lib/team/hr";
import {
  ALCOHOL_LICENCES,
  ERP_CATEGORIES,
  HR_REMINDER_DAYS,
  dpaeState,
  evaluateApplicability,
  hrAlertText,
  itemState,
  medicalDueState,
  obligationDisplay,
  profileFlags,
  readinessScore,
  READINESS_FORMULA,
  workPermitState,
  type ApplicabilityRule,
  type ItemState,
  type Readiness,
  type RegulatoryProfile,
} from "@/lib/compliance/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import type { AlertItem } from "@/lib/services/core/alerts";
import { DomainError, type DomainErrorOptions } from "@/lib/errors";

export class ComplianceError extends DomainError {
  constructor(message: string, options?: DomainErrorOptions) {
    super(message, options);
    this.name = "ComplianceError";
  }
}

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const isIso = (v: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const parisToday = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const O = schema.regulatoryObligations;
export type Obligation = typeof O.$inferSelect;

/* ───────────── Référentiel (global, lecture) ───────────── */

/** Catalogue des obligations (référentiel global, ADR-092), trié par domaine puis code. */
export async function listObligations(ctx: AccessContext, dbx: DB = defaultDb): Promise<Obligation[]> {
  assertPermission(ctx, "compliance.view");
  return dbx.select().from(O).orderBy(asc(O.domain), asc(O.code));
}

/* ───────────── Profil réglementaire ───────────── */

const triBool = z
  .union([z.boolean(), z.literal("oui"), z.literal("non"), z.literal(""), z.null()])
  .optional()
  .transform((v) => (v === true || v === "oui" ? true : v === false || v === "non" ? false : null));
const optInt = (label: string) =>
  z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v) =>
      v === undefined || v === null || (typeof v === "string" && !v.trim())
        ? null
        : typeof v === "number"
          ? v
          : v.trim(),
    )
    .refine(
      (v) => v === null || (typeof v === "number" ? Number.isInteger(v) && v >= 0 : /^\d{1,6}$/.test(v)),
      `${label} : nombre entier positif`,
    )
    .transform((v) => (v === null ? null : Number(v)));
const optEnum = <T extends readonly [string, ...string[]]>(values: T, message: string) =>
  z
    .union([z.enum(values, { message }), z.literal(""), z.null()])
    .optional()
    .transform((v) => (v ? v : null));

export const profileSchema = z.object({
  onSite: triBool,
  takeaway: triBool,
  delivery: triBool,
  seatingCapacity: optInt("Capacité d'accueil"),
  erpCategory: optEnum(ERP_CATEGORIES, "Catégorie ERP : 1 à 5, ou inconnue"),
  erpType: z
    .string()
    .trim()
    .max(20)
    .optional()
    .nullable()
    .transform((v) => v || null),
  headcountDeclared: optInt("Effectif déclaré"),
  alcoholLicence: optEnum(ALCOHOL_LICENCES.map((l) => l.code) as [string, ...string[]], "Licence inconnue de la liste"),
  terrace: triBool,
  music: triBool,
  cameras: triBool,
  fryer: triBool,
  minorsEmployed: triBool,
  foreignWorkers: triBool,
  franchise: triBool,
  notes: z
    .string()
    .trim()
    .max(1000, "Notes : 1000 caractères au maximum")
    .optional()
    .nullable()
    .transform((v) => v || null),
});
export type ProfileInput = z.input<typeof profileSchema>;

const PROFILE_KEYS = Object.keys(profileSchema.shape) as (keyof RegulatoryProfile)[];
const pickProfile = (
  r: typeof schema.establishmentRegulatoryProfiles.$inferSelect | undefined,
): RegulatoryProfile | null =>
  r ? (Object.fromEntries(PROFILE_KEYS.map((k) => [k, r[k]])) as unknown as RegulatoryProfile) : null;

/** Salariés non archivés avec un contrat (initial ou avenant) en cours à la date donnée, par établissement. */
async function activeContractCounts(ctx: AccessContext, establishmentIds: string[], today: string, dbx: DB) {
  if (!establishmentIds.length) return new Map<string, number>();
  const e = schema.employees,
    c = schema.employeeContracts;
  const rows = await dbx
    .select({ est: e.establishmentId, n: sql<number>`count(DISTINCT ${e.id})::int` })
    .from(c)
    .innerJoin(e, eq(e.id, c.employeeId))
    .where(
      and(
        eq(c.organizationId, ctx.organizationId),
        eq(e.organizationId, ctx.organizationId),
        inArray(e.establishmentId, establishmentIds),
        isNull(e.archivedAt),
        lte(c.startDate, today),
        or(isNull(c.endDate), gte(c.endDate, today)),
      ),
    )
    .groupBy(e.establishmentId);
  return new Map(rows.map((r) => [r.est, Number(r.n)]));
}

function contractsFigure(n: number, today: string, isDemo: boolean): Figure {
  return {
    key: "compliance.active_contracts",
    label: "Salariés avec un contrat actif dans ALTAIR",
    value: String(n),
    unit: "count",
    status: "real_unvalidated",
    reliability: "medium",
    formula:
      "Contrats initiaux ou avenants en cours à la date du jour, salariés non archivés (comptage ALTAIR, pas l'effectif légal)",
    sources: ["employees", "employee_contracts"],
    period: { from: today, to: today },
    lastSyncAt: null,
    computedAt: new Date().toISOString(),
    validation: "not_applicable",
    evidence: [],
    warnings: ["Comptage ALTAIR : ce n'est pas l'effectif au sens du droit du travail."],
    isDemo,
  };
}

/** Profil saisi (null s'il n'a jamais été rempli) et comptage ALTAIR des salariés sous contrat. */
export async function getRegulatoryProfile(
  ctx: AccessContext,
  establishmentId: string,
  today: string = parisToday(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const P = schema.establishmentRegulatoryProfiles;
  const [row] = await dbx
    .select()
    .from(P)
    .where(and(eq(P.establishmentId, establishmentId), eq(P.organizationId, ctx.organizationId)));
  const n = (await activeContractCounts(ctx, [establishmentId], today, dbx)).get(establishmentId) ?? 0;
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  return {
    establishment: { id: est.id, name: est.name, kind: est.kind, apeCode: est.apeCode, idcc: est.idcc },
    profile: pickProfile(row),
    updatedAt: row?.updatedAt ?? null,
    activeContracts: contractsFigure(n, today, !!org?.isDemo),
  };
}

export async function saveRegulatoryProfile(
  ctx: AccessContext,
  establishmentId: string,
  input: ProfileInput,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const v = profileSchema.parse(input);
  const P = schema.establishmentRegulatoryProfiles;
  return dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(P)
      .where(and(eq(P.establishmentId, establishmentId), eq(P.organizationId, ctx.organizationId)));
    const [row] = await tx
      .insert(P)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        ...v,
        updatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: P.establishmentId,
        set: { ...v, updatedBy: ctx.userId, updatedAt: new Date() },
        setWhere: eq(P.organizationId, ctx.organizationId),
      })
      .returning();
    if (!row) throw new PermissionDeniedError("establishment");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "regulatory_profile.save",
      entityType: "establishment_regulatory_profile",
      entityId: establishmentId,
      before: pickProfile(before),
      after: pickProfile(row),
    });
    return pickProfile(row)!;
  });
}

/* ───────────── État par établissement ───────────── */

type DocRow = {
  id: string;
  establishmentId: string;
  title: string;
  category: string;
  expiresOn: string | null;
  reminderDays: number;
  archivedAt: Date | null;
  replacedById: string | null;
  sensitivity: string;
  masked?: boolean;
};

/** Version courante d'un justificatif : on suit replacedById (renouvellements) dans le même établissement. */
function currentVersion(docs: Map<string, DocRow>, id: string | null, establishmentId: string): DocRow | null {
  let d = id ? (docs.get(id) ?? null) : null;
  for (let i = 0; i < 50 && d?.replacedById; i++) {
    const next = docs.get(d.replacedById);
    if (!next || next.establishmentId !== establishmentId) break;
    d = next;
  }
  return d && d.establishmentId === establishmentId ? d : null;
}

export interface OverviewRow {
  obligation: Obligation;
  display: ReturnType<typeof obligationDisplay>;
  applicability: ReturnType<typeof evaluateApplicability>;
  item: typeof schema.complianceItems.$inferSelect | null;
  state: ItemState;
  document: (DocRow & { due: ReturnType<typeof dueState> }) | null;
}

/**
 * Score de préparation (§15.1) présenté en Figure : jamais une certification, jamais « conforme ». Valeur null (« Donnée
 * manquante » / « non vérifiable ») tant qu'aucune obligation validée par un professionnel n'est retenue.
 */
export function readinessFigure(r: Readiness, today: string, isDemo: boolean): Figure {
  return {
    key: "compliance.readiness_score",
    label: "Score de préparation administrative (sur 100)",
    value: r.computable ? String(r.score) : null,
    unit: "count",
    status: r.computable ? "real_unvalidated" : "missing",
    reliability: r.computable ? "medium" : "none",
    formula: READINESS_FORMULA,
    sources: ["regulatory_obligations", "compliance_items", "business_documents"],
    period: { from: today, to: today },
    lastSyncAt: null,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    isDemo,
    warnings: [
      "Indicateur interne d'ALTAIR : ce n'est ni une certification officielle, ni un avis juridique, ni une preuve de conformité.",
      ...(r.computable
        ? [
            "Il mesure la présence de justificatifs rangés dans ALTAIR pour les seules obligations validées par un professionnel.",
          ]
        : [r.reason]),
    ],
  };
}

/**
 * Pour chaque établissement : profil, drapeaux, et chaque obligation avec son état. `activated` = obligations validées par
 * un professionnel ET actives ; `pending` = tout le reste (référentiel à valider). Les compteurs et le score de préparation
 * ne portent que sur `activated`.
 */
export async function complianceOverview(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.view");
  const ests = [];
  for (const id of establishmentIds) ests.push(await requireEstablishment(ctx, id, dbx));
  if (!ests.length) return [];
  const ids = ests.map((e) => e.id);
  const obligations = await dbx.select().from(O).orderBy(asc(O.domain), asc(O.code));
  const P = schema.establishmentRegulatoryProfiles,
    I = schema.complianceItems,
    B = schema.businessDocuments;
  const profiles = await dbx
    .select()
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), inArray(P.establishmentId, ids)));
  const items = await dbx
    .select()
    .from(I)
    .where(and(eq(I.organizationId, ctx.organizationId), inArray(I.establishmentId, ids)));
  const docs = new Map<string, DocRow>();
  if (items.some((i) => i.documentId)) {
    const rows = await dbx
      .select({
        id: B.id,
        establishmentId: B.establishmentId,
        title: B.title,
        category: B.category,
        expiresOn: B.expiresOn,
        reminderDays: B.reminderDays,
        archivedAt: B.archivedAt,
        replacedById: B.replacedById,
        sensitivity: B.sensitivity,
      })
      .from(B)
      .where(and(eq(B.organizationId, ctx.organizationId), inArray(B.establishmentId, ids)));
    // Justificatif à accès restreint : l'état reste juste, mais son intitulé n'est pas montré aux rôles sans documents.sensitive (ADR-096).
    for (const r of rows)
      docs.set(
        r.id,
        canReadSensitivity(ctx, r.sensitivity) ? r : { ...r, title: "Justificatif à accès restreint", masked: true },
      );
  }
  const counts = await activeContractCounts(ctx, ids, today, dbx);
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  return ests.map((e) => {
    const profile = pickProfile(profiles.find((p) => p.establishmentId === e.id));
    const flags = profileFlags(profile, { activeContracts: counts.get(e.id) ?? 0 });
    const rows: OverviewRow[] = obligations.map((o) => {
      const item = items.find((i) => i.establishmentId === e.id && i.obligationId === o.id) ?? null;
      const doc = item?.documentId ? currentVersion(docs, item.documentId, e.id) : null;
      return {
        obligation: o,
        display: obligationDisplay(o),
        applicability: evaluateApplicability(
          o.applicability as ApplicabilityRule | null,
          { kind: e.kind, idcc: e.idcc },
          flags,
        ),
        item,
        state: itemState(item, doc, today),
        document: doc ? { ...doc, due: dueState(doc.expiresOn, doc.reminderDays, today) } : null,
      };
    });
    const activated = rows.filter((r) => r.display.requirement),
      pending = rows.filter((r) => !r.display.requirement);
    const tally = (s: ItemState) => activated.filter((r) => r.state === s).length;
    const readiness = readinessScore(activated.map((r) => r.state));
    return {
      readiness,
      readinessFigure: readinessFigure(readiness, today, !!org?.isDemo),
      establishment: { id: e.id, name: e.name, kind: e.kind, idcc: e.idcc, apeCode: e.apeCode },
      profile,
      flags,
      activeContracts: counts.get(e.id) ?? 0,
      activated,
      pending,
      counts: {
        activated: activated.length,
        verifie: tally("verifie"),
        echeance_proche: tally("echeance_proche"),
        echu: tally("echu"),
        non_verifiable: tally("non_verifiable") + tally("justificatif_archive"),
        non_applicable_declare: tally("non_applicable_declare"),
        en_cours: tally("en_cours"),
      },
    };
  });
}

export type ItemInput = {
  establishmentId: string;
  obligationCode: string;
  status: "verifie" | "non_applicable_declare" | "en_cours" | "non_verifiable" | string;
  documentId?: string | null;
  note?: string | null;
  reason?: string | null;
};

/**
 * Marque une obligation « vérifiée » (justificatif obligatoire), « non applicable » (motif obligatoire), « en cours de
 * traitement » (note obligatoire : ce qui est engagé) ou la ramène à « non vérifiable ».
 */
export async function setComplianceItem(ctx: AccessContext, input: ItemInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  if (!isUuid(input.establishmentId)) throw new PermissionDeniedError("establishment");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const [o] = await dbx
    .select()
    .from(O)
    .where(eq(O.code, String(input.obligationCode ?? "")));
  if (!o) throw new ComplianceError("Obligation introuvable dans le référentiel.", { code: "introuvable" });
  const status = input.status;
  if (!["verifie", "non_applicable_declare", "en_cours", "non_verifiable"].includes(status))
    throw new ComplianceError("État invalide.");
  const note = input.note?.trim() ? input.note.trim().slice(0, 500) : null;
  const reason = input.reason?.trim() ? input.reason.trim().slice(0, 500) : null;
  let documentId: string | null = null;
  if (status === "verifie") {
    assertPermission(ctx, "documents.view");
    if (!input.documentId || !isUuid(input.documentId))
      throw new ComplianceError("Choisissez le justificatif rangé dans Documents : « vérifié » exige une pièce.");
    const B = schema.businessDocuments;
    const [d] = await dbx
      .select({ id: B.id, establishmentId: B.establishmentId, archivedAt: B.archivedAt, sensitivity: B.sensitivity })
      .from(B)
      .where(and(eq(B.id, input.documentId), eq(B.organizationId, ctx.organizationId)));
    if (!d || d.establishmentId !== input.establishmentId || !canReadSensitivity(ctx, d.sensitivity))
      throw new ComplianceError("Justificatif introuvable pour cet établissement.", { code: "introuvable" });
    if (d.archivedAt) throw new ComplianceError("Ce justificatif est archivé : choisissez sa version en cours.");
    documentId = d.id;
  }
  if (status === "non_applicable_declare" && !reason)
    throw new ComplianceError("Indiquez le motif : « non applicable » est une déclaration de l'établissement.");
  if (status === "en_cours" && !note)
    throw new ComplianceError("Indiquez ce qui est en cours (démarche engagée, rendez-vous, devis…).");
  const I = schema.complianceItems;
  return dbx.transaction(async (tx) => {
    const where = and(
      eq(I.organizationId, ctx.organizationId),
      eq(I.establishmentId, input.establishmentId),
      eq(I.obligationId, o.id),
    );
    const [before] = await tx.select().from(I).where(where);
    let after: typeof before | null = null;
    if (status === "non_verifiable") await tx.delete(I).where(where);
    else {
      const values = {
        status,
        documentId,
        note,
        reason: status === "non_applicable_declare" ? reason : null,
        verifiedBy: ctx.userId,
        verifiedAt: new Date(),
      };
      [after] = await tx
        .insert(I)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: input.establishmentId,
          obligationId: o.id,
          ...values,
        })
        .onConflictDoUpdate({ target: [I.organizationId, I.establishmentId, I.obligationId], set: values })
        .returning();
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "compliance_item.set",
      entityType: "compliance_item",
      entityId: after?.id ?? before?.id ?? null,
      before: before
        ? {
            code: o.code,
            status: before.status,
            documentId: before.documentId,
            reason: before.reason,
            note: before.note,
          }
        : { code: o.code, status: "non_verifiable" },
      after: after
        ? { code: o.code, status: after.status, documentId: after.documentId, reason: after.reason, note: after.note }
        : { code: o.code, status: "non_verifiable" },
    });
    return after ?? null;
  });
}

/* ───────────── Suivi RH (team.sensitive, ADR-095) ───────────── */

function assertHrSensitive(ctx: AccessContext) {
  assertPermission(ctx, "team.view");
  assertPermission(ctx, "team.sensitive");
}

const nameOf = (e: { firstName: string; lastName: string; birthName: string }) =>
  `${e.firstName} ${e.lastName || e.birthName}`.trim();

/**
 * Une ligne par salarié non archivé ayant un contrat en cours ou à venir : titre de travail (si renseigné), prochaine visite
 * saisie, DPAE de chaque contrat initial en cours ou à venir, présence au planning. Le numéro du titre n'est jamais renvoyé.
 */
export async function hrComplianceRows(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
) {
  assertHrSensitive(ctx);
  const ests = [];
  for (const id of establishmentIds) ests.push(await requireEstablishment(ctx, id, dbx));
  const ids = ests.map((e) => e.id);
  const obligations = await dbx.select().from(O).where(isNotNull(O.hrCheck));
  const obligationFor = (k: string) => obligations.find((o) => o.hrCheck === k) ?? null;
  const base = {
    obligations: {
      work_permit: obligationFor("work_permit"),
      medical_visit: obligationFor("medical_visit"),
      dpae: obligationFor("dpae"),
    },
  };
  if (!ids.length) return { ...base, rows: [] };
  const E = schema.employees,
    C = schema.employeeContracts,
    S = schema.shifts;
  const emps = await dbx
    .select({
      id: E.id,
      establishmentId: E.establishmentId,
      firstName: E.firstName,
      lastName: E.lastName,
      birthName: E.birthName,
      workPermitType: E.workPermitType,
      workPermitExpiry: E.workPermitExpiry,
      medicalVisitDate: E.medicalVisitDate,
      medicalVisitNextDue: E.medicalVisitNextDue,
    })
    .from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.establishmentId, ids), isNull(E.archivedAt)))
    .orderBy(asc(ordreNom(E.lastName)), asc(ordreNom(E.firstName)));
  if (!emps.length) return { ...base, rows: [] };
  const contracts = await dbx
    .select()
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        inArray(
          C.employeeId,
          emps.map((e) => e.id),
        ),
      ),
    );
  // Dernier service planifié jusqu'à aujourd'hui : les contrats retenus courent jusqu'à aujourd'hui au moins, donc un service existe
  // dans [début du contrat ; aujourd'hui] si et seulement si ce dernier service est postérieur au début (cas d'une réembauche).
  const shifts = await dbx
    .select({ employeeId: S.employeeId, last: sql<string>`max(${S.date})` })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        inArray(S.establishmentId, ids),
        isNotNull(S.employeeId),
        lte(S.date, today),
        inArray(
          S.employeeId,
          emps.map((e) => e.id),
        ),
      ),
    )
    .groupBy(S.employeeId);
  const estName = new Map(ests.map((e) => [e.id, e.name]));
  // Une date suivante déjà remplie par une visite faite depuis n'est plus attendue (C02-234).
  const visitDue = ({ medicalVisitDate: last, medicalVisitNextDue: next }: (typeof emps)[number]) =>
    next && (!last || next > last) ? next : null;
  const rows = emps.flatMap((e) => {
    const own = contracts.filter((c) => c.employeeId === e.id);
    const chains = contractChains(own).filter(
      (ch) => (ch.versions[ch.versions.length - 1]!.endDate ?? "9999-12-31") >= today,
    );
    if (!chains.length) return [];
    const lastShift = shifts.find((s) => s.employeeId === e.id)?.last ?? null;
    return [
      {
        employee: {
          id: e.id,
          name: nameOf(e),
          establishmentId: e.establishmentId,
          establishmentName: estName.get(e.establishmentId) ?? "",
        },
        workPermit:
          e.workPermitType || e.workPermitExpiry
            ? { type: e.workPermitType, expiry: e.workPermitExpiry, ...workPermitState(e.workPermitExpiry, today) }
            : null,
        medical: {
          nextDue: visitDue(e),
          lastVisit: e.medicalVisitDate,
          ...medicalDueState(visitDue(e), today),
        },
        dpae: chains
          .map(({ root }) => ({
            contractId: root.id,
            kind: root.kind,
            startDate: root.startDate,
            status: root.dpaeStatus,
            declaredOn: root.dpaeDeclaredOn,
            reference: root.dpaeReference,
            note: root.dpaeNote,
            state: dpaeState(root, today),
            onPlanning: !!lastShift && lastShift >= root.startDate,
          }))
          .sort((a, b) => a.startDate.localeCompare(b.startDate)),
      },
    ];
  });
  return { ...base, rows };
}

const REMINDER_NOTE = `date saisie dans la fiche salarié ; rappel ALTAIR ${HR_REMINDER_DAYS} jours avant, ce n'est pas un délai légal`;

/** Alertes RH de conformité (centre d'alertes) : construites à partir de hrComplianceRows, sans autre requête. */
export async function hrComplianceAlerts(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<AlertItem[]> {
  const { rows, obligations } = await hrComplianceRows(ctx, establishmentIds, today, dbx);
  const out: AlertItem[] = [];
  const missing = new Map<string, { name: string; people: string[]; planning: boolean }>();
  for (const r of rows) {
    const w = r.workPermit;
    if (w && (w.state === "depassee" || w.state === "proche")) {
      out.push({
        kind: "conformite_rh",
        severity: w.state === "depassee" ? "danger" : "warning",
        title: `${r.employee.name} · ${hrAlertText("work_permit", w, obligations.work_permit)}`,
        detail: `${r.employee.establishmentName} · ${REMINDER_NOTE}`,
        href: `/equipe/${r.employee.id}`,
        date: w.expiry,
      });
    }
    const m = r.medical;
    if (m.state === "depassee" || m.state === "proche") {
      out.push({
        kind: "conformite_rh",
        severity: m.state === "depassee" ? "danger" : "warning",
        title: `${r.employee.name} · ${hrAlertText("medical_visit", m, obligations.medical_visit)}`,
        detail: `${r.employee.establishmentName} · ${REMINDER_NOTE}`,
        href: `/conformite/rh?e=${r.employee.establishmentId}`,
        date: m.nextDue,
      });
    }
    for (const d of r.dpae) {
      if (d.state !== "non_enregistree_contrat_commence") continue;
      const g = missing.get(r.employee.establishmentId) ?? {
        name: r.employee.establishmentName,
        people: [],
        planning: false,
      };
      g.people.push(`${r.employee.name} (contrat commencé le ${d.startDate.split("-").reverse().join("/")})`);
      g.planning ||= d.onPlanning;
      missing.set(r.employee.establishmentId, g);
    }
  }
  for (const [estId, g] of missing) {
    const suffix = hrAlertText(
      "dpae",
      { state: "non_enregistree_contrat_commence", onPlanning: g.planning },
      obligations.dpae,
    );
    out.push({
      kind: "conformite_rh",
      severity: "warning",
      title: `${g.name} : ${pluriel(g.people.length, "contrat commencé")} sans DPAE enregistrée`,
      detail: `${g.people.join(", ")} · ${suffix}`,
      href: `/conformite/rh?e=${estId}`,
      date: null,
    });
  }
  return out;
}

/* ───────────── Validation du référentiel (plateforme) ───────────── */

const httpsUrl = (v: string) => {
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
};

export type ValidationInput = {
  validatorName: string;
  validatorQuality: string;
  validatedOn: string;
  sourceUrl: string;
  verifiedAt: string;
  sourceReference?: string | null;
  legalDelayText?: string | null;
};

async function loadObligation(code: string, dbx: DB) {
  const [o] = await dbx.select().from(O).where(eq(O.code, code));
  if (!o) throw new ComplianceError("Obligation introuvable dans le référentiel.", { code: "introuvable" });
  return o;
}

/** Validation par un professionnel (saisie par un super-administrateur) : nom, qualité, date, URL officielle vérifiée. */
export async function validateObligation(userId: string, code: string, input: ValidationInput, dbx: DB = defaultDb) {
  await assertPlatformAdmin(userId, dbx);
  const o = await loadObligation(code, dbx);
  const today = parisToday();
  const name = input.validatorName?.trim(),
    quality = input.validatorQuality?.trim();
  if (!name || !quality) throw new ComplianceError("Nom et qualité du professionnel obligatoires.");
  if (!isIso(input.validatedOn ?? "") || input.validatedOn > today)
    throw new ComplianceError("Date de validation invalide ou dans le futur.");
  if (!httpsUrl(input.sourceUrl ?? ""))
    throw new ComplianceError("URL de la source officielle obligatoire (https://).");
  if (!isIso(input.verifiedAt ?? "") || input.verifiedAt > today)
    throw new ComplianceError("Date de vérification de la source invalide ou dans le futur.");
  const reference = input.sourceReference?.trim() || o.sourceReference;
  if (!reference)
    throw new ComplianceError("Source à documenter : indiquez la référence du texte officiel avant de valider.");
  const set = {
    sourceStatus: "documentee",
    sourceReference: reference,
    sourceUrl: input.sourceUrl.trim(),
    verifiedAt: input.verifiedAt,
    validationStatus: "validee_par_professionnel",
    validatorName: name.slice(0, 120),
    validatorQuality: quality.slice(0, 120),
    validatedOn: input.validatedOn,
    legalDelayText: input.legalDelayText?.trim() ? input.legalDelayText.trim().slice(0, 500) : null,
    updatedAt: new Date(),
  };
  // Sans isolation : le référentiel est commun à tous les restaurants, qui ne peuvent que le lire.
  return withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const [row] = await tx.update(O).set(set).where(eq(O.id, o.id)).returning();
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: "regulatory_obligation.validate",
        entityType: "regulatory_obligation",
        entityId: o.id,
        before: {
          code: o.code,
          validationStatus: o.validationStatus,
          sourceUrl: o.sourceUrl,
          verifiedAt: o.verifiedAt,
        },
        after: { code: o.code, ...set, updatedAt: undefined },
      });
      return row!;
    }),
  );
}

/** Activation comme exigence : refusée tant que la ligne n'est pas validée (le CHECK en base est une seconde barrière). */
export async function setObligationActive(userId: string, code: string, active: boolean, dbx: DB = defaultDb) {
  await assertPlatformAdmin(userId, dbx);
  const o = await loadObligation(code, dbx);
  if (
    active &&
    (o.validationStatus !== "validee_par_professionnel" ||
      !o.sourceUrl ||
      !o.verifiedAt ||
      o.sourceStatus !== "documentee")
  )
    throw new ComplianceError(
      "Activation refusée : l'obligation doit d'abord être validée par un professionnel, avec sa source officielle vérifiée.",
    );
  return withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const [row] = await tx.update(O).set({ active, updatedAt: new Date() }).where(eq(O.id, o.id)).returning();
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: "regulatory_obligation.activate",
        entityType: "regulatory_obligation",
        entityId: o.id,
        before: { code: o.code, active: o.active },
        after: { code: o.code, active },
      });
      return row!;
    }),
  );
}

/** Retrait de la validation : la ligne redevient « à valider par un professionnel » et inactive. */
export async function revokeValidation(userId: string, code: string, reason: string, dbx: DB = defaultDb) {
  await assertPlatformAdmin(userId, dbx);
  const o = await loadObligation(code, dbx);
  if (!reason?.trim()) throw new ComplianceError("Indiquez le motif du retrait de validation.");
  return withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const [row] = await tx
        .update(O)
        .set({
          active: false,
          validationStatus: "non_validee",
          validatorName: null,
          validatorQuality: null,
          validatedOn: null,
          legalDelayText: null,
          updatedAt: new Date(),
        })
        .where(eq(O.id, o.id))
        .returning();
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: "regulatory_obligation.revoke",
        entityType: "regulatory_obligation",
        entityId: o.id,
        before: {
          code: o.code,
          validationStatus: o.validationStatus,
          validatorName: o.validatorName,
          validatedOn: o.validatedOn,
          active: o.active,
        },
        after: { code: o.code, validationStatus: "non_validee", active: false, reason: reason.trim().slice(0, 300) },
      });
      return row!;
    }),
  );
}

/**
 * Données personnelles (RGPD) — lot 12, v0.87 (ADR-097).
 * - Registre des demandes (accès, rectification, effacement, opposition) : dates saisies, statut, qui a traité. ALTAIR ne calcule
 *   Délai légal d'un mois (art. 12.3) affiché à côté (JUR-11, v0.564) ; sans date visée saisie, il devient la date visée.
 * - Export individuel (ZIP de JSON/CSV et des fichiers) d'un salarié ou d'un client, limité à SES données dans l'organisation ;
 *   les données de tiers sont exclues (contenu avant/après du journal d'audit).
 * - Modèles (registre des traitements, mentions d'information) : brouillons « à valider par un professionnel ».
 * Chaque fonction : permission, filtrage organisation, établissement, audit des écritures et des exports.
 */
import { extensionSure } from "@/lib/files/nom-fichier";
import { openFileData } from "@/lib/team/file-crypt";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, PermissionDeniedError, ROLE_LABEL, type AccessContext } from "@/lib/auth/permissions";
import { open } from "@/lib/auth/secret-box";
import { csvTable } from "@/lib/web/csv";
import { safeZipName, type ZipEntry } from "@/lib/files/zip";
import { fileCategoryLabel } from "@/lib/services/team/employee-space";
import {
  REQUEST_CHANNELS,
  REQUEST_STATUSES,
  REQUEST_TYPES,
  SUBJECT_KINDS,
  TEMPLATES,
  privacyLegalDeadline,
  requestStatusLabel,
  requestTypeLabel,
  type TemplateFacts,
  type TemplateSlug,
} from "@/lib/privacy/templates";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment, resolveEstablishmentScope } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { MAX_ZIP_BYTES } from "@/lib/services/finance/business-docs";
import { todayParis } from "@/lib/web/scope";
import { markOf } from "@/lib/administratif/sales-steps";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { lecteurReel } from "@/lib/services/core/assistance-guard";

export class PrivacyError extends DomainError {}
/** Export individuel au-delà du plafond (K-133) : rien n'est préparé ni tracé. */
export class PrivacyExportTooLargeError extends PrivacyError {}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const optDate = isoDate
  .optional()
  .nullable()
  .or(z.literal(""))
  .transform((v) => v || null);
const optUuid = z
  .string()
  .uuid()
  .optional()
  .nullable()
  .or(z.literal(""))
  .transform((v) => v || null);
const codes = <T extends readonly { code: string }[]>(l: T) =>
  l.map((x) => x.code) as [T[number]["code"], ...T[number]["code"][]];

export const privacyRequestSchema = z
  .object({
    subjectKind: z.enum(codes(SUBJECT_KINDS), "Personne concernée : salarié, client ou autre"),
    employeeId: optUuid,
    customerId: optUuid,
    subjectLabel: z
      .string()
      .trim()
      .max(160)
      .optional()
      .nullable()
      .transform((v) => v || null),
    establishmentId: optUuid,
    requestType: z.enum(codes(REQUEST_TYPES), "Type de demande obligatoire"),
    channel: z.enum(codes(REQUEST_CHANNELS), "Canal de réception obligatoire"),
    receivedOn: isoDate,
    targetOn: optDate,
  })
  .refine((v) => !v.targetOn || v.targetOn >= v.receivedOn, {
    message: "La date visée ne peut pas précéder la date de réception.",
  });

export const privacyUpdateSchema = z.object({
  status: z.enum(codes(REQUEST_STATUSES), "Statut invalide"),
  respondedOn: optDate,
  outcome: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .nullable()
    .transform((v) => v || null),
  /** Absent : date visée inchangée ; "" ou null : date visée effacée. */
  targetOn: isoDate
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => (v === undefined ? undefined : v || null)),
});
const CLOSED = ["traitee", "refusee", "sans_suite"] as const;
const isClosed = (s: string) => (CLOSED as readonly string[]).includes(s);

const P = schema.privacyRequests;

/** Demandes visibles : celles des établissements accessibles ; les demandes sans établissement, seulement pour un accès à toute l'organisation. */
function visibility(ctx: AccessContext, ids: string[]) {
  const est = ids.length ? inArray(P.establishmentId, ids) : sql`false`;
  return ctx.establishmentIds === null ? or(est, isNull(P.establishmentId)) : est;
}

export async function listPrivacyRequests(
  ctx: AccessContext,
  opts: { status?: string | null; type?: string | null; selection?: string | "all" } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "privacy.view");
  const ids = await resolveEstablishmentScope(ctx, opts.selection ?? "all", dbx);
  const handler = schema.users;
  const rows = await dbx
    .select({ r: P, handledByName: handler.displayName, establishment: schema.establishments.name })
    .from(P)
    .leftJoin(handler, eq(handler.id, P.handledBy))
    .leftJoin(schema.establishments, eq(schema.establishments.id, P.establishmentId))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        visibility(ctx, ids),
        opts.status && REQUEST_STATUSES.some((s) => s.code === opts.status) ? eq(P.status, opts.status) : undefined,
        opts.type && REQUEST_TYPES.some((s) => s.code === opts.type) ? eq(P.requestType, opts.type) : undefined,
      ),
    )
    .orderBy(desc(P.receivedOn), desc(P.createdAt))
    .limit(500);
  return rows.map((x) => ({ ...x.r, handledByName: x.handledByName, establishment: x.establishment }));
}

async function loadRequest(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new PrivacyError("Demande introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(P)
    .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
  if (!r) throw new PrivacyError("Demande introuvable.", { code: "introuvable" });
  if (r.establishmentId) await requireEstablishment(ctx, r.establishmentId, dbx);
  else if (ctx.establishmentIds !== null) throw new PrivacyError("Demande introuvable.", { code: "introuvable" });
  return r;
}

export async function createPrivacyRequest(
  ctx: AccessContext,
  input: z.input<typeof privacyRequestSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "privacy.manage");
  const v = privacyRequestSchema.parse(input);
  let establishmentId: string | null = v.establishmentId,
    label = v.subjectLabel,
    employeeId: string | null = null,
    customerId: string | null = null;
  if (establishmentId) await requireEstablishment(ctx, establishmentId, dbx);
  if (v.subjectKind === "salarie") {
    if (!v.employeeId) throw new PrivacyError("Choisissez le salarié concerné.");
    const [e] = await dbx
      .select({
        id: schema.employees.id,
        est: schema.employees.establishmentId,
        firstName: schema.employees.firstName,
        lastName: schema.employees.lastName,
      })
      .from(schema.employees)
      .where(and(eq(schema.employees.id, v.employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
    if (!e) throw new PrivacyError("Salarié introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, e.est, dbx);
    // Toujours l'établissement du salarié (le choix du formulaire est ignoré) : même périmètre que sa fiche et que son export.
    employeeId = e.id;
    establishmentId = e.est;
    label ??= `${e.firstName} ${e.lastName}`.trim();
  } else if (v.subjectKind === "client" && v.customerId) {
    const [c] = await dbx
      .select({ id: schema.customers.id, firstName: schema.customers.firstName, lastName: schema.customers.lastName })
      .from(schema.customers)
      .where(and(eq(schema.customers.id, v.customerId), eq(schema.customers.organizationId, ctx.organizationId)));
    if (!c) throw new PrivacyError("Client introuvable.", { code: "introuvable" });
    customerId = c.id;
    label ??= [c.firstName, c.lastName].filter(Boolean).join(" ");
  }
  if (!label) throw new PrivacyError("Indiquez le nom de la personne.");
  if (!establishmentId && ctx.establishmentIds !== null) throw new PrivacyError("Choisissez l'établissement concerné.");
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        subjectKind: v.subjectKind,
        employeeId,
        customerId,
        subjectLabel: label,
        requestType: v.requestType,
        channel: v.channel,
        receivedOn: v.receivedOn,
        targetOn: v.targetOn ?? privacyLegalDeadline(v.receivedOn),
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    // Aucune donnée personnelle dans l'audit : identifiants, type et dates seulement.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "privacy_request.create",
      entityType: "privacy_request",
      entityId: r!.id,
      after: {
        type: v.requestType,
        subjectKind: v.subjectKind,
        employeeId,
        customerId,
        receivedOn: v.receivedOn,
        targetOn: v.targetOn,
      },
    });
    return r!.id;
  });
}

export async function updatePrivacyRequest(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof privacyUpdateSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "privacy.manage");
  const before = await loadRequest(ctx, id, dbx);
  const v = privacyUpdateSchema.parse(input);
  const closing = v.status === "traitee" || v.status === "refusee";
  if (closing && !v.respondedOn) throw new PrivacyError("Indiquez la date de la réponse.");
  if (v.status === "refusee" && !v.outcome) throw new PrivacyError("Indiquez le motif du refus.");
  if (v.respondedOn && v.respondedOn < before.receivedOn)
    throw new PrivacyError("La date de réponse ne peut pas précéder la date de réception.");
  if (v.respondedOn && v.respondedOn > todayParis())
    throw new PrivacyError("La date de réponse ne peut pas être dans le futur.");
  if (v.targetOn && v.targetOn < before.receivedOn)
    throw new PrivacyError("La date visée ne peut pas précéder la date de réception.");
  const closed = isClosed(v.status);
  // Statut, date de réponse et « traitée par » restent cohérents : une demande rouverte (reçue, en cours) n'a ni date de réponse
  // ni auteur ; une demande déjà close qui reste close garde son auteur d'origine (on ne remplace pas qui a répondu).
  const set = {
    status: v.status,
    respondedOn: closed ? v.respondedOn : null,
    outcome: v.outcome ?? before.outcome,
    targetOn: v.targetOn === undefined ? before.targetOn : v.targetOn,
    handledBy: !closed ? null : isClosed(before.status) && before.handledBy ? before.handledBy : ctx.userId,
    updatedAt: new Date(),
  };
  await dbx.transaction(async (tx) => {
    await tx
      .update(P)
      .set(set)
      .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "privacy_request.update",
      entityType: "privacy_request",
      entityId: id,
      before: {
        status: before.status,
        respondedOn: before.respondedOn,
        targetOn: before.targetOn,
        handledBy: before.handledBy,
      },
      after: { status: set.status, respondedOn: set.respondedOn, targetOn: set.targetOn, handledBy: set.handledBy },
    });
  });
}

/* ───────────── Exports individuels ───────────── */

/**
 * Tables qui pointent vers un salarié (employee_id) ou un client (customer_id) : incluses dans l'export, ou exclues avec un motif.
 * Un test vérifie sur le schéma que toute nouvelle table de ce genre est classée ici (protection des lots futurs).
 */
export const EMPLOYEE_EXPORT_TABLES: Record<
  string,
  { included: true; file: string } | { included: false; reason: string }
> = {
  employees: { included: true, file: "fiche.json" },
  employee_contracts: { included: true, file: "contrats.json, contrats.csv" },
  shifts: { included: true, file: "planning.csv (sans les commentaires libres du planning)" },
  planning_absences: { included: true, file: "absences.csv (sans les commentaires libres du planning)" },
  absence_requests: { included: true, file: "absences.csv" },
  leave_adjustments: {
    included: true,
    file: "conges_reprises.csv (les compteurs eux-mêmes sont recalculés, jamais stockés)",
  },
  clock_events: { included: true, file: "pointages.csv" },
  sales_server_links: {
    included: true,
    file: "noms_de_caisse.csv (associations choisies ; les associations automatiques ne sont pas stockées)",
  },
  payroll_bonuses: { included: true, file: "primes.csv" },
  payroll_deductions: { included: true, file: "acomptes_saisies.csv" },
  hour_bank_adjustments: {
    included: true,
    file: "bande_heures_corrections.csv (corrections et reports ; le compteur lui-même est recalculé)",
  },
  planning_signatures: {
    included: true,
    file: "signatures_planning.csv (semaines et mois signés, IP, appareil ; le tracé de signature reste chez l'employeur)",
  },
  employee_signatures: {
    included: true,
    file: "signatures_planning.csv (date d'enregistrement de la signature gardée ; le tracé reste chez l'employeur)",
  },
  planning_signature_requests: { included: true, file: "signatures_planning_envois.csv" },
  hygiene_rule_signatures: {
    included: true,
    file: "regles_hygiene_signees.csv (version, texte signé, date, IP, appareil ; le tracé reste chez l'employeur)",
  },
  register_entries: {
    included: true,
    file: "registres.csv (EPI remis et autres lignes de registre au nom du salarié)",
  },
  clock_pins: { included: true, file: "code_pin.json (existence et date seulement, jamais l'empreinte du code)" },
  employee_files: { included: true, file: "fichiers/ et fichiers.csv" },
  signature_requests: {
    included: true,
    file: "signatures/ et signatures.csv (sans les empreintes de jetons et de codes)",
  },
  privacy_requests: { included: true, file: "demandes_rgpd.csv" },
  candidates: { included: true, file: "candidature.csv (candidature qui a mené à l'embauche)" },
  onboarding_items: { included: true, file: "integration.csv" },
  employee_trainings: { included: true, file: "formations.csv (attestations dans fichiers/)" },
  employee_reviews: { included: true, file: "entretiens.csv (comptes rendus remis dans fichiers/)" },
  employee_skills: { included: true, file: "competences.csv" },
  sales_quiz_answers: { included: true, file: "qcm.csv (note, questions posées et réponses données)" },
  staff_meals: { included: true, file: "repas_personnel.csv (plat, prix payé, valeur du repas)" },
  employee_availabilities: { included: true, file: "disponibilites.csv" },
  planning_rest_prefills: {
    included: false,
    reason: "trace technique des jours déjà préremplis ; les repos posés sont dans absences.csv",
  },
  planning_notices: {
    included: false,
    reason:
      "copie technique du planning déjà envoyé (alerte de changement, v0.395) ; les horaires sont dans planning.csv et absences.csv",
  },
  accident_records: { included: true, file: "accidents_benins.csv (circonstances, blessure, soins)" },
  employee_health_coverages: { included: true, file: "mutuelle.csv (adhésion ou dispense, cotisations)" },
  employee_transport_allowances: { included: true, file: "transport.csv (indemnités de transport)" },
  employee_transport_passes: {
    included: true,
    file: "justificatifs_transport.csv (titres, périodes, prix, contrôle ; les justificatifs sont dans fichiers/)",
  },
  employee_transport_requests: {
    included: true,
    file: "demandes_transport.csv (demandes de justificatif et réponses)",
  },
};
export const CUSTOMER_EXPORT_TABLES: Record<
  string,
  { included: true; file: string } | { included: false; reason: string }
> = {
  customers: { included: true, file: "fiche.json" },
  reservations: { included: true, file: "reservations.csv" },
  quotes: { included: true, file: "devis.csv" },
  leads: { included: true, file: "demandes_commerciales.csv" },
  campaign_recipients: { included: true, file: "campagnes.csv (sans les jetons de désabonnement)" },
  whatsapp_sends: { included: true, file: "whatsapp.csv (messages WhatsApp envoyés au client, v0.447)" },
  loyalty_events: { included: true, file: "fidelite.csv" },
  loyalty_cards: { included: true, file: "carte_fidelite.csv (carte, dernier tampon, ajout aux Wallet, v0.571)" },
  privacy_requests: { included: true, file: "demandes_rgpd.csv" },
};

/** entries : tableau (petits exports) ou flux lu fichier par fichier (fichiers et PDF du salarié, jamais tous en mémoire). */
export type PersonalExport = { fileName: string; entries: ZipEntry[] | AsyncIterable<ZipEntry>; count: number };
/** Actions du journal remises au plus ; au-delà, LISEZMOI.txt le dit (avant, la coupe était muette et gardait les plus anciennes). */
const JOURNAL_MAX = 10_000;
const enc = new TextEncoder();
const json = (name: string, v: unknown): ZipEntry => ({
  name,
  bytes: enc.encode(JSON.stringify(v, null, 2)),
  compress: true,
});
const csvEntry = (name: string, head: string[], rows: (string | number | null | undefined)[][]): ZipEntry => ({
  name,
  bytes: enc.encode(csvTable(head, rows)),
  compress: true,
});
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : "");
const unseal = (v: string | null) => {
  if (!v) return null;
  try {
    return open(v);
  } catch {
    return "Illisible (clé de chiffrement)";
  }
};
const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase()
    .slice(0, 40) || "personne";

async function readme(
  ctx: AccessContext,
  dbx: DB,
  about: string,
  tables: typeof EMPLOYEE_EXPORT_TABLES,
  extra: string[],
) {
  const [org] = await dbx
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const [me] = await dbx
    .select({ name: schema.users.displayName })
    .from(schema.users)
    .where(eq(schema.users.id, ctx.userId));
  const lines = [
    `Export des données personnelles : ${about}`,
    `Organisation : ${org?.name ?? ""}`,
    `Généré le ${new Date().toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} (heure de Paris) par ${me?.name ?? "un utilisateur"}`,
    "",
    "Contenu :",
    ...Object.entries(tables).map(([t, x]) => `- ${t} : ${x.included ? x.file : `exclu (${x.reason})`}`),
    ...extra.map((e) => `- ${e}`),
    "",
    "Format : JSON (UTF-8) et CSV (séparateur « ; », ouvrable dans Excel).",
    "Export préparé par ALTAIR ; à vérifier avant transmission. ALTAIR ne transmet rien à la personne : la remise est faite par vos soins.",
  ];
  return { name: "LISEZMOI.txt", bytes: enc.encode(lines.join("\r\n")), compress: true } satisfies ZipEntry;
}

async function checkRequest(
  ctx: AccessContext,
  requestId: string | null | undefined,
  match: { employeeId?: string; customerId?: string },
  dbx: DB,
) {
  if (!requestId) return null;
  const r = await loadRequest(ctx, requestId, dbx);
  if (
    (match.employeeId && r.employeeId !== match.employeeId) ||
    (match.customerId && r.customerId !== match.customerId)
  )
    throw new PrivacyError("Cette demande ne concerne pas cette personne.");
  return r.id;
}

async function requestsCsv(ctx: AccessContext, where: ReturnType<typeof eq>, dbx: DB) {
  const rows = await dbx
    .select()
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), where))
    .orderBy(asc(P.receivedOn));
  return csvEntry(
    "demandes_rgpd.csv",
    ["Reçue le", "Type", "Canal", "Statut", "Date visée (saisie)", "Traitée le", "Suite donnée"],
    rows.map((r) => [
      r.receivedOn,
      requestTypeLabel(r.requestType),
      r.channel,
      requestStatusLabel(r.status),
      r.targetOn,
      r.respondedOn,
      r.outcome,
    ]),
  );
}

/**
 * Export RGPD d'un salarié : toutes SES données dans l'organisation (fiche avec NIR et IBAN déchiffrés, contrats, planning,
 * absences, pointages, fichiers, signatures, compte, journal de ses actions). Réservé à privacy.manage
 * ET team.sensitive ; tracé (audit + file_downloads). Jamais d'empreinte de mot de passe, de code PIN ou de jeton.
 */
export async function exportEmployeeData(
  ctx: AccessContext,
  employeeId: string,
  opts: { requestId?: string | null; ip?: string | null } = {},
  dbx: DB = defaultDb,
): Promise<PersonalExport> {
  assertPermission(ctx, "privacy.manage");
  assertPermission(ctx, "team.sensitive");
  if (!isUuid(employeeId)) throw new PrivacyError("Salarié introuvable.", { code: "introuvable" });
  const org = ctx.organizationId;
  const E = schema.employees;
  const [e] = await dbx
    .select()
    .from(E)
    .where(and(eq(E.id, employeeId), eq(E.organizationId, org)));
  if (!e) throw new PrivacyError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  const requestId = await checkRequest(ctx, opts.requestId, { employeeId: e.id }, dbx);
  const mine = <T extends { organizationId: unknown; employeeId: unknown }>(t: T) =>
    and(eq(t.organizationId as never, org), eq(t.employeeId as never, e.id));
  const entries: ZipEntry[] = [];

  const { socialSecurityEnc, ibanEnc, ...fiche } = e;
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(and(eq(schema.establishments.id, e.establishmentId), eq(schema.establishments.organizationId, org)));
  entries.push(
    json("fiche.json", {
      ...fiche,
      establishment: est?.name ?? null,
      socialSecurityNumber: unseal(socialSecurityEnc),
      iban: unseal(ibanEnc),
    }),
  );

  const C = schema.employeeContracts;
  const contracts = await dbx.select().from(C).where(mine(C)).orderBy(asc(C.startDate));
  entries.push(json("contrats.json", contracts));
  entries.push(
    csvEntry(
      "contrats.csv",
      [
        "Début",
        "Fin",
        "Type",
        "Poste",
        "Niveau",
        "Échelon",
        "Statut",
        "Heures hebdo",
        "Taux horaire brut",
        "Brut mensuel",
        "Fin de période d'essai",
        "Motif de fin",
        "DPAE",
        "DPAE le",
        "N° DPAE",
      ],
      contracts.map((c) => [
        c.startDate,
        c.endDate,
        c.kind,
        c.position,
        c.level,
        c.step,
        c.category,
        c.weeklyHours,
        c.hourlyRateGross,
        c.monthlyGross,
        c.trialEndDate,
        c.endReason,
        c.dpaeStatus,
        c.dpaeDeclaredOn,
        c.dpaeReference,
      ]),
    ),
  );

  const S = schema.shifts;
  const shifts = await dbx.select().from(S).where(mine(S)).orderBy(asc(S.date), asc(S.startTime));
  entries.push(
    csvEntry(
      "planning.csv",
      [
        "Date",
        "Équipe",
        "Début",
        "Fin",
        "Pause (min)",
        "Étiquette",
        "Début réel",
        "Fin réelle",
        "Pause réelle (min)",
        "Repas",
        "Absent",
        "Validé le",
      ],
      shifts.map((s) => [
        s.date,
        s.team,
        s.startTime,
        s.endTime,
        s.breakMinutes,
        s.tag,
        s.actualStart,
        s.actualEnd,
        s.actualBreakMinutes,
        s.meals,
        s.noShow ? "oui" : "non",
        iso(s.validatedAt),
      ]),
    ),
  );

  const A = schema.planningAbsences,
    R = schema.absenceRequests;
  const abs = await dbx.select().from(A).where(mine(A)).orderBy(asc(A.date));
  const reqs = await dbx.select().from(R).where(mine(R)).orderBy(asc(R.startDate));
  entries.push(
    csvEntry(
      "absences.csv",
      ["Origine", "Du", "Au", "Type", "Partie", "Statut", "Commentaire du salarié", "Réponse", "Créée le"],
      [
        ...abs.map((a) => ["planning", a.date, a.date, a.kind, a.part, "", "", "", iso(a.createdAt)]),
        ...reqs.map((r) => [
          "demande",
          r.startDate,
          r.endDate,
          r.kind,
          r.part,
          r.status,
          r.comment,
          r.decisionNote,
          iso(r.createdAt),
        ]),
      ],
    ),
  );

  const L = schema.leaveAdjustments;
  const adj = await dbx.select().from(L).where(mine(L)).orderBy(asc(L.effectiveDate));
  entries.push(
    csvEntry(
      "conges_reprises.csv",
      ["Compteur", "Date", "Nombre", "Motif", "Créée le"],
      adj.map((a) => [a.counter, a.effectiveDate, a.amount, a.reason, iso(a.createdAt)]),
    ),
  );

  const K = schema.clockEvents;
  const clocks = await dbx.select().from(K).where(mine(K)).orderBy(asc(K.at));
  entries.push(
    csvEntry(
      "pointages.csv",
      ["Journée", "Heure", "Type", "Source", "Statut", "Motif", "Motif d'annulation"],
      clocks.map((k) => [k.day, iso(k.at), k.kind, k.source, k.status, k.reason, k.cancelReason]),
    ),
  );

  const QA = schema.salesQuizAnswers,
    QZ = schema.salesQuizzes;
  const quizzes = await dbx
    .select({ day: QZ.day, questions: QZ.questions, picks: QA.picks, correct: QA.correct, total: QA.total })
    .from(QA)
    .innerJoin(QZ, eq(QZ.id, QA.quizId))
    .where(mine(QA))
    .orderBy(asc(QZ.day));
  entries.push(
    csvEntry(
      "qcm.csv",
      ["Date", "Note sur 20", "Question", "Réponse donnée", "Bonne réponse"],
      quizzes.flatMap((x) =>
        x.questions.map((q, i) => [
          x.day,
          markOf(x.correct, x.total),
          q.text,
          q.answers[x.picks[i]!] ?? null,
          q.answers[0]!,
        ]),
      ),
    ),
  );

  const PB = schema.payrollBonuses;
  const bonuses = await dbx.select().from(PB).where(mine(PB)).orderBy(asc(PB.date));
  entries.push(
    csvEntry(
      "primes.csv",
      ["Date", "Libellé", "Montant brut", "Saisie le"],
      bonuses.map((x) => [x.date, x.label, x.amountGross, iso(x.createdAt)]),
    ),
  );

  const PD = schema.payrollDeductions;
  const deds = await dbx.select().from(PD).where(mine(PD)).orderBy(asc(PD.monthFrom));
  entries.push(
    csvEntry(
      "acomptes_saisies.csv",
      [
        "Type",
        "Mois",
        "Jusqu'au mois",
        "Montant",
        "Statut",
        "Créancier",
        "Note",
        "Demandé par le salarié",
        "Créé le",
        "Décidé le",
        "Motif de la réponse",
        "Versé le",
      ],
      deds.map((d) => [
        d.kind,
        d.monthFrom,
        d.monthTo,
        d.amount,
        d.status,
        d.creditor,
        d.note,
        d.requestedByEmployee ? "oui" : "non",
        iso(d.createdAt),
        iso(d.decidedAt),
        d.decisionNote,
        d.paidOn,
      ]),
    ),
  );
  const HB = schema.hourBankAdjustments;
  const bank = await dbx.select().from(HB).where(mine(HB)).orderBy(asc(HB.effectiveDate));
  entries.push(
    csvEntry(
      "bande_heures_corrections.csv",
      ["Type", "Année", "Date", "Minutes", "Motif", "Créée le"],
      bank.map((b) => [b.kind, String(b.year), b.effectiveDate, String(b.minutes), b.reason, iso(b.createdAt)]),
    ),
  );
  const PS = schema.planningSignatures;
  const weekSigs = await dbx.select().from(PS).where(mine(PS)).orderBy(asc(PS.weekStart));
  const SG = schema.employeeSignatures;
  const kept = await dbx.select({ createdAt: SG.createdAt, ip: SG.ip, initials: SG.initials }).from(SG).where(mine(SG));
  entries.push(
    csvEntry(
      "signatures_planning.csv",
      ["Période", "Du", "Au", "Empreinte du planning signé", "Signée le", "Adresse IP", "Appareil"],
      [
        ...kept.map((k) => [
          `signature enregistrée${k.initials ? ` (paraphe ${k.initials})` : ""}`,
          "",
          "",
          "",
          iso(k.createdAt),
          k.ip,
          "",
        ]),
        ...weekSigs.map((x) => [x.period, x.weekStart, x.periodEnd, x.contentHash, iso(x.signedAt), x.ip, x.userAgent]),
      ],
    ),
  );
  const PR = schema.planningSignatureRequests;
  const sent = await dbx.select().from(PR).where(mine(PR)).orderBy(asc(PR.periodStart));
  entries.push(
    csvEntry(
      "signatures_planning_envois.csv",
      ["Période", "Du", "Au", "Premier envoi", "Dernier envoi", "Envois"],
      sent.map((x) => [x.period, x.periodStart, x.periodEnd, iso(x.firstSentAt), iso(x.sentAt), x.sends]),
    ),
  );
  const HR = schema.hygieneRuleSignatures;
  const hyg = await dbx
    .select({ v: HR.rulesVersion, text: HR.rulesText, at: HR.signedAt, ip: HR.ip, ua: HR.userAgent })
    .from(HR)
    .where(mine(HR))
    .orderBy(asc(HR.signedAt));
  entries.push(
    csvEntry(
      "regles_hygiene_signees.csv",
      ["Version", "Texte signé", "Signé le", "Adresse IP", "Appareil"],
      hyg.map((x) => [x.v, x.text, iso(x.at), x.ip, x.ua]),
    ),
  );

  const RE = schema.registerEntries;
  const regs = await dbx.select().from(RE).where(mine(RE)).orderBy(asc(RE.performedOn));
  entries.push(
    csvEntry(
      "registres.csv",
      [
        "Registre",
        "Intitulé",
        "Date",
        "Échéance",
        "Quantité",
        "Taille",
        "Observations",
        "Annulée le",
        "Motif d'annulation",
      ],
      regs.map((x) => [
        x.kind,
        x.title,
        x.performedOn,
        x.nextDueOn,
        x.quantity,
        x.size,
        x.observations,
        iso(x.cancelledAt),
        x.cancelReason,
      ]),
    ),
  );

  const AR = schema.accidentRecords;
  const accidents = await dbx.select().from(AR).where(mine(AR)).orderBy(asc(AR.occurredOn));
  entries.push(
    csvEntry(
      "accidents_benins.csv",
      [
        "N°",
        "Date",
        "Heure",
        "Lieu",
        "Circonstances",
        "Blessure",
        "Soins",
        "Soigné par",
        "Annulé le",
        "Motif d'annulation",
      ],
      accidents.map((x) => [
        String(x.recordNo),
        x.occurredOn,
        x.occurredTime,
        x.place,
        x.circumstances,
        x.injury,
        x.care,
        x.caregiver,
        iso(x.cancelledAt),
        x.cancelReason,
      ]),
    ),
  );

  const NL = schema.salesServerLinks;
  const links = await dbx.select().from(NL).where(mine(NL)).orderBy(asc(NL.serverLabel));
  entries.push(
    csvEntry(
      "noms_de_caisse.csv",
      ["Nom de serveur dans la caisse", "Associé le", "Modifié le"],
      links.map((l) => [l.serverLabel, iso(l.createdAt), iso(l.updatedAt)]),
    ),
  );

  // Développement de l'équipe (v0.161).
  const CA = schema.candidates;
  const cand = await dbx.select().from(CA).where(mine(CA)).orderBy(asc(CA.createdAt));
  entries.push(
    csvEntry(
      "candidature.csv",
      ["Reçue le", "Source", "Étape", "Entretien", "Appréciation", "Notes"],
      cand.map((c) => [iso(c.createdAt), c.source, c.stage, iso(c.interviewAt), c.rating, c.notes]),
    ),
  );
  const OI = schema.onboardingItems;
  const onb = await dbx.select().from(OI).where(mine(OI)).orderBy(asc(OI.dueOn));
  entries.push(
    csvEntry(
      "integration.csv",
      ["Étape", "Prévue le", "Faite le", "Comment"],
      onb.map((o) => [o.label, o.dueOn, iso(o.doneAt), o.doneHow]),
    ),
  );
  const TR = schema.employeeTrainings;
  const trs = await dbx.select().from(TR).where(mine(TR)).orderBy(asc(TR.createdAt));
  entries.push(
    csvEntry(
      "formations.csv",
      [
        "Formation",
        "Catégorie",
        "Organisme",
        "Statut",
        "Prévue le",
        "Faite le",
        "À renouveler avant",
        "Durée (h)",
        "Financement",
      ],
      trs.map((t) => [
        t.title,
        t.category,
        t.provider,
        t.status,
        t.plannedOn,
        t.doneOn,
        t.validUntil,
        t.hours,
        t.fundedBy,
      ]),
    ),
  );
  const RV = schema.employeeReviews;
  const rvs = await dbx.select().from(RV).where(mine(RV)).orderBy(asc(RV.createdAt));
  entries.push(
    csvEntry(
      "entretiens.csv",
      [
        "Type",
        "Statut",
        "Prévu le",
        "Fait le",
        "Compte rendu",
        "Objectifs",
        "Souhaits de formation",
        "Commentaire du salarié",
      ],
      rvs.map((r) => [
        r.kind,
        r.status,
        r.scheduledOn,
        r.doneOn,
        r.summary,
        r.objectives,
        r.trainingWishes,
        r.employeeComment,
      ]),
    ),
  );
  const ES = schema.employeeSkills;
  const sks = await dbx
    .select({ name: schema.skills.name, level: ES.level, on: ES.assessedOn })
    .from(ES)
    .innerJoin(schema.skills, eq(schema.skills.id, ES.skillId))
    .where(mine(ES));
  entries.push(
    csvEntry(
      "competences.csv",
      ["Compétence", "Niveau (0 à 4)", "Évalué le"],
      sks.map((k) => [k.name, k.level, k.on]),
    ),
  );
  const SM = schema.staffMeals;
  const meals = await dbx.select().from(SM).where(mine(SM)).orderBy(asc(SM.mealDate));
  entries.push(
    csvEntry(
      "repas_personnel.csv",
      ["Date", "Service", "Plat", "Portions", "Prix", "Payé (€)", "Valeur du repas (€)", "Annulé le", "Motif"],
      meals.map((m) => [
        m.mealDate,
        m.service,
        m.dishLabel,
        m.portions,
        m.pricing,
        m.amountPaid,
        m.mealValue,
        iso(m.cancelledAt),
        m.cancelReason,
      ]),
    ),
  );
  const AV = schema.employeeAvailabilities;
  const avail = await dbx.select().from(AV).where(mine(AV)).orderBy(asc(AV.weekday));
  entries.push(
    csvEntry(
      "disponibilites.csv",
      ["Jour (1 = lundi)", "Disponibilité", "De", "À", "Remarque"],
      avail.map((x) => [x.weekday, x.status, x.fromTime, x.toTime, x.note]),
    ),
  );
  const HC = schema.employeeHealthCoverages;
  const cov = await dbx.select().from(HC).where(mine(HC)).orderBy(asc(HC.startDate));
  entries.push(
    csvEntry(
      "mutuelle.csv",
      [
        "Type",
        "Organisme",
        "Part employeur (€/mois)",
        "Part salarié (€/mois)",
        "Motif de dispense",
        "Du",
        "Au",
        "Remarque",
      ],
      cov.map((x) => [
        x.kind,
        x.insurer,
        x.employerShare,
        x.employeeShare,
        x.dispenseReason,
        x.startDate,
        x.endDate,
        x.note,
      ]),
    ),
  );
  const TA = schema.employeeTransportAllowances;
  const tr = await dbx.select().from(TA).where(mine(TA)).orderBy(asc(TA.startDate));
  entries.push(
    csvEntry(
      "transport.csv",
      ["Dispositif", "Nom", "Montant mensuel employeur (€)", "Du", "Au"],
      tr.map((x) => [x.kind, x.label, x.monthlyAmount, x.startDate, x.endDate]),
    ),
  );
  const TP = schema.employeeTransportPasses;
  const passes = await dbx.select().from(TP).where(mine(TP)).orderBy(asc(TP.coverStart));
  entries.push(
    csvEntry(
      "justificatifs_transport.csv",
      [
        "Titre",
        "Opérateur",
        "Prix (€)",
        "Du",
        "Au",
        "Prise en charge (%)",
        "Contrôle",
        "Motif du refus",
        "Déposé par",
        "Déposé le",
      ],
      passes.map((x) => [
        x.kind,
        x.operator,
        x.amount,
        x.coverStart,
        x.coverEnd,
        x.employerRatePct,
        x.review,
        x.refusalReason,
        x.source,
        x.createdAt.toISOString(),
      ]),
    ),
  );
  const TQ = schema.employeeTransportRequests;
  const asks = await dbx.select().from(TQ).where(mine(TQ)).orderBy(asc(TQ.month));
  entries.push(
    csvEntry(
      "demandes_transport.csv",
      ["Mois", "Motif", "Demandé le", "Réponse", "Répondu le"],
      asks.map((x) => [x.month, x.reason, x.sentAt.toISOString(), x.answer, x.answeredAt?.toISOString() ?? null]),
    ),
  );

  const [pin] = await dbx
    .select({ updatedAt: schema.clockPins.updatedAt })
    .from(schema.clockPins)
    .where(mine(schema.clockPins));
  entries.push(
    json("code_pin.json", {
      codePinDefini: !!pin,
      modifieLe: pin?.updatedAt ?? null,
      note: "Le code lui-même n'est jamais exporté (seule son empreinte est conservée).",
    }),
  );

  // Fichiers et PDF : métadonnées seulement ici (taille comprise) ; le contenu est lu un par un pendant l'envoi.
  const F = schema.employeeFiles;
  const files = await dbx
    .select({
      id: F.id,
      category: F.category,
      title: F.title,
      period: F.period,
      fileName: F.fileName,
      mime: F.mime,
      size: F.size,
      visibleToEmployee: F.visibleToEmployee,
      createdAt: F.createdAt,
      sha256: F.sha256,
    })
    .from(F)
    .where(mine(F))
    .orderBy(asc(F.createdAt));
  const G = schema.signatureRequests;
  const sigs = await dbx
    .select({
      id: G.id,
      title: G.title,
      kind: G.kind,
      status: G.status,
      signerEmail: G.signerEmail,
      createdAt: G.createdAt,
      signedAt: G.signedAt,
      signedName: G.signedName,
      documentSha256: G.documentSha256,
      signedSha256: G.signedSha256,
      events: G.events,
      docSize: sql<number>`octet_length(${G.documentPdf})`.mapWith(Number),
      signedSize: sql<number | null>`octet_length(${G.signedPdf})`.mapWith(Number),
    })
    .from(G)
    .where(mine(G))
    .orderBy(asc(G.createdAt));
  const total = files.reduce((a, f) => a + f.size, 0) + sigs.reduce((a, g) => a + g.docSize + (g.signedSize ?? 0), 0);
  if (total > MAX_ZIP_BYTES)
    throw new PrivacyExportTooLargeError(
      "Export trop volumineux (plus de 200 Mo de fichiers) : il n'a pas été préparé. Voir les problèmes connus (K-133).",
    );
  type Blob = { name: string; kind: "file" | "doc" | "signed"; id: string };
  const blobs: Blob[] = [];
  const used = new Set<string>();
  const fileRows: (string | number | null)[][] = [];
  for (const f of files) {
    const path = safeZipName(
      ["fichiers", `${todayParis(f.createdAt)} ${f.title}${extensionSure(f.fileName, f.mime)}`],
      used,
    );
    blobs.push({ name: path, kind: "file", id: f.id });
    fileRows.push([
      path,
      fileCategoryLabel(f.category),
      f.title,
      f.period,
      f.size,
      f.visibleToEmployee ? "oui" : "non",
      iso(f.createdAt),
      f.sha256,
    ]);
  }
  entries.push(
    csvEntry(
      "fichiers.csv",
      ["Fichier", "Catégorie", "Titre", "Mois", "Taille (octets)", "Visible par le salarié", "Déposé le", "SHA-256"],
      fileRows,
    ),
  );

  const sigRows: (string | number | null)[][] = [];
  for (const g of sigs) {
    const base = `${todayParis(g.createdAt)} ${g.title}`;
    const doc = safeZipName(["signatures", `${base} (envoyé).pdf`], used);
    blobs.push({ name: doc, kind: "doc", id: g.id });
    let signed: string | null = null;
    if (g.signedSize !== null) {
      signed = safeZipName(["signatures", `${base} (signé).pdf`], used);
      blobs.push({ name: signed, kind: "signed", id: g.id });
    }
    sigRows.push([
      g.title,
      g.kind,
      g.status,
      g.signerEmail,
      iso(g.createdAt),
      iso(g.signedAt),
      g.signedName,
      g.documentSha256,
      g.signedSha256,
      doc,
      signed,
      JSON.stringify(g.events),
    ]);
  }
  entries.push(
    csvEntry(
      "signatures.csv",
      [
        "Titre",
        "Type",
        "Statut",
        "E-mail du signataire",
        "Envoyé le",
        "Signé le",
        "Nom saisi",
        "SHA-256 envoyé",
        "SHA-256 signé",
        "Fichier envoyé",
        "Fichier signé",
        "Journal de preuve",
      ],
      sigRows,
    ),
  );

  const extra: string[] = [];
  let journalCount = 0;
  if (e.userId) {
    const [u] = await dbx
      .select({
        email: schema.users.email,
        name: schema.users.displayName,
        createdAt: schema.users.createdAt,
        lastLoginAt: schema.users.lastLoginAt,
        totp: schema.users.totpEnabledAt,
      })
      .from(schema.users)
      .where(eq(schema.users.id, e.userId));
    const [m] = await dbx
      .select({ role: schema.memberships.role, createdAt: schema.memberships.createdAt })
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, e.userId), eq(schema.memberships.organizationId, org)));
    // Appareils connus (adresse IP comprise) : ils sont conservés 12 mois, donc remis à la personne (audit du 23/12/2026).
    const KD = schema.knownDevices;
    const devices = await dbx
      .select({ label: KD.label, ip: KD.lastIp, firstSeenAt: KD.firstSeenAt, lastSeenAt: KD.lastSeenAt })
      .from(KD)
      .where(eq(KD.userId, e.userId))
      .orderBy(asc(KD.firstSeenAt));
    entries.push(
      json(
        "compte.json",
        u
          ? {
              email: u.email,
              nom: u.name,
              creeLe: u.createdAt,
              derniereConnexion: u.lastLoginAt,
              doubleAuthentification: !!u.totp,
              roleDansOrganisation: m ? ROLE_LABEL[m.role] : null,
              membreDepuis: m?.createdAt ?? null,
              appareils: devices.map((d) => ({
                appareil: d.label,
                derniereAdresseIp: d.ip,
                premiereConnexion: d.firstSeenAt,
                derniereConnexion: d.lastSeenAt,
              })),
            }
          : null,
      ),
    );
    // Journal : actions de la personne et actions sur sa fiche, SANS le contenu avant/après (données de tiers possibles).
    const L = schema.auditLog;
    const logs = await dbx
      .select({ at: L.createdAt, action: L.action, entityType: L.entityType, userId: L.userId })
      .from(L)
      .where(
        and(
          eq(L.organizationId, org),
          or(eq(L.userId, e.userId), and(eq(L.entityType, "employee"), eq(L.entityId, e.id))),
        ),
      )
      .orderBy(desc(L.createdAt))
      .limit(JOURNAL_MAX);
    journalCount = logs.length;
    entries.push(
      csvEntry(
        "journal.csv",
        ["Date", "Action", "Objet", "Faite par la personne"],
        logs.map((l) => [iso(l.at), l.action, l.entityType, l.userId === e.userId ? "oui" : "non"]),
      ),
    );
  } else {
    extra.push("compte : aucun compte ALTAIR relié à cette fiche");
    const L = schema.auditLog;
    const logs = await dbx
      .select({ at: L.createdAt, action: L.action, entityType: L.entityType })
      .from(L)
      .where(and(eq(L.organizationId, org), eq(L.entityType, "employee"), eq(L.entityId, e.id)))
      .orderBy(desc(L.createdAt))
      .limit(JOURNAL_MAX);
    journalCount = logs.length;
    entries.push(
      csvEntry(
        "journal.csv",
        ["Date", "Action", "Objet", "Faite par la personne"],
        logs.map((l) => [iso(l.at), l.action, l.entityType, "non"]),
      ),
    );
  }
  if (journalCount === JOURNAL_MAX)
    extra.push(
      `journal.csv : seulement les ${JOURNAL_MAX.toLocaleString("fr-FR")} actions les plus récentes ; demandez les précédentes si la personne les réclame`,
    );
  entries.push(await requestsCsv(ctx, eq(P.employeeId, e.id), dbx));
  extra.push(
    "compte.json : e-mail, nom, rôle dans cette organisation, appareils de connexion (jamais le mot de passe ni le secret de double authentification)",
    "journal.csv : date, action et type d'objet (le contenu avant/après est exclu : il peut concerner des tiers)",
  );
  entries.unshift(await readme(ctx, dbx, `salarié ${e.firstName} ${e.lastName}`.trim(), EMPLOYEE_EXPORT_TABLES, extra));

  const fileName = `rgpd-salarie-${slug(`${e.firstName}-${e.lastName}`)}-${todayParis()}.zip`;
  const count = entries.length + blobs.length;
  await dbx.transaction(async (tx) => {
    await tx.insert(schema.fileDownloads).values({
      organizationId: org,
      userId: lecteurReel(ctx),
      source: "privacy_export",
      entityId: e.id,
      fileName,
      sensitivity: "restreint",
      disposition: "zip",
      ip: opts.ip ?? null,
    });
    await writeAudit(tx, {
      organizationId: org,
      userId: ctx.userId,
      action: "privacy.export_employee",
      entityType: "employee",
      entityId: e.id,
      after: { employeeId: e.id, requestId, files: count, bytes: total },
      ip: opts.ip ?? null,
    });
  });
  async function* stream(): AsyncGenerator<ZipEntry> {
    yield* entries;
    for (const b of blobs) {
      // Relu avec l'organisation ET le salarié : un identifiant ne sort jamais d'un autre dossier.
      let data: Buffer | null | undefined;
      if (b.kind === "file")
        data = (
          await dbx
            .select({ data: F.data })
            .from(F)
            .where(and(eq(F.id, b.id), mine(F)))
        )[0]?.data;
      if (b.kind === "file" && data) data = openFileData(data);
      else {
        const [g] = await dbx
          .select({ doc: G.documentPdf, signed: G.signedPdf })
          .from(G)
          .where(and(eq(G.id, b.id), mine(G)));
        const raw = b.kind === "doc" ? g?.doc : g?.signed;
        data = raw ? openFileData(raw) : raw;
      }
      if (!data) continue;
      yield { name: b.name, bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
    }
  }
  return { fileName, entries: stream(), count };
}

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

  const R = schema.reservations;
  const res = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, org), eq(R.customerId, c.id)))
    .orderBy(asc(R.day), asc(R.time));
  entries.push(
    csvEntry(
      "reservations.csv",
      [
        "Établissement",
        "Date",
        "Heure",
        "Couverts",
        "Statut",
        "Origine",
        "Nom",
        "Téléphone",
        "E-mail",
        "Demande du client",
        "Créée le",
        "Annulée le",
        "Motif d'annulation",
      ],
      res.map((r) => [
        estName.get(r.establishmentId) ?? "",
        r.day,
        r.time,
        r.covers,
        r.status,
        r.source,
        r.name,
        r.phone,
        r.email,
        r.request,
        iso(r.createdAt),
        iso(r.cancelledAt),
        r.cancelReason,
      ]),
    ),
  );

  const Q = schema.quotes;
  const quotes = await dbx
    .select()
    .from(Q)
    .where(and(eq(Q.organizationId, org), eq(Q.customerId, c.id)))
    .orderBy(asc(Q.issuedOn));
  entries.push(
    csvEntry(
      "devis.csv",
      [
        "Numéro",
        "Établissement",
        "Intitulé",
        "Événement le",
        "Invités",
        "Statut",
        "Émis le",
        "Valable jusqu'au",
        "Nom",
        "Société",
        "E-mail",
        "Téléphone",
        "Adresse",
        "Total HT",
        "TVA",
        "Total TTC",
        "Acompte",
      ],
      quotes.map((q) => [
        q.number,
        estName.get(q.establishmentId) ?? "",
        q.title,
        q.eventDate,
        q.guests,
        q.status,
        q.issuedOn,
        q.validUntil,
        q.clientName,
        q.clientCompany,
        q.clientEmail,
        q.clientPhone,
        q.clientAddress,
        q.totalHt,
        q.totalVat,
        q.totalTtc,
        q.depositAmount,
      ]),
    ),
  );
  entries.push(json("devis.json", quotes));

  const L = schema.leads;
  const leads = await dbx
    .select()
    .from(L)
    // Une demande de groupe faite en ligne n'est liée à aucune fiche : retrouvée par l'adresse e-mail du client.
    .where(
      and(
        eq(L.organizationId, org),
        or(
          eq(L.customerId, c.id),
          c.email
            ? and(isNull(L.customerId), sql`lower(trim(${L.email})) = ${c.email.trim().toLowerCase()}`)
            : undefined,
        ),
      ),
    )
    .orderBy(asc(L.createdAt));
  entries.push(
    csvEntry(
      "demandes_commerciales.csv",
      [
        "Établissement",
        "Intitulé",
        "Événement le",
        "Invités",
        "Budget annoncé TTC",
        "Contact",
        "Société",
        "E-mail",
        "Téléphone",
        "Étape",
        "Créée le",
      ],
      leads.map((l) => [
        estName.get(l.establishmentId) ?? "",
        l.title,
        l.eventDate,
        l.guests,
        l.budgetTtc,
        l.contactName,
        l.company,
        l.email,
        l.phone,
        l.stage,
        iso(l.createdAt),
      ]),
    ),
  );

  const CR = schema.campaignRecipients,
    MC = schema.marketingCampaigns;
  const camp = await dbx
    .select({
      email: CR.email,
      at: CR.createdAt,
      unsub: CR.unsubscribedAt,
      title: MC.title,
      subject: MC.subject,
      sentAt: MC.sentAt,
    })
    .from(CR)
    .innerJoin(MC, and(eq(MC.id, CR.campaignId), eq(MC.organizationId, org)))
    .where(and(eq(CR.organizationId, org), eq(CR.customerId, c.id)))
    .orderBy(asc(CR.createdAt));
  entries.push(
    csvEntry(
      "campagnes.csv",
      ["Campagne", "Objet", "Envoyée le", "Adresse", "Désabonné le"],
      camp.map((x) => [x.title, x.subject, iso(x.sentAt), x.email, iso(x.unsub)]),
    ),
  );

  const WS = schema.whatsappSends;
  const wa = await dbx
    .select()
    .from(WS)
    .where(and(eq(WS.organizationId, org), eq(WS.customerId, c.id)))
    .orderBy(asc(WS.createdAt));
  entries.push(
    csvEntry(
      "whatsapp.csv",
      ["Établissement", "Modèle", "Numéro", "Statut", "Créé le", "Envoyé le"],
      wa.map((x) => [
        estName.get(x.establishmentId) ?? "",
        x.template,
        x.phone,
        x.status,
        iso(x.createdAt),
        iso(x.sentAt),
      ]),
    ),
  );

  const LE = schema.loyaltyEvents;
  const loyalty = await dbx
    .select()
    .from(LE)
    .where(and(eq(LE.organizationId, org), eq(LE.customerId, c.id)))
    .orderBy(asc(LE.createdAt));
  entries.push(
    csvEntry(
      "fidelite.csv",
      ["Établissement", "Mouvement", "Visites", "Libellé", "Le"],
      loyalty.map((x) => [
        estName.get(x.establishmentId) ?? "",
        x.kind === "recompense" ? "Récompense remise" : "Ajustement",
        x.visits,
        x.label,
        iso(x.createdAt),
      ]),
    ),
  );

  const LC = schema.loyaltyCards;
  const cards = await dbx
    .select()
    .from(LC)
    .where(and(eq(LC.organizationId, org), eq(LC.customerId, c.id)))
    .orderBy(asc(LC.createdAt));
  entries.push(
    csvEntry(
      "carte_fidelite.csv",
      ["Établissement", "Carte", "Créée par", "Créée le", "Dernier tampon", "Apple Wallet", "Google Wallet"],
      cards.map((x) => [
        estName.get(x.establishmentId) ?? "",
        x.code,
        x.source === "inscription" ? "Le client (QR)" : "L'équipe",
        iso(x.createdAt),
        iso(x.lastStampAt),
        iso(x.appleWalletAt),
        iso(x.googleWalletAt),
      ]),
    ),
  );

  entries.push(await requestsCsv(ctx, eq(P.customerId, c.id), dbx));
  entries.unshift(
    await readme(
      ctx,
      dbx,
      c.anonymizedAt ? "client anonymisé" : `client ${[c.firstName, c.lastName].filter(Boolean).join(" ")}`,
      CUSTOMER_EXPORT_TABLES,
      c.anonymizedAt
        ? [`fiche anonymisée le ${c.anonymizedAt.toISOString()} : seules les données restantes figurent dans l'export`]
        : [],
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

/* ───────────── Modèles à valider ───────────── */

async function facts(ctx: AccessContext, dbx: DB): Promise<TemplateFacts> {
  const [org] = await dbx
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const ests = await listEstablishments(ctx, dbx);
  return {
    organization: org?.name ?? "",
    establishments: ests.map((r) => r.e.name),
    generatedOn: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }),
  };
}

export async function privacyTemplate(
  ctx: AccessContext,
  slugName: string,
  dbx: DB = defaultDb,
): Promise<{ slug: TemplateSlug; label: string; text: string }> {
  assertPermission(ctx, "privacy.view");
  const t = TEMPLATES.find((x) => x.slug === slugName);
  if (!t) throw new PrivacyError("Modèle introuvable.", { code: "introuvable" });
  return { slug: t.slug, label: t.label, text: t.build(await facts(ctx, dbx)) };
}

/**
 * Équipe (lot 4, étape 1) : fiches salariés, contrats et avenants, registre unique du personnel.
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 * NIR et IBAN sont chiffrés au repos (AES-256-GCM) et ne sont lisibles qu'avec la permission team.sensitive.
 */
import { fusionner } from "@/lib/web/saisie-fusion";
import { employeeTransfers } from "@/lib/services/team/employee-homes";
import { type TypedUnits, typedNumber } from "@/lib/format/nombre-saisi";
import { heuresSaisies } from "@/lib/format/heures-saisies";
import { pluriel } from "@/lib/format/pluriel";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { mapLimit } from "@/lib/db/concurrency";
import { canonicalNationality } from "@/lib/team/nationalities";
import { legacyWorkPermitFields, workPermitsSchema } from "@/lib/team/work-permits";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  max,
  min,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import { chiffresTelephone, trouveMots } from "@/lib/format/sans-accent";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { assertPermission, canReadPayroll, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import {
  CDD_REASONS,
  CONTRACT_KINDS,
  contractChains,
  FIXED_TERM,
  HCR_LEVELS,
  HCR_POLES,
  HCR_POSITIONS,
  HCR_STEPS,
  hcrPosition,
  isActiveOn,
  mask,
  normalizeIban,
  normalizeNir,
  type ContractKind,
} from "@/lib/team/hr";
import { writeAudit } from "@/lib/services/core/audit";
import { noticeIbanChange } from "@/lib/services/account/security-alerts";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import { inAssistance } from "@/lib/services/core/assistance-guard";
import { dpaeVue } from "@/lib/team/dpae";
import { belowMinimum } from "@/lib/team/minimum-wage";
import { requireEstablishment, resolveEstablishmentScope } from "@/lib/services/core/scope";
import { offboardEmployee, type ExitOutcome } from "@/lib/services/team/employee-exit";
import { moveEmployee } from "@/lib/services/team/employee-move";
import { assertEmployeePeriodOpen } from "@/lib/services/finance/period-guard";
import { D, addDays, computePayrollEstimate } from "@/lib/finance";
import { payrollCostInputs } from "@/lib/services/team/payroll-cost";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { todayParis } from "@/lib/web/scope";

export class TeamError extends DomainError {}
const NEXT_DUE_REFUSED = "Votre rôle ne permet pas de saisir la date de prochaine visite médicale.";
const HR_SENSITIVE_REFUSED = "Votre rôle ne permet pas de saisir le titre de séjour ou la visite médicale.";
/**
 * ADR-095 : titre de séjour (type, n°, fin de validité) et visites médicales (dernière, prochaine) ne sont rendus qu'aux rôles
 * qui ont team.sensitive ; les autres reçoivent null. En écriture, ces champs sont ignorés (valeurs conservées) pour ces rôles.
 */
const HR_SENSITIVE_FIELDS = [
  "workPermitType",
  "workPermitNumber",
  "workPermitExpiry",
  "medicalVisitDate",
  "medicalVisitNextDue",
] as const;
type HrSensitive = Record<(typeof HR_SENSITIVE_FIELDS)[number], string | null>;
/**
 * Pendant une assistance ALTAIR (audit admin AA-05, v0.602+) : NIR, IBAN, titre de séjour, visites médicales et RQTH restent
 * masqués même avec team.sensitive ; « Afficher » les montre, inscrit au journal du client.
 */
const seesHrSensitive = (ctx: AccessContext, reveal = false) =>
  hasPermission(ctx, "team.sensitive") && (reveal || !inAssistance());
const hideHrSensitive = <T extends HrSensitive>(canSee: boolean, e: T): T =>
  canSee
    ? e
    : {
        ...e,
        ...Object.fromEntries(HR_SENSITIVE_FIELDS.map((k) => [k, null])),
        ...("workPermits" in e ? { workPermits: [] } : {}),
        // Audit RH v0.610 (RHA-P0-1) : RQTH et suivi médical renforcé sont des données de santé (RGPD art. 9).
        ...("disability" in e ? { disability: false } : {}),
        ...("reinforcedMedical" in e ? { reinforcedMedical: false } : {}),
      };
/**
 * État civil, domicile et banque (audit 360 C13-002, RGPD art. 5 : seulement ce qui sert à la mission) : rendus à ceux qui
 * tiennent les dossiers (team.manage) ou les données sensibles (team.sensitive). Chef de cuisine et contrôleur de gestion,
 * qui ont seulement team.view, gardent le nom, le téléphone, l'e-mail, le poste et le contact d'urgence.
 */
const CIVIL_FIELDS = [
  "gender",
  "birthDate",
  "birthPlace",
  "birthDepartment",
  "birthCountry",
  "nationality",
  "familySituation",
  "addressLine",
  "postalCode",
  "city",
  "bic",
  "accountHolder",
  "notes",
] as const;
export const seesCivilStatus = (ctx: AccessContext) =>
  hasPermission(ctx, "team.manage") || hasPermission(ctx, "team.sensitive");
const hideCivilStatus = <T extends Record<(typeof CIVIL_FIELDS)[number], string | null>>(canSee: boolean, e: T): T =>
  canSee ? e : { ...e, ...Object.fromEntries(CIVIL_FIELDS.map((k) => [k, null])) };
/**
 * Fiche d'une personne pour un écran qui n'est pas la sienne (planning, registre) : état civil, titres et visites selon les
 * droits, et jamais le numéro de sécurité sociale ni l'IBAN, même chiffrés (C13-026).
 */
export const employeeForOthers = <T extends typeof schema.employees.$inferSelect>(ctx: AccessContext, e: T): T => ({
  ...hideCivilStatus(seesCivilStatus(ctx), hideHrSensitive(seesHrSensitive(ctx), e)),
  socialSecurityEnc: null,
  ibanEnc: null,
});
/** Fins de contrat qui ne disent rien de la personne : une nouvelle version du contrat, ou un changement de restaurant. */
const NEUTRAL_END = new Set<string | null>(["avenant", "mutation_groupe"]);
/**
 * Contrat d'une personne pour un autre écran que le sien : montants selon la lecture de la paie, motif de départ
 * (licenciement, rupture de la période d'essai…) pour ceux qui tiennent les dossiers. La date de fin reste (C13-047).
 */
export function contractForOthers<
  C extends { hourlyRateGross: string | null; monthlyGross: string | null; endReason: string | null } | null,
>(ctx: AccessContext, c: C): C {
  if (!c) return c;
  return {
    ...c,
    ...(canReadPayroll(ctx) ? {} : { hourlyRateGross: null, monthlyGross: null }),
    ...(seesCivilStatus(ctx) || NEUTRAL_END.has(c.endReason) ? {} : { endReason: null }),
  };
}
const withoutHrSensitive = <T extends Record<string, unknown>>(fields: T) =>
  Object.fromEntries(
    Object.entries(fields).filter(
      ([k]) =>
        k !== "workPermits" &&
        k !== "disability" &&
        k !== "reinforcedMedical" &&
        !(HR_SENSITIVE_FIELDS as readonly string[]).includes(k),
    ),
  ) as Omit<T, (typeof HR_SENSITIVE_FIELDS)[number]>;

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année.");
/** Durée en heures : « 39 », « 24,5 » ou « 35h30 ». */
/** Aucun contrat ne dépasse la durée maximale d'une semaine exceptionnelle (60 h, art. L3121-21 du code du travail). */
const MAX_WEEKLY_HOURS = 60;
const optHours = (label: string) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v?.trim() ? heuresSaisies(v) : null))
    .refine((v) => v === null || /^\d{1,4}(\.\d{1,2})?$/.test(v), `${label} invalide (ex. 39, 24,5 ou 35h30)`)
    // Une durée du mois (151,67) acceptée comme durée de la semaine faussait compteurs, seuils et masse salariale (C02-032).
    .refine(
      (v) => v === null || !(Number(v) > MAX_WEEKLY_HOURS),
      `${label} supérieure à ${MAX_WEEKLY_HOURS} h : indiquez les heures par semaine, pas par mois (35 h par semaine = 151,67 h par mois)`,
    );
/** Au-delà, c'est une virgule oubliée (1250 au lieu de 12,50) ou un salaire du mois tapé dans le taux horaire. */
const MAX_HOURLY_GROSS = 500;
const MAX_MONTHLY_GROSS = 100_000;
const optDecimal = (label: string, scale: number, units: TypedUnits) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ? typedNumber(v, units) : null))
    .refine((v) => v === null || new RegExp(`^\\d{1,10}(\\.\\d{1,${scale}})?$`).test(v), `${label} invalide`);

export const employeeSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  team: z.string().trim().min(2, "Équipe obligatoire").max(40),
  gender: z
    .enum(["F", "M", "X"])
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => v || null),
  firstName: z.string().trim().min(1, "Prénom obligatoire").max(80),
  birthName: z.string().trim().min(1, "Nom de naissance obligatoire").max(80),
  lastName: z
    .string()
    .trim()
    .max(80)
    .optional()
    .nullable()
    .transform((v) => v || null),
  birthDate: optDate,
  birthPlace: optText(120),
  /** v0.283 : choisie dans la liste des pays (`NATIONALITIES`), gardée au féminin (« française »). */
  nationality: optText(60).transform((v, c) => {
    if (v === null) return null;
    const n = canonicalNationality(v);
    if (!n) {
      c.addIssue({ code: "custom", message: "Choisissez la nationalité dans la liste des pays" });
      return z.NEVER;
    }
    return n;
  }),
  birthCountry: optText(60),
  /** Département de naissance (DPAE) : 2 chiffres, 2A/2B, 3 chiffres outre-mer, 99 = né à l'étranger. */
  birthDepartment: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .nullable()
    .transform((v) => (v ? v.replace(/^(\d)$/, "0$1") : null))
    .refine(
      (v) => v === null || /^([0-9]{2}|2[AB]|9[78][0-9])$/.test(v),
      "Département de naissance invalide (ex. 75, 2A, 971, 99 si né à l'étranger)",
    ),
  familySituation: optText(40),
  workPermitType: optText(80),
  workPermitNumber: optText(40),
  workPermitExpiry: optDate,
  /**
   * v0.326 : autorisations de travail (plusieurs). Non transmis = inchangé. Transmis : remplace la liste, et les trois champs
   * ci-dessus reprennent l'autorisation en cours (`legacyWorkPermitFields`).
   */
  workPermits: workPermitsSchema.optional(),
  email: z
    .string()
    .trim()
    .max(160)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine(
      (v) => v === null || z.string().email().safeParse(v).success,
      "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).",
    ),
  phone: optText(30),
  addressLine: optText(160),
  postalCode: optText(10),
  city: optText(80),
  emergencyContact: optText(160),
  emergencyPhone: optText(30),
  bic: z
    .string()
    .trim()
    .max(20)
    .optional()
    .nullable()
    .transform((v) => (v ? v.replace(/\s/g, "").toUpperCase() : null))
    .refine((v) => v === null || /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(v), "BIC invalide"),
  accountHolder: optText(120),
  disability: z
    .union([z.boolean(), z.literal("on"), z.literal("")])
    .optional()
    .transform((v) => v === true || v === "on"),
  medicalVisitDate: optDate,
  reinforcedMedical: z
    .union([z.boolean(), z.literal("on"), z.literal("")])
    .optional()
    .transform((v) => v === true || v === "on"),
  notes: optText(1000),
  /** Non transmis = inchangé ; chaîne vide = effacé. */
  socialSecurity: z.string().optional(),
  iban: z.string().optional(),
  /** Prochaine visite médicale (date saisie, ADR-095) : non transmis = inchangé ; chaîne vide = effacé ; réservé à team.sensitive. */
  medicalVisitNextDue: z
    .string()
    .optional()
    .refine(
      (v) => v === undefined || v === "" || isCalendarDay(v),
      "Date de prochaine visite incomplète : choisissez le jour, le mois et l'année.",
    ),
});
export type EmployeeInput = z.input<typeof employeeSchema>;

export const contractSchema = z
  .object({
    kind: z.enum(CONTRACT_KINDS.map((k) => k.code) as [ContractKind, ...ContractKind[]], {
      message: "Type de contrat obligatoire",
    }),
    startDate: isoDate,
    endDate: optDate,
    trialEndDate: optDate,
    position: z.string().trim().min(2, "Poste obligatoire").max(80),
    level: z
      .enum(HCR_LEVELS)
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => v || null),
    step: z
      .enum(HCR_STEPS)
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => v || null),
    category: z.enum(["employe", "agent_maitrise", "cadre"]).default("employe"),
    weeklyHours: optHours("Durée hebdomadaire"),
    hourlyRateGross: optDecimal("Taux horaire brut", 4, "€/h"),
    monthlyGross: optDecimal("Salaire mensuel brut", 2, "€"),
    cddReason: z
      .enum(CDD_REASONS.map((r) => r.code) as [string, ...string[]])
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => v || null),
    replacedPerson: optText(120),
    partTimeSchedule: optText(300),
    internTutor: optText(120),
    internPlace: optText(200),
    mealBenefit: z
      .enum(["nature", "indemnite", "aucun"])
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => v || null),
    /** Heure d'embauche (DPAE), HH:MM. */
    hireTime: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine(
        (v) => v === null || /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v),
        "Heure d'embauche incomplète : écrivez-la comme 14:30.",
      ),
  })
  .superRefine((c, ctx) => {
    const fixed = FIXED_TERM.includes(c.kind);
    if (fixed && !c.endDate)
      ctx.addIssue({ code: "custom", path: ["endDate"], message: "Date de fin obligatoire pour ce type de contrat" });
    if (c.kind === "cdi" && c.endDate)
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "Un CDI n'a pas de date de fin à la signature (utilisez « Fin de contrat »)",
      });
    if (c.endDate && c.endDate < c.startDate)
      ctx.addIssue({ code: "custom", path: ["endDate"], message: "La fin précède le début" });
    if (c.trialEndDate && c.trialEndDate < c.startDate)
      ctx.addIssue({ code: "custom", path: ["trialEndDate"], message: "La période d'essai finit avant le début" });
    if (c.kind === "cdd" && !c.cddReason)
      ctx.addIssue({ code: "custom", path: ["cddReason"], message: "Motif du CDD obligatoire" });
    if (c.cddReason === "remplacement" && !c.replacedPerson)
      ctx.addIssue({ code: "custom", path: ["replacedPerson"], message: "Nom de la personne remplacée obligatoire" });
    // RH-004 : le tuteur du stagiaire va dans la partie « stagiaires » du registre (economie.gouv.fr) ; demandé dans le formulaire, « À compléter » au registre s'il manque.
    // v0.298 : la durée hebdomadaire vient du contrat lui-même (contrats, DPAE, planning) ; seuls l'extra, le stage et le dirigeant s'en passent.
    if (!c.weeklyHours && !["extra", "stage", "dirigeant"].includes(c.kind))
      ctx.addIssue({
        code: "custom",
        path: ["weeklyHours"],
        message: "Durée hebdomadaire du contrat obligatoire (ex. 35, 39 ou 42 h)",
      });
    if (c.weeklyHours && Number(c.weeklyHours) > 48)
      ctx.addIssue({ code: "custom", path: ["weeklyHours"], message: "48 h par semaine au maximum" });
    if (c.hourlyRateGross && Number(c.hourlyRateGross) > MAX_HOURLY_GROSS)
      ctx.addIssue({
        code: "custom",
        path: ["hourlyRateGross"],
        message: `Taux horaire brut : ${MAX_HOURLY_GROSS} € au plus. Vérifiez la virgule (12,50) : c'est le salaire d'une heure, pas du mois`,
      });
    if (c.monthlyGross && Number(c.monthlyGross) > MAX_MONTHLY_GROSS)
      ctx.addIssue({
        code: "custom",
        path: ["monthlyGross"],
        message: "Salaire mensuel brut : 100 000 € au plus. Vérifiez la virgule",
      });
    if (c.kind !== "dirigeant" && c.kind !== "stage" && !c.hourlyRateGross && !c.monthlyGross)
      ctx.addIssue({
        code: "custom",
        path: ["hourlyRateGross"],
        message: "Taux horaire ou salaire mensuel brut obligatoire",
      });
  })
  .transform((c) => {
    // v0.264 : un poste de la liste impose sa classification HCR (niveau, échelon, statut), quoi qu'envoie le formulaire.
    const p = hcrPosition(c.position);
    return p ? { ...c, level: p.level, step: p.step, category: p.category } : c;
  });
export type ContractInput = z.input<typeof contractSchema>;

export function sealSensitive(kind: "nir" | "iban", raw: string | undefined): string | null | undefined {
  if (raw === undefined) return undefined;
  if (!raw.trim()) return null;
  const v = kind === "nir" ? normalizeNir(raw) : normalizeIban(raw);
  if (!v)
    throw new TeamError(
      kind === "nir" ? "Numéro de sécurité sociale invalide (15 caractères, clé de contrôle)." : "IBAN invalide.",
    );
  if (!encryptionAvailable())
    throw new TeamError(
      "Rien n'a été enregistré : la protection des données sensibles est arrêtée. Prévenez ALTAIR depuis l'aide.",
    );
  return seal(v);
}

async function loadEmployee(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) return null;
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, id), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) return null;
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

/** Liste d'autorisations transmise : elle est enregistrée et les anciens champs (type, n°, fin de validité) en sont déduits. */
function withWorkPermits<T extends { workPermits?: z.output<typeof workPermitsSchema> }>(fields: T) {
  const { workPermits, ...rest } = fields;
  return workPermits === undefined ? rest : { ...rest, workPermits, ...legacyWorkPermitFields(workPermits) };
}

/** La fiche déjà créée porte-t-elle exactement ce qui vient d'être envoyé (fiche, contrat, données chiffrées) ? */
async function memeEmbauche(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  deja: typeof schema.employees.$inferSelect,
  envoi: {
    fields: Omit<Partial<typeof schema.employees.$inferInsert>, "lastName"> & { lastName: string | null };
    contract: z.output<typeof contractSchema> | null;
    socialSecurity: string | undefined;
    iban: string | undefined;
    nextDue: string | null | undefined;
  },
) {
  const sujet = `employees:${deja.organizationId}`;
  const donnees = <T extends object>(o: T) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
  const { team, ...reste } = envoi.fields;
  const fiche = {
    ...donnees(reste),
    lastName: reste.lastName ?? reste.birthName,
    id: deja.id,
    medicalVisitNextDue: envoi.nextDue || null,
    // Avec un contrat, l'équipe est déduite du poste aussitôt la fiche créée : elle ne se compare pas.
    ...(envoi.contract ? {} : { team }),
  };
  if (!(await dejaSaisi(tx, schema.employees, sujet, fiche))) return false;
  const clair = (chiffre: string | null) => (chiffre ? open(chiffre) : null);
  const nir = envoi.socialSecurity?.trim() ? normalizeNir(envoi.socialSecurity) : null;
  const iban = envoi.iban?.trim() ? normalizeIban(envoi.iban) : null;
  if (clair(deja.socialSecurityEnc) !== nir || clair(deja.ibanEnc) !== iban) return false;
  if (!envoi.contract) return true;
  const contrat = { ...donnees(envoi.contract), employeeId: deja.id };
  return !!(await dejaSaisi(tx, schema.employeeContracts, sujet, contrat));
}

export async function createEmployee(
  ctx: AccessContext,
  input: EmployeeInput & { contract?: ContractInput },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const data = employeeSchema.parse(input);
  const contract = input.contract ? contractSchema.parse(input.contract) : null;
  await requireEstablishment(ctx, data.establishmentId, dbx);
  if ((data.socialSecurity || data.iban) && !hasPermission(ctx, "team.sensitive"))
    throw new TeamError("Votre rôle ne permet pas de saisir le NIR ou l'IBAN.");
  if (data.medicalVisitNextDue !== undefined && !hasPermission(ctx, "team.sensitive"))
    throw new TeamError(NEXT_DUE_REFUSED);
  if (
    !hasPermission(ctx, "team.sensitive") &&
    (data.workPermitType ||
      data.workPermitNumber ||
      data.workPermitExpiry ||
      data.medicalVisitDate ||
      data.workPermits?.length)
  )
    throw new TeamError(HR_SENSITIVE_REFUSED);
  const nir = sealSensitive("nir", data.socialSecurity),
    iban = sealSensitive("iban", data.iban);
  const { socialSecurity: _s, iban: _i, medicalVisitNextDue: nextDue, ...rawFields } = data;
  const fields = withWorkPermits(rawFields);
  return dbx
    .transaction(async (tx) => {
      const deja = await dejaSaisi(tx, schema.employees, `employees:${ctx.organizationId}`, {
        organizationId: ctx.organizationId,
        establishmentId: fields.establishmentId,
        firstName: fields.firstName,
        birthName: fields.birthName,
        lastName: fields.lastName ?? fields.birthName,
        birthDate: fields.birthDate,
        email: fields.email,
        phone: fields.phone,
      });
      if (deja) {
        // Renvoyée avec une correction (C12-034) : la dire « créée » perdrait le nouveau taux, l'adresse ou l'IBAN.
        if (!(await memeEmbauche(tx, deja, { fields, contract, socialSecurity: _s, iban: _i, nextDue })))
          throw new TeamError(
            `La fiche de ${deja.firstName} ${deja.lastName} vient d'être créée avec d'autres informations. Ouvrez-la dans Équipe pour la corriger.`,
          );
        return deja;
      }
      const [m] = await tx
        .select({ n: max(schema.employees.registryNumber) })
        .from(schema.employees)
        .where(eq(schema.employees.organizationId, ctx.organizationId));
      const [row] = await tx
        .insert(schema.employees)
        .values({
          ...fields,
          lastName: fields.lastName ?? fields.birthName,
          organizationId: ctx.organizationId,
          registryNumber: (m?.n ?? 0) + 1,
          socialSecurityEnc: nir ?? null,
          ibanEnc: iban ?? null,
          medicalVisitNextDue: nextDue || null,
        })
        .returning();
      if (contract)
        await tx
          .insert(schema.employeeContracts)
          .values({ ...contract, organizationId: ctx.organizationId, employeeId: row!.id, createdBy: ctx.userId });
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "employee.create",
        entityType: "employee",
        entityId: row!.id,
        after: {
          ...row,
          socialSecurityEnc: row!.socialSecurityEnc ? "[chiffré]" : null,
          ibanEnc: row!.ibanEnc ? "[chiffré]" : null,
          contract,
        },
      });
      return row!;
    })
    .then(async (r) => {
      await syncTeamsFromContracts(
        today(),
        { organizationId: ctx.organizationId, employeeId: r.id, userId: ctx.userId },
        dbx,
      );
      return r;
    });
}

/** Ce qui est arrivé à l'IBAN : le formulaire renvoie toujours le numéro, rechiffré à chaque fois. null : rien n'a changé. */
function ibanChange(before: string | null, next: string | null | undefined): "ajouté" | "changé" | "retiré" | null {
  if (next === undefined || (!before && !next)) return null;
  if (!before) return "ajouté";
  if (!next) return "retiré";
  try {
    return open(before) === open(next) ? null : "changé";
  } catch {
    return "changé"; // ancien numéro illisible : prévenir plutôt que se taire
  }
}

/**
 * `etablissementVu` : l'établissement affiché à l'ouverture de la fiche. Transféré depuis par quelqu'un d'autre, le salarié
 * reste où il est si la liste n'a pas été touchée ; une fiche restée ouverte annulait le transfert (C12-069).
 * `inchanges` : cases non touchées ; elles gardent ce que le salarié ou un collègue y a mis entre-temps (C12-077).
 */
export async function updateEmployee(
  ctx: AccessContext,
  id: string,
  input: EmployeeInput,
  dbx: DB = defaultDb,
  etablissementVu?: string | null,
  inchanges: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "team.manage");
  const vu = await loadEmployee(ctx, id, dbx);
  if (!vu) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx) => {
    // Fiche tenue : deux changements d'établissement passent l'un après l'autre, chacun depuis l'établissement réel, et les
    // cases non touchées gardent ce qu'un collègue vient d'enregistrer (C12-100).
    const [before] = await tx.select().from(schema.employees).where(eq(schema.employees.id, id)).for("no key update");
    if (!before) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
    const data = employeeSchema.parse(fusionner(input, before as Partial<EmployeeInput>, inchanges));
    await requireEstablishment(ctx, data.establishmentId, tx as unknown as DB);
    // En assistance, les champs sensibles ne sont ni montrés ni réécrits par le formulaire (valeurs conservées, AA-05).
    const sensitive = seesHrSensitive(ctx);
    if (inAssistance()) {
      data.socialSecurity = undefined;
      data.iban = undefined;
      data.medicalVisitNextDue = undefined;
    }
    if (!sensitive && (data.socialSecurity !== undefined || data.iban !== undefined))
      throw new TeamError("Votre rôle ne permet pas de modifier le NIR ou l'IBAN.");
    if (!sensitive && data.medicalVisitNextDue !== undefined) throw new TeamError(NEXT_DUE_REFUSED);
    const nir = sealSensitive("nir", data.socialSecurity),
      iban = sealSensitive("iban", data.iban);
    const { socialSecurity: _s, iban: _i, medicalVisitNextDue: nextDue, ...all } = data;
    // Sans team.sensitive, titre de séjour et dernière visite ne sont ni lus ni écrits : les valeurs enregistrées sont conservées.
    const fields = sensitive ? withWorkPermits(all) : withoutHrSensitive(all);
    const now = before.establishmentId;
    const seen = etablissementVu || vu.establishmentId;
    const movedSince = seen !== now && data.establishmentId !== now;
    if (movedSince && data.establishmentId !== seen)
      throw new TeamError(
        "Ce salarié vient de changer d'établissement. Rien n'est enregistré : rechargez la page, puis choisissez l'établissement.",
        { code: "conflit" },
      );
    if (movedSince) {
      await requireEstablishment(ctx, now, tx as unknown as DB);
      fields.establishmentId = now;
    }
    // Changer l'établissement ici vaut mutation à la date du jour (C02-033) : sans cela, le registre du personnel oubliait
    // l'ancien établissement et « Mon espace » était refusé au salarié.
    const access =
      fields.establishmentId === now
        ? null
        : await moveEmployee(tx, ctx, before, fields.establishmentId, todayParis(), (m) => new TeamError(m));
    const [row] = await tx
      .update(schema.employees)
      .set({
        ...fields,
        lastName: fields.lastName ?? fields.birthName,
        updatedAt: new Date(),
        ...(nir !== undefined ? { socialSecurityEnc: nir } : {}),
        ...(iban !== undefined ? { ibanEnc: iban } : {}),
        ...(nextDue !== undefined ? { medicalVisitNextDue: nextDue || null } : {}),
      })
      .where(eq(schema.employees.id, id))
      .returning();
    const change = ibanChange(before.ibanEnc, iban);
    if (change) await noticeIbanChange(tx, before, change);
    const redact = (r: typeof before) => ({
      ...r,
      socialSecurityEnc: r.socialSecurityEnc ? "[chiffré]" : null,
      ibanEnc: r.ibanEnc ? "[chiffré]" : null,
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.update",
      entityType: "employee",
      entityId: id,
      before: redact(before),
      after: redact(row!),
    });
    return { ...row!, movedAccess: access, movedSince };
  });
}

/** Effet d'un avenant rétroactif sur la masse salariale déjà écoulée (FIN-013). */
export interface RetroImpact {
  from: string;
  to: string;
  weeks: number;
  grossDelta: string | null;
  loadedDelta: string | null;
}

/** Masse salariale estimée d'un établissement sur une plage (brut, chargé), lue dans la transaction en cours. */
async function payrollTotals(
  ctx: AccessContext,
  establishmentId: string,
  period: { from: string; to: string },
  dbx: DB,
) {
  const pi = await payrollCostInputs(ctx, [establishmentId], period, dbx);
  const e = computePayrollEstimate({
    period,
    establishmentIds: [establishmentId],
    days: pi.days,
    contextDays: pi.contextDays,
    leaveDays: pi.leaveDays,
    siblingDays: pi.siblingDays,
    companyOf: pi.companyOf,
    bonuses: pi.bonuses,
    versions: pi.versions,
    notes: pi.notes,
    payrollCharges: [],
    withDetail: false,
    isDemo: false,
  });
  return { gross: e.grossHt.value, loaded: e.loadedHt.value };
}

/**
 * Ajoute un contrat, ou un avenant si `amendsId` est fourni (l'avenant met fin à la version précédente la veille de son effet).
 * Avenant daté dans le passé (FIN-013) : motif obligatoire, et l'effet sur la masse salariale déjà écoulée est chiffré,
 * journalisé et renvoyé (« recalcule N semaines : +Y € »). Un mois clôturé reste refusé (FIN-004).
 */
export async function addContract(
  ctx: AccessContext,
  employeeId: string,
  input: ContractInput & { amendsId?: string | null; retroReason?: string | null },
  dbx: DB = defaultDb,
): Promise<typeof schema.employeeContracts.$inferSelect & { retroImpact: RetroImpact | null }> {
  assertPermission(ctx, "team.manage");
  const emp = await loadEmployee(ctx, employeeId, dbx);
  if (!emp) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
  // Réembauche (v0.283) : un nouveau contrat (pas un avenant) réintègre un salarié sorti des effectifs.
  if (emp.archivedAt && input.amendsId)
    throw new TeamError("Ce salarié est sorti des effectifs : saisissez un nouveau contrat.");
  const data = contractSchema.parse(input);
  const contracts = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(eq(schema.employeeContracts.employeeId, employeeId));
  let amended: (typeof contracts)[number] | undefined;
  if (input.amendsId) {
    amended = contracts.find((c) => c.id === input.amendsId);
    if (!amended) throw new TeamError("Contrat d'origine introuvable.", { code: "introuvable" });
    if (data.startDate <= amended.startDate)
      throw new TeamError("L'avenant doit prendre effet après le début du contrat qu'il modifie.");
    if (amended.endDate && amended.endDate < data.startDate)
      throw new TeamError("Le contrat d'origine est déjà terminé à cette date.");
  }
  // Pas deux contrats qui se chevauchent (hors version amendée, close la veille).
  const overlap = contracts
    .filter((c) => c.id !== amended?.id)
    .find((c) => c.startDate <= (data.endDate ?? "9999-12-31") && (c.endDate ?? "9999-12-31") >= data.startDate);
  if (overlap)
    throw new TeamError(
      `Un contrat couvre déjà cette période (depuis le ${overlap.startDate.split("-").reverse().join("/")}).`,
    );
  // Mois clos (FIN-004) : un contrat ou un avenant qui prend effet dans un mois clôturé en changerait la masse salariale.
  // La paie suit l'établissement des shifts et pointages : chaque établissement où le salarié a travaillé sur la plage est contrôlé.
  await assertEmployeePeriodOpen(
    dbx,
    ctx.organizationId,
    employeeId,
    { from: data.startDate, to: data.endDate ?? "9999-12-31" },
    [emp.establishmentId],
    (m) => new TeamError(m),
  );
  const now = today();
  const retro =
    amended && data.startDate < now
      ? { from: data.startDate, to: [addDays(now, -1), data.endDate ?? "9999-12-31"].sort()[0]! }
      : null;
  const retroReason = retro ? (input.retroReason ?? "").trim() : null;
  if (retro && (!retroReason || retroReason.length < 5))
    throw new TeamError(
      "Cet avenant prend effet dans le passé : indiquez le motif (5 caractères au moins). Il reste au journal, avec l'effet chiffré sur la masse salariale.",
    );
  if (retroReason && retroReason.length > 500) throw new TeamError("Motif : 500 caractères au plus.");
  return dbx
    .transaction(async (tx) => {
      await unSeulGeste(tx, `contrat:${employeeId}`);
      const [enregistre] = await tx
        .select({ startDate: schema.employeeContracts.startDate })
        .from(schema.employeeContracts)
        .where(
          and(
            eq(schema.employeeContracts.employeeId, employeeId),
            contracts.length
              ? notInArray(
                  schema.employeeContracts.id,
                  contracts.map((c) => c.id),
                )
              : undefined,
          ),
        )
        .limit(1);
      if (enregistre)
        throw new TeamError("Un contrat vient d'être enregistré pour ce salarié : rouvrez sa fiche pour le voir.");
      const [fiche] = await tx
        .select({ archivedAt: schema.employees.archivedAt })
        .from(schema.employees)
        .where(eq(schema.employees.id, employeeId));
      if (!emp.archivedAt && fiche?.archivedAt)
        throw new TeamError(
          "Ce salarié vient d'être sorti des effectifs : rouvrez sa fiche avant d'ajouter un contrat.",
        );
      const before = retro ? await payrollTotals(ctx, emp.establishmentId, retro, tx) : null;
      if (amended) {
        const dayBefore = new Date(Date.parse(`${data.startDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
        await tx
          .update(schema.employeeContracts)
          .set({ endDate: dayBefore, endReason: "avenant", updatedAt: new Date() })
          .where(eq(schema.employeeContracts.id, amended.id));
      }
      const [row] = await tx
        .insert(schema.employeeContracts)
        .values({
          ...data,
          amendsId: amended?.id ?? null,
          organizationId: ctx.organizationId,
          employeeId,
          createdBy: ctx.userId,
        })
        .returning();
      if (emp.archivedAt && (!data.endDate || data.endDate >= now)) {
        await tx
          .update(schema.employees)
          .set({ archivedAt: null, updatedAt: new Date() })
          .where(eq(schema.employees.id, employeeId));
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "employee.rehire",
          entityType: "employee",
          entityId: employeeId,
          establishmentId: emp.establishmentId,
          after: { contractId: row!.id, startDate: data.startDate },
        });
      }
      let retroImpact: RetroImpact | null = null;
      if (retro && before) {
        const after = await payrollTotals(ctx, emp.establishmentId, retro, tx);
        const delta = (a: string | null, b: string | null) =>
          a !== null && b !== null ? new D(b).minus(new D(a)).toFixed(2) : null;
        const days =
          Math.round((Date.parse(`${retro.to}T00:00:00Z`) - Date.parse(`${retro.from}T00:00:00Z`)) / 86_400_000) + 1;
        retroImpact = {
          ...retro,
          weeks: Math.ceil(days / 7),
          grossDelta: delta(before.gross, after.gross),
          loadedDelta: delta(before.loaded, after.loaded),
        };
      }
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: amended ? "contract.amend" : "contract.create",
        entityType: "employee_contract",
        entityId: row!.id,
        establishmentId: emp.establishmentId,
        before: amended ?? null,
        after: retroImpact ? { ...row, reason: retroReason, retroImpact } : row,
      });
      return { ...row!, retroImpact };
    })
    .then(async (r) => {
      await syncTeamsFromContracts(
        today(),
        { organizationId: ctx.organizationId, employeeId, userId: ctx.userId },
        dbx,
      );
      return r;
    });
}

/* ── Corriger ou supprimer un contrat saisi par erreur (v0.289, demande du porteur du 08/12 : « je me suis trompé sur la date […] impossible de changer ? ») ── */

/** Un contrat ou un avenant signé (signature électronique) ne se corrige plus : on le termine ou on fait un avenant. */
async function assertNotSigned(dbx: DB, organizationId: string, contractId: string) {
  const SR = schema.signatureRequests;
  const [signed] = await dbx
    .select({ id: SR.id })
    .from(SR)
    .where(
      and(
        eq(SR.organizationId, organizationId),
        eq(SR.contractId, contractId),
        inArray(SR.kind, ["contrat", "avenant"]),
        eq(SR.status, "signe"),
      ),
    )
    .limit(1);
  if (signed)
    throw new TeamError(
      "Ce contrat a été signé par le salarié : il ne se corrige plus. Terminez-le ou créez un avenant.",
    );
}

/**
 * Annule les demandes de signature encore en attente : le document envoyé ne correspond plus au contrat. Inscrit au journal de
 * preuve de la demande ; renvoie le nombre de demandes annulées, pour dire à la direction qu'il faut renvoyer le document.
 */
export async function cancelPendingSignatures(
  tx: Pick<DB, "update">,
  organizationId: string,
  contractId: string,
): Promise<number> {
  const SR = schema.signatureRequests;
  const event = { at: new Date().toISOString(), event: "annulation", ip: null, ua: null };
  const rows = await tx
    .update(SR)
    .set({ status: "annule", codeHash: null, events: sql`${SR.events} || ${JSON.stringify([event])}::jsonb` })
    .where(and(eq(SR.organizationId, organizationId), eq(SR.contractId, contractId), eq(SR.status, "en_attente")))
    .returning({ id: SR.id });
  return rows.length;
}

const dayBeforeIso = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * Corrige un contrat ou un avenant saisi par erreur (dates comprises), tant qu'il n'est pas signé. La correction remplace
 * la saisie (pas d'avenant) ; l'avant, l'après et le motif sont au journal. Un mois clôturé reste refusé.
 */
export async function correctContract(
  ctx: AccessContext,
  contractId: string,
  input: ContractInput & { reason?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(contractId)) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const C = schema.employeeContracts;
  const [c] = await dbx
    .select()
    .from(C)
    .where(and(eq(C.id, contractId), eq(C.organizationId, ctx.organizationId)));
  const emp = c ? await loadEmployee(ctx, c.employeeId, dbx) : null;
  if (!c || !emp) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const reason = (input.reason ?? "").trim();
  if (reason.length < 3) throw new TeamError("Indiquez le motif de la correction (ex. « mauvaise date de début »).");
  if (reason.length > 500) throw new TeamError("Motif : 500 caractères au plus.");
  const data = contractSchema.parse(input);
  await assertNotSigned(dbx, ctx.organizationId, c.id);
  const contracts = await dbx.select().from(C).where(eq(C.employeeId, c.employeeId));
  const prev = c.amendsId ? contracts.find((x) => x.id === c.amendsId) : undefined;
  const next = contracts.find((x) => x.amendsId === c.id);
  // Une version suivante (avenant) garde sa date : la fin de cette version reste la veille de l'avenant.
  const endDate = next ? c.endDate : data.endDate;
  if (prev && data.startDate <= prev.startDate)
    throw new TeamError(
      `L'avenant doit prendre effet après le ${prev.startDate.split("-").reverse().join("/")} (début de la version précédente).`,
    );
  if (next && data.startDate >= next.startDate)
    throw new TeamError(
      `Le contrat doit commencer avant son avenant du ${next.startDate.split("-").reverse().join("/")}.`,
    );
  if (endDate && endDate < data.startDate) throw new TeamError("La date de fin est avant la date de début.");
  const chainIds = new Set([c.id, prev?.id, next?.id].filter(Boolean) as string[]);
  const overlap = contracts
    .filter((x) => !chainIds.has(x.id))
    .find((x) => x.startDate <= (endDate ?? "9999-12-31") && (x.endDate ?? "9999-12-31") >= data.startDate);
  if (overlap)
    throw new TeamError(
      `Un autre contrat couvre déjà cette période (depuis le ${overlap.startDate.split("-").reverse().join("/")}).`,
    );
  const from = [c.startDate, data.startDate].sort()[0]!;
  const to = [c.endDate ?? "9999-12-31", endDate ?? "9999-12-31"].sort().at(-1)!;
  await assertEmployeePeriodOpen(
    dbx,
    ctx.organizationId,
    emp.id,
    { from, to },
    [emp.establishmentId],
    (m) => new TeamError(m),
  );
  return dbx
    .transaction(async (tx) => {
      // Demandes en attente closes d'abord : une signature donnée au même instant est vue, et le contrat signé reste (C13-132).
      const signaturesCancelled = await cancelPendingSignatures(tx, ctx.organizationId, c.id);
      await assertNotSigned(tx, ctx.organizationId, c.id);
      // Contrat relu et tenu ici : la DPAE a pu être enregistrée depuis l'ouverture (C12-045).
      const [live] = await tx
        .select({ dpaeStatus: C.dpaeStatus, dpaeNote: C.dpaeNote })
        .from(C)
        .where(eq(C.id, c.id))
        .for("no key update");
      if (!live) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
      // DPAE déjà enregistrée pour une autre date d'embauche : la remarque du bloc DPAE le dit, jusqu'à la prochaine saisie (C02-080).
      const frDay = (d: string) => d.split("-").reverse().join("/");
      const dpaeNote =
        live.dpaeStatus === "enregistree" && data.startDate !== c.startDate
          ? `Date d'embauche corrigée après la DPAE (du ${frDay(c.startDate)} au ${frDay(data.startDate)}) : vérifiez la déclaration auprès de l'URSSAF.${live.dpaeNote ? ` ${live.dpaeNote}` : ""}`.slice(
              0,
              300,
            )
          : live.dpaeNote;
      const [row] = await tx
        .update(C)
        .set({
          ...data,
          endDate,
          endReason: next ? c.endReason : endDate ? c.endReason : null,
          dpaeNote,
          updatedAt: new Date(),
        })
        .where(eq(C.id, c.id))
        .returning();
      if (prev && data.startDate !== c.startDate)
        await tx
          .update(C)
          .set({ endDate: dayBeforeIso(data.startDate), updatedAt: new Date() })
          .where(eq(C.id, prev.id));
      // Sorti des effectifs par une fin saisie par erreur : le contrat corrigé court encore, le salarié revient (C02-081). Son
      // accès ALTAIR et son code de pointeuse, retirés à la sortie, se redonnent depuis sa fiche.
      if (emp.archivedAt && (c.endDate ?? "9999-12-31") < today() && (endDate ?? "9999-12-31") >= today()) {
        await tx
          .update(schema.employees)
          .set({ archivedAt: null, updatedAt: new Date() })
          .where(eq(schema.employees.id, emp.id));
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "employee.restore",
          entityType: "employee",
          entityId: emp.id,
          establishmentId: emp.establishmentId,
          after: { contractId: c.id, endDate },
        });
      }
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "contract.correct",
        entityType: "employee_contract",
        entityId: c.id,
        establishmentId: emp.establishmentId,
        before: c,
        after: row,
        reason,
      });
      return { ...row!, signaturesCancelled };
    })
    .then(async (r) => {
      await syncTeamsFromContracts(
        today(),
        { organizationId: ctx.organizationId, employeeId: emp.id, userId: ctx.userId },
        dbx,
      );
      return r;
    });
}

/**
 * Supprime un contrat ou un avenant saisi par erreur : seulement la dernière version, jamais signée, sans DPAE enregistrée.
 * Un avenant supprimé rend à la version précédente sa date de fin d'origine.
 */
export async function deleteContract(ctx: AccessContext, contractId: string, reasonIn: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(contractId)) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const C = schema.employeeContracts;
  const [c] = await dbx
    .select()
    .from(C)
    .where(and(eq(C.id, contractId), eq(C.organizationId, ctx.organizationId)));
  const emp = c ? await loadEmployee(ctx, c.employeeId, dbx) : null;
  if (!c || !emp) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const reason = reasonIn.trim();
  if (reason.length < 3) throw new TeamError("Indiquez pourquoi ce contrat est supprimé (ex. « saisi en double »).");
  await assertNotSigned(dbx, ctx.organizationId, c.id);
  const contracts = await dbx.select().from(C).where(eq(C.employeeId, c.employeeId));
  if (contracts.some((x) => x.amendsId === c.id))
    throw new TeamError("Supprimez d'abord l'avenant qui suit ce contrat.");
  if (!c.amendsId && c.dpaeStatus)
    throw new TeamError(
      "Une DPAE est enregistrée sur ce contrat : effacez-la d'abord (bloc DPAE), puis supprimez le contrat.",
    );
  await assertEmployeePeriodOpen(
    dbx,
    ctx.organizationId,
    emp.id,
    { from: c.startDate, to: c.endDate ?? "9999-12-31" },
    [emp.establishmentId],
    (m) => new TeamError(m),
  );
  const prev = c.amendsId ? contracts.find((x) => x.id === c.amendsId) : undefined;
  await dbx.transaction(async (tx) => {
    // Signé, déclaré ou suivi d'un avenant au même instant (C13-132) : revérifié contrat verrouillé, demandes en attente closes.
    await unSeulGeste(tx, `contrat:${c.employeeId}`);
    await cancelPendingSignatures(tx, ctx.organizationId, c.id);
    await assertNotSigned(tx, ctx.organizationId, c.id);
    const [vu] = await tx.select({ dpae: C.dpaeStatus }).from(C).where(eq(C.id, c.id)).for("update");
    const [suite] = await tx.select({ id: C.id }).from(C).where(eq(C.amendsId, c.id)).limit(1);
    if (!vu || suite || vu.dpae !== c.dpaeStatus)
      throw new TeamError("Ce contrat vient de changer : rien n'est supprimé. Rechargez la page pour le voir.");
    if (prev)
      await tx
        .update(C)
        .set({ endDate: c.endDate, endReason: c.endDate ? c.endReason : null, updatedAt: new Date() })
        .where(eq(C.id, prev.id));
    await tx.delete(C).where(eq(C.id, c.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "contract.delete",
      entityType: "employee_contract",
      entityId: c.id,
      establishmentId: emp.establishmentId,
      before: c,
      reason,
    });
  });
  await syncTeamsFromContracts(
    today(),
    { organizationId: ctx.organizationId, employeeId: emp.id, userId: ctx.userId },
    dbx,
  );
}

/**
 * L'équipe suit le poste du contrat en cours (v0.291, demande du porteur du 08/12 : « premier contrat en Cuisine, nouveau
 * contrat Serveur : ça doit changer automatiquement en Salle »). Postes de la liste HCR seulement (pôle Salle, Bar, Accueil,
 * Cuisine) ; un poste hors liste laisse l'équipe choisie à la main. Appelé à chaque écriture de contrat et chaque jour (contrat
 * ou avenant qui prend effet plus tard).
 */
export async function syncTeamsFromContracts(
  today: string,
  scope: {
    organizationId?: string;
    employeeId?: string;
    userId?: string | null;
    /** Passage quotidien : une équipe hors pôles HCR (Plonge, Direction…) n'est changée que par un contrat qui commence ce jour. */ daily?: boolean;
  } = {},
  dbx: DB = defaultDb,
): Promise<number> {
  const C = schema.employeeContracts,
    E = schema.employees;
  const rows = await dbx
    .select({
      id: E.id,
      organizationId: E.organizationId,
      establishmentId: E.establishmentId,
      team: E.team,
      position: C.position,
      startDate: C.startDate,
    })
    .from(C)
    .innerJoin(E, eq(E.id, C.employeeId))
    .where(
      and(
        lte(C.startDate, today),
        or(isNull(C.endDate), gte(C.endDate, today)),
        inArray(
          C.position,
          HCR_POSITIONS.map((p) => p.label),
        ),
        ...(scope.organizationId ? [eq(E.organizationId, scope.organizationId)] : []),
        ...(scope.employeeId ? [eq(E.id, scope.employeeId)] : []),
      ),
    );
  // Plusieurs contrats actifs le même jour (cas anormal) : le plus récent l'emporte.
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const b = latest.get(r.id);
    if (!b || r.startDate > b.startDate) latest.set(r.id, r);
  }
  const suite = chacun("équipe selon le contrat");
  let changed = 0;
  for (const r of latest.values()) {
    const pole = hcrPosition(r.position)?.pole;
    if (!pole || pole === r.team) continue;
    if (scope.daily && !(HCR_POLES as readonly string[]).includes(r.team) && r.startDate !== today) continue;
    const change = async () => {
      await dbx.transaction(async (tx) => {
        await tx.update(E).set({ team: pole, updatedAt: new Date() }).where(eq(E.id, r.id));
        await writeAudit(tx, {
          organizationId: r.organizationId,
          userId: scope.userId ?? null,
          action: "employee.team_from_contract",
          entityType: "employee",
          entityId: r.id,
          establishmentId: r.establishmentId,
          before: { team: r.team },
          after: { team: pole, position: r.position },
        });
      });
      changed++;
    };
    // Demande d'une personne : son erreur lui est rendue. Passage quotidien : les autres salariés sont traités.
    if (scope.daily) await suite.essayer(`salarié ${r.id}`, change, r.organizationId);
    else await change();
  }
  suite.conclure();
  return changed;
}
export type DpaeInput = {
  status: string | null;
  declaredOn?: string | null;
  reference?: string | null;
  note?: string | null;
  /** Ce que le formulaire affichait (`dpaeVue`). Absent (accusé de l'URSSAF, fichier joint) : pas de contrôle. */
  vue?: string | null;
};

/**
 * DPAE enregistrée dans ALTAIR (ADR-094) : sur le contrat initial seulement. ALTAIR ne déclare rien et n'indique aucun délai :
 * il garde la date et le n° d'accusé saisis par le restaurateur, ou sa déclaration « non concerné » avec un motif.
 * Statut vide : la saisie est effacée (correction tracée au journal d'audit, avant / après).
 */
export async function recordDpae(ctx: AccessContext, contractId: string, input: DpaeInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(contractId)) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const [c] = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(
      and(eq(schema.employeeContracts.id, contractId), eq(schema.employeeContracts.organizationId, ctx.organizationId)),
    );
  const emp = c ? await loadEmployee(ctx, c.employeeId, dbx) : null;
  if (!c || !emp) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  if (c.amendsId) throw new TeamError("La DPAE se rattache au contrat initial, pas à un avenant.");
  const status = input.status?.trim() || null;
  const clean = (v: string | null | undefined, max: number) => (v?.trim() ? v.trim().slice(0, max) : null);
  let values: {
    dpaeStatus: string | null;
    dpaeDeclaredOn: string | null;
    dpaeReference: string | null;
    dpaeNote: string | null;
  };
  if (status === null) values = { dpaeStatus: null, dpaeDeclaredOn: null, dpaeReference: null, dpaeNote: null };
  else if (status === "enregistree") {
    const declaredOn = input.declaredOn?.trim() || "";
    if (!isCalendarDay(declaredOn)) throw new TeamError("Indiquez la date de la DPAE.");
    if (declaredOn > today()) throw new TeamError("La date de la DPAE ne peut pas être dans le futur.");
    values = {
      dpaeStatus: status,
      dpaeDeclaredOn: declaredOn,
      dpaeReference: clean(input.reference, 40),
      dpaeNote: clean(input.note, 300),
    };
  } else if (status === "non_concernee_declaree") {
    const note = clean(input.note, 300);
    if (!note) throw new TeamError("Indiquez le motif : « non concerné » est une déclaration de l'établissement.");
    values = { dpaeStatus: status, dpaeDeclaredOn: null, dpaeReference: null, dpaeNote: note };
  } else throw new TeamError("Statut de DPAE invalide.");
  return dbx.transaction(async (tx) => {
    const [now] = await tx
      .select()
      .from(schema.employeeContracts)
      .where(eq(schema.employeeContracts.id, contractId))
      .for("no key update");
    if (!now) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
    // L'accusé de l'URSSAF arrive tout seul : une page ouverte avant lui l'effaçait en enregistrant ses cases vides (C02-144).
    if (input.vue && input.vue !== dpaeVue(now))
      throw new TeamError(
        "La DPAE de ce contrat a changé depuis l'ouverture de cette page (accusé reçu ou saisie d'un collègue). Rien n'est enregistré : rechargez la page pour la voir.",
      );
    const [row] = await tx
      .update(schema.employeeContracts)
      .set({ ...values, updatedAt: new Date() })
      .where(
        and(
          eq(schema.employeeContracts.id, contractId),
          eq(schema.employeeContracts.organizationId, ctx.organizationId),
        ),
      )
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "contract.dpae",
      entityType: "employee_contract",
      entityId: contractId,
      before: {
        dpaeStatus: now.dpaeStatus,
        dpaeDeclaredOn: now.dpaeDeclaredOn,
        dpaeReference: now.dpaeReference,
        dpaeNote: now.dpaeNote,
      },
      after: values,
    });
    return row!;
  });
}

export const END_REASONS = [
  { code: "fin_cdd", label: "Fin de CDD" },
  { code: "demission", label: "Démission" },
  { code: "rupture_conventionnelle", label: "Rupture conventionnelle" },
  { code: "licenciement", label: "Licenciement" },
  { code: "fin_periode_essai", label: "Rupture de la période d'essai" },
  { code: "retraite", label: "Départ à la retraite" },
  { code: "mutation_groupe", label: "Mutation dans le groupe" },
  { code: "autre", label: "Autre" },
] as const;

/** Fin de contrat : fixe la date de fin et le motif. Le salarié sort des effectifs si plus aucun contrat ne court après cette date. */
export async function endContract(
  ctx: AccessContext,
  contractId: string,
  input: { endDate: string; endReason: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(contractId)) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const [c] = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(
      and(eq(schema.employeeContracts.id, contractId), eq(schema.employeeContracts.organizationId, ctx.organizationId)),
    );
  const emp = c ? await loadEmployee(ctx, c.employeeId, dbx) : null;
  if (!c || !emp) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const endDate = isoDate.parse(input.endDate);
  if (!END_REASONS.some((r) => r.code === input.endReason)) throw new TeamError("Motif de fin obligatoire.");
  if (endDate < c.startDate) throw new TeamError("La fin précède le début du contrat.");
  // Un avenant à venir continuait seul après la fin de son contrat, ou se superposait à lui : salarié jamais sorti des
  // effectifs, ou deux contrats le même jour (C02-037).
  const others = (
    await dbx.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, c.employeeId))
  ).filter((x) => x.id !== c.id);
  const amendment = others.find((x) => x.amendsId === c.id);
  if (amendment)
    throw new TeamError(
      `Un avenant prend effet le ${amendment.startDate.split("-").reverse().join("/")} : si le salarié part avant, supprimez d'abord cet avenant ; sinon, terminez l'avenant.`,
    );
  const clash = others.find((x) => x.startDate > c.startDate && x.startDate <= endDate);
  if (clash)
    throw new TeamError(
      `Un autre contrat commence le ${clash.startDate.split("-").reverse().join("/")} : la fin doit être avant cette date.`,
    );
  // Mois clos : la nouvelle fin ne peut pas retirer ou ajouter des jours payés dans un mois clôturé.
  const [lo, hi] = [endDate, c.endDate ?? "9999-12-31"].sort() as [string, string];
  if (lo !== hi)
    await assertEmployeePeriodOpen(
      dbx,
      ctx.organizationId,
      c.employeeId,
      { from: addDays(lo, 1), to: hi },
      [emp.establishmentId],
      (m) => new TeamError(m),
    );
  return dbx.transaction(
    async (tx): Promise<{ exited: ExitOutcome | null; shiftsLeft: { count: number; first: string } | null }> => {
      // Le salarié d'abord, puis son contrat : même ordre qu'un transfert, sinon les deux gestes se bloquent (C12-074).
      await tx
        .select({ id: schema.employees.id })
        .from(schema.employees)
        .where(eq(schema.employees.id, c.employeeId))
        .for("no key update");
      const [row] = await tx
        .update(schema.employeeContracts)
        .set({ endDate, endReason: input.endReason, updatedAt: new Date() })
        .where(eq(schema.employeeContracts.id, contractId))
        .returning();
      const later = await tx
        .select({ id: schema.employeeContracts.id })
        .from(schema.employeeContracts)
        .where(
          and(
            eq(schema.employeeContracts.employeeId, c.employeeId),
            sql`${schema.employeeContracts.startDate} > ${endDate}`,
          ),
        );
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "contract.end",
        entityType: "employee_contract",
        entityId: contractId,
        before: c,
        after: row,
      });
      // Shifts déjà posés après le dernier jour, sans contrat suivant : ils restent au planning, le responsable est prévenu.
      const [left] = later.length
        ? []
        : await tx
            .select({ count: count(), first: min(schema.shifts.date) })
            .from(schema.shifts)
            .where(
              and(
                eq(schema.shifts.organizationId, ctx.organizationId),
                eq(schema.shifts.employeeId, c.employeeId),
                gt(schema.shifts.date, endDate),
              ),
            );
      const shiftsLeft = left?.count && left.first ? { count: left.count, first: left.first } : null;
      // Fin passée sans contrat suivant : sortie des effectifs, accès ALTAIR et code PIN retirés (une fin à venir est traitée par le planificateur).
      if (later.length || endDate >= today()) return { exited: null, shiftsLeft };
      await tx
        .update(schema.employees)
        .set({ archivedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.employees.id, c.employeeId));
      return { exited: emp.archivedAt ? null : await offboardEmployee(tx, ctx, emp), shiftsLeft };
    },
  );
}

/** Réintègre un salarié sorti (nouveau contrat à venir) ou le sort des effectifs (accès et code PIN retirés, voir employee-exit.ts). */
export async function setEmployeeArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployee(ctx, id, dbx);
  if (!e) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx): Promise<{ exited: ExitOutcome | null }> => {
    // Un contrat ajouté au même instant est vu : personne ne sort des effectifs avec un contrat en cours (C13-130).
    await unSeulGeste(tx, `contrat:${id}`);
    if (archived) {
      const open = await tx
        .select({ id: schema.employeeContracts.id })
        .from(schema.employeeContracts)
        .where(
          and(
            eq(schema.employeeContracts.employeeId, id),
            sql`coalesce(${schema.employeeContracts.endDate}, '9999-12-31') >= ${today()}`,
          ),
        );
      if (open.length) throw new TeamError("Un contrat est encore en cours : saisissez d'abord sa fin.");
    }
    await tx
      .update(schema.employees)
      .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
      .where(eq(schema.employees.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "employee.archive" : "employee.restore",
      entityType: "employee",
      entityId: id,
    });
    // Sortie : accès ALTAIR à cette organisation et code PIN de pointeuse retirés. Une réintégration ne les rend pas d'office.
    return { exited: archived ? await offboardEmployee(tx, ctx, e) : null };
  });
}

/** Masque un salarié du planning (absent longtemps, direction qui n'est pas planifiée…) ou le réaffiche ; il reste dans les effectifs. */
export async function setEmployeePlanningHidden(ctx: AccessContext, id: string, hidden: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployee(ctx, id, dbx);
  if (!e) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.employees)
      .set({ planningHidden: hidden, updatedAt: new Date() })
      .where(eq(schema.employees.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: hidden ? "employee.planning_hide" : "employee.planning_show",
      entityType: "employee",
      entityId: id,
    });
  });
}

/**
 * Ce qui empêche de supprimer une fiche : tout ce que la loi impose de conserver (contrat = ligne du registre du personnel,
 * pointages, documents, signatures, demandes RGPD) ou un compte ALTAIR encore relié. Vide = fiche créée par erreur, supprimable.
 */
export async function employeeDeletionBlockers(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployee(ctx, id, dbx);
  if (!e) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
  const count = async (t: PgTable & { employeeId: PgColumn }, extra?: SQL) =>
    (
      await dbx
        .select({ n: sql<number>`count(*)::int` })
        .from(t)
        .where(and(eq(t.employeeId, id), extra))
    )[0]!.n;
  // ARC-18 (v0.622) : ces lignes partiraient en cascade avec la fiche ; elles comptent pour la paie ou le planning publié.
  const S = schema.shifts;
  const W = schema.planningWeeks;
  const publishedShifts = async () =>
    (
      await dbx
        .select({ n: sql<number>`count(*)::int` })
        .from(S)
        .innerJoin(
          W,
          and(
            eq(W.organizationId, S.organizationId),
            eq(W.establishmentId, S.establishmentId),
            sql`${S.date} >= ${W.weekStart} AND ${S.date} < ${W.weekStart} + 7`,
            isNotNull(W.publishedAt),
          ),
        )
        .where(and(eq(S.organizationId, ctx.organizationId), eq(S.employeeId, id)))
    )[0]!.n;
  const paie = (n: number) => `${pluriel(n, "prime ou retenue", "primes ou retenues")} de paie`;
  const compteurs = (n: number) => `${pluriel(n, "ajustement")} de compteur (congés, heures)`;
  const transport = (n: number) => `${pluriel(n, "justificatif ou forfait", "justificatifs ou forfaits")} de transport`;
  // Chaque table reliée à la fiche est ici, ou dans la liste « part avec la fiche » de suppression-salarie-arc18.test.ts.
  const checks: { count: () => Promise<number>; label: (n: number) => string }[] = [
    { count: () => count(schema.employeeContracts), label: (n) => `${pluriel(n, "contrat")} (registre du personnel)` },
    // Audit RH v0.630 : un shift validé (heures réellement faites) est une donnée de paie : il ne part jamais avec la fiche.
    { count: () => count(S, isNotNull(S.validatedAt)), label: (n) => `${pluriel(n, "shift validé")} (heures faites)` },
    { count: () => count(schema.clockEvents), label: (n) => pluriel(n, "pointage") },
    { count: () => count(schema.employeeFiles), label: (n) => pluriel(n, "document") },
    { count: () => count(schema.signatureRequests), label: (n) => pluriel(n, "signature électronique") },
    { count: () => count(schema.privacyRequests), label: (n) => `${pluriel(n, "demande")} RGPD` },
    { count: publishedShifts, label: (n) => `${pluriel(n, "shift")} d'un planning publié` },
    {
      count: async () => (await count(schema.payrollBonuses)) + (await count(schema.payrollDeductions)),
      label: paie,
    },
    {
      count: async () => (await count(schema.leaveAdjustments)) + (await count(schema.hourBankAdjustments)),
      label: compteurs,
    },
    { count: () => count(schema.planningSignatures), label: (n) => `${pluriel(n, "signature")} de planning` },
    // C12-022 : ces preuves disparaissaient sans un mot avec la fiche (et un repas pris faisait échouer la suppression).
    // C12-037 : sans cela, l'accident restait au registre sans son salarié.
    {
      count: () => count(schema.accidentRecords),
      label: (n) => `${pluriel(n, "accident", "accidents")} du travail au registre`,
    },
    {
      count: () => count(schema.registerEntries),
      label: (n) => `${pluriel(n, "ligne")} au registre (équipement de protection remis)`,
    },
    { count: () => count(schema.staffMeals), label: (n) => `${pluriel(n, "repas", "repas")} du personnel` },
    {
      count: () => count(schema.hygieneRuleSignatures),
      label: (n) => `${pluriel(n, "signature")} des règles d'hygiène`,
    },
    { count: () => count(schema.employeeTrainings), label: (n) => pluriel(n, "formation") },
    { count: () => count(schema.employeeReviews), label: (n) => pluriel(n, "entretien") },
    { count: () => count(schema.absenceRequests), label: (n) => `${pluriel(n, "demande")} d'absence` },
    {
      count: () => count(schema.employeeHealthCoverages),
      label: (n) => `${pluriel(n, "choix", "choix")} de mutuelle`,
    },
    {
      count: async () =>
        (await count(schema.employeeTransportPasses)) + (await count(schema.employeeTransportAllowances)),
      label: transport,
    },
  ];
  const found = await mapLimit(dbx, checks, 6, (c) => c.count());
  const out = checks.flatMap((c, i) => (found[i] ? [c.label(found[i])] : []));
  if (e.userId) out.push("un accès ALTAIR relié (retirez-le d'abord)");
  return out;
}

/** Supprime définitivement une fiche créée par erreur (shifts de brouillon et absences planifiés partent avec elle). Sinon : sortie des effectifs. */
export async function deleteEmployee(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await dbx.transaction(async (tx) => {
    // Fiche tenue avant de compter (C12-022) : un pointage ou un contrat ajouté au même instant attend, au lieu de partir avec elle.
    const E = schema.employees;
    const mine = and(eq(E.id, id), eq(E.organizationId, ctx.organizationId));
    if (isUuid(id)) await tx.select({ id: E.id }).from(E).where(mine).for("update");
    const blockers = await employeeDeletionBlockers(ctx, id, tx);
    if (blockers.length)
      throw new TeamError(
        `Suppression impossible : ${blockers.join(", ")}. Sortez plutôt le salarié des effectifs : sa fiche est conservée comme la loi l'exige.`,
      );
    const e = (await loadEmployee(ctx, id, tx))!;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.delete",
      entityType: "employee",
      entityId: id,
      before: { registryNumber: e.registryNumber, team: e.team, establishmentId: e.establishmentId },
    });
    await tx.delete(E).where(mine);
  });
}

export type EmployeeListFilter = { status?: "actifs" | "sortis" | "tous"; team?: string; kind?: string; q?: string };

/** Liste des salariés des établissements donnés, avec leur contrat en cours (ou le dernier). */
export async function listEmployees(
  ctx: AccessContext,
  establishmentIds: string[],
  f: EmployeeListFilter = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  if (!establishmentIds.length) return [];
  const status = f.status ?? "actifs";
  const rows = await dbx
    .select({ e: schema.employees, establishmentName: schema.establishments.name })
    .from(schema.employees)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.employees.establishmentId))
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        inArray(schema.employees.establishmentId, establishmentIds),
        status === "actifs"
          ? isNull(schema.employees.archivedAt)
          : status === "sortis"
            ? isNotNull(schema.employees.archivedAt)
            : undefined,
        f.team ? eq(schema.employees.team, f.team) : undefined,
      ),
    )
    .orderBy(asc(sql`lower(${schema.employees.lastName})`), asc(sql`lower(${schema.employees.firstName})`));
  if (!rows.length) return [];
  const contracts = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(
      inArray(
        schema.employeeContracts.employeeId,
        rows.map((r) => r.e.id),
      ),
    )
    .orderBy(desc(schema.employeeContracts.startDate));
  const t = today();
  const q = f.q?.trim().toLowerCase();
  // « 06 12 34 56 78 » retrouve le salarié qui appelle ; quatre chiffres au moins, comme pour les clients.
  const phone = chiffresTelephone(q ?? "");
  // Mêmes masques que la fiche (getEmployee) : la liste ne transporte jamais ce que la personne ne peut pas ouvrir.
  const civil = seesCivilStatus(ctx),
    hr = seesHrSensitive(ctx);
  return rows
    .map((r) => {
      const own = contracts.filter((c) => c.employeeId === r.e.id);
      const current = own.find((c) => isActiveOn(c, t)) ?? own.find((c) => c.startDate > t) ?? own[0] ?? null;
      // Date d'embauche : début du contrat initial dont la version affichée est un avenant.
      const hiredOn = current
        ? (contractChains(own).find((ch) => ch.versions.some((v) => v.id === current.id))?.root.startDate ??
          current.startDate)
        : null;
      return {
        employee: {
          ...hideCivilStatus(civil, hideHrSensitive(hr, r.e)),
          // Valeurs chiffrées : jamais utiles à une liste.
          socialSecurityEnc: null,
          ibanEnc: null,
        },
        establishmentName: r.establishmentName,
        contract: contractForOthers(ctx, current),
        hiredOn,
        contractCount: own.length,
      };
    })
    .filter(
      (r) =>
        (!f.kind || r.contract?.kind === f.kind) &&
        (!q ||
          trouveMots(
            `${r.employee.firstName} ${r.employee.lastName} ${r.employee.birthName} ${r.employee.registryNumber} ${r.employee.email ?? ""}`,
            q,
          ) ||
          (phone.length >= 4 && (r.employee.phone ?? "").replace(/\D/g, "").includes(phone))),
    );
}

/** Fiche complète. NIR et IBAN : en clair avec team.sensitive (et audit de la consultation), sinon masqués. */
export async function getEmployee(
  ctx: AccessContext,
  id: string,
  opts: { reveal?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployee(ctx, id, dbx);
  if (!e) return null;
  const rawContracts = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(eq(schema.employeeContracts.employeeId, id))
    .orderBy(desc(schema.employeeContracts.startDate));
  // Audit cyber v0.610 (CY-02) : la rémunération des contrats ne sort que pour ceux qui lisent la paie (direction, RH,
  // responsable qui gère la pointeuse, comptable). Chef de cuisine et contrôleur de gestion voient la fiche sans les montants.
  const canSeePay = canReadPayroll(ctx);
  const contracts = rawContracts.map((c) => contractForOthers(ctx, c));
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, e.establishmentId));
  const assisted = inAssistance();
  const canSee = seesHrSensitive(ctx, opts.reveal);
  const read = (v: string | null) => {
    if (!v) return null;
    try {
      const plain = open(v);
      return opts.reveal && canSee ? plain : mask(plain);
    } catch {
      return "Illisible (clé de chiffrement)";
    }
  };
  if (opts.reveal && canSee && (e.socialSecurityEnc || e.ibanEnc || assisted))
    await writeAudit(dbx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.reveal_sensitive",
      entityType: "employee",
      entityId: id,
      establishmentId: e.establishmentId,
    });
  const t = today();
  const { socialSecurityEnc: _n, ibanEnc: _i, ...rest } = e;
  return {
    employee: hideCivilStatus(seesCivilStatus(ctx), hideHrSensitive(canSee, rest)),
    establishmentName: est?.name ?? "",
    contracts,
    current: contracts.find((c) => isActiveOn(c, t)) ?? null,
    socialSecurity: read(e.socialSecurityEnc),
    iban: read(e.ibanEnc),
    canSeeSensitive: canSee,
    /** État civil, domicile et banque fournis (sinon null, à afficher « Réservé aux gestionnaires de l'équipe »). */
    canSeeCivil: seesCivilStatus(ctx),
    /** Montants des contrats fournis (sinon remplacés par null, à afficher « Réservé à la paie »). */
    canSeePay,
    /** Assistance ALTAIR : données sensibles masquées, « Afficher » possible (inscrit au journal). */
    assistanceMasked: assisted && !opts.reveal && hasPermission(ctx, "team.sensitive"),
  };
}

/** Équipes proposées : celles des établissements accessibles seulement (audit multi-établissements du 23/12/2026). */
export async function teamNames(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const rows = await dbx
    .selectDistinct({ team: schema.employees.team })
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        inArray(schema.employees.establishmentId, await resolveEstablishmentScope(ctx, "all", dbx)),
      ),
    );
  return rows.map((r) => r.team).sort((a, b) => a.localeCompare(b, "fr"));
}

/**
 * Registre unique du personnel (C. trav. L1221-13, D1221-23) : une ligne par contrat, dans l'ordre des embauches,
 * salariés sortis compris. Conservation 5 ans après le départ.
 */
export async function personnelRegister(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  if (!establishmentIds.length) return [];
  // Audit RH v0.631 (P1-4) : le registre est tenu par établissement (L1221-13). Un salarié muté dans le même compte reste
  // au registre de l'établissement quitté, sorti la veille de sa mutation, et entre au registre du nouveau à sa date.
  // Les mutations sont relues dans le journal (`employee.transfer` : établissement avant, après, date).
  const moves = await employeeTransfers(ctx.organizationId, dbx);
  const touched = [...new Set(moves.filter((m) => establishmentIds.includes(m.from)).map((m) => m.employeeId))];
  const rows = await dbx
    .select({ e: schema.employees, c: schema.employeeContracts })
    .from(schema.employeeContracts)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.employeeContracts.employeeId))
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        touched.length
          ? or(inArray(schema.employees.establishmentId, establishmentIds), inArray(schema.employees.id, touched))
          : inArray(schema.employees.establishmentId, establishmentIds),
      ),
    );
  const names = new Map(
    (
      await dbx
        .select({ id: schema.establishments.id, name: schema.establishments.name })
        .from(schema.establishments)
        .where(eq(schema.establishments.organizationId, ctx.organizationId))
    ).map((x) => [x.id, x.name]),
  );
  /** Périodes d'un salarié par établissement : [début, fin] (fin incluse, null = en cours). */
  const segmentsOf = (employeeId: string, current: string) => {
    const own = moves.filter((m) => m.employeeId === employeeId).sort((a, b) => a.date.localeCompare(b.date));
    if (!own.length) return [{ est: current, from: "0000-01-01", to: null as string | null }];
    const out: { est: string; from: string; to: string | null }[] = [];
    let est = own[0]!.from,
      from = "0000-01-01";
    for (const m of own) {
      out.push({ est, from, to: addDaysIso(m.date, -1) });
      est = m.to;
      from = m.date;
    }
    out.push({ est, from, to: null });
    // Changement annulé le jour même : la période vide disparaît et l'établissement d'origine n'a qu'une seule ligne.
    const merged: typeof out = [];
    for (const g of out.filter((g) => g.to === null || g.to >= g.from)) {
      const prev = merged.at(-1);
      if (prev?.est === g.est) prev.to = g.to;
      else merged.push(g);
    }
    return merged;
  };
  const t = today();
  // Une ligne par embauche (contrat initial) et par établissement où elle s'est déroulée ; sortie = fin de la dernière
  // version (avenants compris) ou veille de la mutation.
  return contractChains(rows.map((r) => ({ ...r, id: r.c.id, amendsId: r.c.amendsId, startDate: r.c.startDate })))
    .flatMap(({ root, versions }) => {
      const last = versions[versions.length - 1]!;
      const chainEnd = last.c.endDate;
      return segmentsOf(root.e.id, root.e.establishmentId).flatMap((seg) => {
        if (!establishmentIds.includes(seg.est)) return [];
        const entry = seg.from > root.c.startDate ? seg.from : root.c.startDate;
        const exit = seg.to === null ? chainEnd : chainEnd === null || seg.to < chainEnd ? seg.to : chainEnd;
        if (exit !== null && exit < entry) return [];
        return [
          {
            e: employeeForOthers(ctx, root.e),
            c: contractForOthers(ctx, root.c),
            establishmentId: seg.est,
            establishmentName: names.get(seg.est) ?? "",
            /** Entrée dans CET établissement (embauche, ou date de mutation). */
            entryDate: entry,
            /** Sortie de CET établissement (fin de contrat, ou veille de mutation) ; null = présent. */
            lastEndDate: exit,
            /** Arrivé ou parti par mutation (mention au registre). */
            transfer:
              entry !== root.c.startDate ? ("arrivee" as const) : exit !== chainEnd ? ("depart" as const) : null,
            /** Emploi, qualification et durée du travail à l'entrée, puis à chaque avenant déjà en vigueur ici (C02-134). */
            steps: jobSteps(
              versions.map((v) => v.c),
              entry,
              exit !== null && exit < t ? exit : t,
            ),
          },
        ];
      });
    })
    .sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.e.registryNumber - b.e.registryNumber);
}

/** Versions d'un contrat en vigueur entre l'entrée et `until` (la première est celle du jour d'entrée). */
function jobSteps(versions: (typeof schema.employeeContracts.$inferSelect)[], entry: string, until: string) {
  const sorted = [...versions].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const first = sorted.filter((v) => v.startDate <= entry).at(-1) ?? sorted[0]!;
  return [first, ...sorted.filter((v) => v.startDate > entry && v.startDate <= until)].map((v, i) => ({
    from: i ? v.startDate : entry,
    kind: v.kind,
    position: v.position,
    level: v.level,
    step: v.step,
    category: v.category,
    weeklyHours: v.weeklyHours,
  }));
}

const addDaysIso = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Salariés actifs dont le contrat en cours est payé sous le SMIC ou sous le minimum HCR de leur niveau (aide, voir
 * src/lib/team/minimum-wage.ts).
 * Pour le centre d'alertes : nom, taux constaté et lien vers la fiche.
 */
export async function belowMinimumEmployees(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  // Le message écrit le taux horaire : seulement pour qui lit la paie sur la fiche (droits réglés personne par personne).
  if (!establishmentIds.length || !canReadPayroll(ctx)) return [];
  const e = schema.employees,
    c = schema.employeeContracts;
  const rows = await dbx
    .select({
      id: e.id,
      firstName: e.firstName,
      lastName: e.lastName,
      birthName: e.birthName,
      birthDate: e.birthDate,
      c,
    })
    .from(c)
    .innerJoin(e, eq(e.id, c.employeeId))
    .where(
      and(
        eq(c.organizationId, ctx.organizationId),
        inArray(e.establishmentId, establishmentIds),
        isNull(e.archivedAt),
        lte(c.startDate, today),
        or(isNull(c.endDate), gte(c.endDate, today)),
      ),
    )
    .orderBy(asc(c.startDate));
  const current = new Map<string, (typeof rows)[number]>();
  for (const r of rows) current.set(r.id, r); // le dernier commencé l'emporte
  return [...current.values()].flatMap((r) => {
    const below = belowMinimum(r.c, r.birthDate, today);
    return below ? [{ id: r.id, name: `${r.firstName} ${r.lastName || r.birthName}`.trim(), ...below }] : [];
  });
}

/**
 * Comptes liés aux fiches de la liste Équipe (05/12/2026) : rôle dans l'organisation et invitation acceptée
 * (la personne s'est déjà connectée) ou seulement envoyée. Lecture seule, filtrée sur l'organisation.
 */
export async function teamAccounts(ctx: AccessContext, userIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const out = new Map<string, { role: (typeof schema.memberships.$inferSelect)["role"]; accepted: boolean }>();
  if (!userIds.length) return out;
  const rows = await dbx
    .select({ userId: schema.memberships.userId, role: schema.memberships.role, lastLoginAt: schema.users.lastLoginAt })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.memberships.organizationId, ctx.organizationId), inArray(schema.memberships.userId, userIds)));
  for (const r of rows) out.set(r.userId, { role: r.role, accepted: !!r.lastLoginAt });
  return out;
}

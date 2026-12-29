import { anneeInvraisemblable } from "@/lib/team/date-plausible";
import { type TypedUnits, typedNumber } from "@/lib/format/nombre-saisi";
import { heuresSaisies } from "@/lib/format/heures-saisies";
import { canonicalNationality } from "@/lib/team/nationalities";
import { legacyWorkPermitFields } from "@/lib/team/work-permits";
import { workPermitsSchema } from "@/lib/team/work-permits-schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext, hasPermission, canReadPayroll } from "@/lib/auth/permissions";
import { encryptionAvailable, seal } from "@/lib/auth/secret-box";
import {
  CONTRACT_KINDS,
  type ContractKind,
  HCR_LEVELS,
  HCR_STEPS,
  CDD_REASONS,
  FIXED_TERM,
  hcrPosition,
  normalizeNir,
  normalizeIban,
} from "@/lib/team/hr";
import { inAssistance } from "@/lib/services/core/assistance-guard";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { codePostalSerre, contractYearErrors, ficheContactErrors } from "@/lib/contact";
import { isCalendarDay } from "@/lib/format/date-heure";

export class TeamError extends DomainError {}
export const NEXT_DUE_REFUSED = "Votre rôle ne permet pas de saisir la date de prochaine visite médicale.";
export const HR_SENSITIVE_REFUSED = "Votre rôle ne permet pas de saisir le titre de séjour ou la visite médicale.";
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
export const seesHrSensitive = (ctx: AccessContext, reveal = false) =>
  hasPermission(ctx, "team.sensitive") && (reveal || !inAssistance());
export const hideHrSensitive = <T extends HrSensitive>(canSee: boolean, e: T): T =>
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
export const hideCivilStatus = <T extends Record<(typeof CIVIL_FIELDS)[number], string | null>>(
  canSee: boolean,
  e: T,
): T => (canSee ? e : { ...e, ...Object.fromEntries(CIVIL_FIELDS.map((k) => [k, null])) });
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
export const withoutHrSensitive = <T extends Record<string, unknown>>(fields: T) =>
  Object.fromEntries(
    Object.entries(fields).filter(
      ([k]) =>
        k !== "workPermits" &&
        k !== "disability" &&
        k !== "reinforcedMedical" &&
        !(HR_SENSITIVE_FIELDS as readonly string[]).includes(k),
    ),
  ) as Omit<T, (typeof HR_SENSITIVE_FIELDS)[number]>;

export const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
export const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
export const isoDate = z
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
  postalCode: optText(10).transform(codePostalSerre),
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
const refuse = (wrong: { field: string; message: string }[]) => {
  if (wrong.length)
    throw new z.ZodError(wrong.map((w) => ({ code: "custom", path: [w.field], message: w.message, input: undefined })));
};
/** Refuse une date de naissance, un téléphone ou un code postal mal tapé, case par case (C02-302). `before` : la fiche enregistrée. */
export const checkFicheContact = (...args: Parameters<typeof ficheContactErrors>) =>
  refuse(ficheContactErrors(...args));
/** Refuse une année impossible tapée dans un contrat ou une fin de contrat (C02-304). */
export const checkContractYear = (v: Parameters<typeof contractYearErrors>[0]) =>
  refuse(contractYearErrors(v, today()));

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
    // Aucun essai ne dépasse huit mois, renouvellement compris (L1221-21) ; deux ans laissent la place aux absences (C02-310).
    else if (c.trialEndDate && anneeInvraisemblable(c.trialEndDate, { apres: 2 }, c.startDate))
      ctx.addIssue({
        code: "custom",
        path: ["trialEndDate"],
        message: "La période d'essai finit plus de deux ans après le début : vérifiez l'année",
      });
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

export async function loadEmployee(ctx: AccessContext, id: string, dbx: DB) {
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
export function withWorkPermits<T extends { workPermits?: z.output<typeof workPermitsSchema> }>(fields: T) {
  const { workPermits, ...rest } = fields;
  return workPermits === undefined ? rest : { ...rest, workPermits, ...legacyWorkPermitFields(workPermits) };
}

/** Effet d'un avenant rétroactif sur la masse salariale déjà écoulée (FIN-013). */
export interface RetroImpact {
  from: string;
  to: string;
  weeks: number;
  grossDelta: string | null;
  loadedDelta: string | null;
}

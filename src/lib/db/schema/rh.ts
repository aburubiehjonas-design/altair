/**
 * Schéma de la base, rh : RH et planning : salariés, contrats, planning, pointage, paie (export).
 * Montants : NUMERIC(19,4), jamais de flottants. Toute table métier porte `organization_id` (isolation RLS).
 */
import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  integer,
  smallint,
  numeric,
  date,
  jsonb,
  uniqueIndex,
  index,
  primaryKey,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { WorkPermit } from "../../team/work-permits";
import {
  ABSENCE_KIND_CODES,
  CANDIDATE_SOURCE_CODES,
  CLOCK_PHOTO_MODE_CODES,
  CONTRACT_KIND_CODES,
  sqlInList,
} from "../value-lists";
import { bytea, createdAt, money } from "./colonnes";
import { companies, establishments, organizations, users } from "./socle";
import { recipes } from "./achats";

/** Salarié (ou dirigeant) d'un établissement. Données sensibles (NIR, IBAN) chiffrées au repos. */
export const employees = pgTable(
  "employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    /** Équipe de planning (ex. Cuisine, Salle). */
    team: text("team").notNull(),
    /** Matricule interne, attribué automatiquement (1, 2, 3…) par organisation. */
    registryNumber: integer("registry_number").notNull(),
    gender: text("gender"),
    firstName: text("first_name").notNull(),
    birthName: text("birth_name").notNull(),
    lastName: text("last_name").notNull(),
    birthDate: date("birth_date"),
    birthPlace: text("birth_place"),
    nationality: text("nationality"),
    birthCountry: text("birth_country"),
    /** Département de naissance pour la DPAE (v0.137) : 2 chiffres, 2A/2B, 3 chiffres outre-mer, 99 = étranger. */
    birthDepartment: text("birth_department"),
    /** Célibataire, marié(e), pacsé(e)… (texte libre court). */
    familySituation: text("family_situation"),
    /** Titre de séjour / autorisation de travail (salariés étrangers hors UE) : type, numéro, échéance. */
    workPermitType: text("work_permit_type"),
    workPermitNumber: text("work_permit_number"),
    workPermitExpiry: date("work_permit_expiry"),
    /**
     * v0.326 : autorisations de travail (plusieurs par salarié : type officiel, numéro, début, expiration, date d'autorisation,
     * « pas encore reçue »). Les trois colonnes ci-dessus reprennent l'autorisation en cours (`legacyWorkPermitFields`). Réservé à team.sensitive.
     */
    workPermits: jsonb("work_permits")
      .$type<WorkPermit[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    socialSecurityEnc: text("social_security_enc"),
    ibanEnc: text("iban_enc"),
    bic: text("bic"),
    accountHolder: text("account_holder"),
    email: text("email"),
    phone: text("phone"),
    addressLine: text("address_line"),
    postalCode: text("postal_code"),
    city: text("city"),
    emergencyContact: text("emergency_contact"),
    emergencyPhone: text("emergency_phone"),
    /** Santé : reconnaissance de handicap (RQTH), visite d'information et de prévention, suivi renforcé. */
    disability: boolean("disability").notNull().default(false),
    medicalVisitDate: date("medical_visit_date"),
    /** Prochaine visite (date saisie par le restaurateur, jamais calculée par ALTAIR). Réservée à team.sensitive (ADR-095). */
    medicalVisitNextDue: date("medical_visit_next_due"),
    reinforcedMedical: boolean("reinforced_medical").notNull().default(false),
    /** Compte ALTAIR du salarié (espace salarié, étape 5). */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    notes: text("notes"),
    /** Masqué du planning (toujours dans les effectifs) : n'y apparaît plus sauf s'il a un shift ou une absence la semaine affichée. */
    planningHidden: boolean("planning_hidden").notNull().default(false),
    /** Responsable hiérarchique (v0.211, fiche salarié) : un autre salarié de l'organisation ; « Supervise N personnes » en découle. */
    managerId: uuid("manager_id").references((): AnyPgColumn => employees.id, { onDelete: "set null" }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /** Durées de conservation (lot 3 Base de données) : identité retirée 5 ans après le départ ; matricule, poste et heures restent. */
    anonymizedAt: timestamp("anonymized_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("employees_org_idx").on(t.organizationId, t.establishmentId),
    index("employees_manager_idx").on(t.managerId),
    uniqueIndex("employees_registry_uq").on(t.organizationId, t.registryNumber),
    check("employees_gender_ck", sql`${t.gender} IS NULL OR ${t.gender} IN ('F', 'M', 'X')`),
    check(
      "employees_birth_department_ck",
      sql`${t.birthDepartment} IS NULL OR ${t.birthDepartment} ~ '^([0-9]{2}|2[AB]|9[78][0-9])$'`,
    ),
    check("employees_manager_ck", sql`${t.managerId} IS NULL OR ${t.managerId} <> ${t.id}`),
  ],
);

/** Contrat de travail (et ses avenants : un avenant crée une nouvelle ligne liée au contrat d'origine). */
export const employeeContracts = pgTable(
  "employee_contracts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** Avenant : contrat modifié. Null pour un contrat initial. */
    amendsId: uuid("amends_id").references((): AnyPgColumn => employeeContracts.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    trialEndDate: date("trial_end_date"),
    position: text("position").notNull(),
    /** Classification convention HCR (IDCC 1979) : niveau I à V, échelon 1 à 3. */
    level: text("level"),
    step: text("step"),
    /** Statut : employé, agent de maîtrise ou cadre. */
    category: text("category").notNull().default("employe"),
    /** Durée hebdomadaire contractuelle (heures, ex. 35, 39, 42). Null pour un extra. */
    weeklyHours: numeric("weekly_hours", { precision: 6, scale: 2 }),
    hourlyRateGross: numeric("hourly_rate_gross", { precision: 12, scale: 4 }),
    monthlyGross: money("monthly_gross"),
    cddReason: text("cdd_reason"),
    replacedPerson: text("replaced_person"),
    /** Temps partiel (L3123-6, RH-003 v0.411) : répartition de la durée entre les jours, écrite dans le contrat. */
    partTimeSchedule: text("part_time_schedule"),
    /** Stage (registre unique, partie stagiaires, RH-004 v0.411) : tuteur et lieu de présence (vide = l'établissement). */
    internTutor: text("intern_tutor"),
    internPlace: text("intern_place"),
    mealBenefit: text("meal_benefit"),
    endReason: text("end_reason"),
    /** Heure d'embauche (HH:MM) demandée par la DPAE (v0.137), sur le contrat initial. */
    hireTime: text("hire_time"),
    /**
     * DPAE enregistrée par le restaurateur (ADR-094), sur le contrat initial seulement : null = non renseignée,
     * « enregistree » (date + n° d'accusé facultatif) ou « non_concernee_declaree » (motif obligatoire, déclaration du restaurateur).
     */
    dpaeStatus: text("dpae_status"),
    dpaeDeclaredOn: date("dpae_declared_on"),
    dpaeReference: text("dpae_reference"),
    dpaeNote: text("dpae_note"),
    /** Mesure du temps de travail (v0.211) : en heures (cas général) ou en jours (forfait jours d'un cadre autonome). */
    timeMeasure: text("time_measure").notNull().default("heures"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "employee_contracts_dpae_ck",
      sql`(${t.dpaeStatus} IS NULL OR ${t.dpaeStatus} IN ('enregistree', 'non_concernee_declaree')) AND (${t.dpaeStatus} IS DISTINCT FROM 'enregistree' OR ${t.dpaeDeclaredOn} IS NOT NULL) AND (${t.dpaeStatus} IS DISTINCT FROM 'non_concernee_declaree' OR ${t.dpaeNote} IS NOT NULL)`,
    ),
    index("employee_contracts_emp_idx").on(t.employeeId, t.startDate),
    check("employee_contracts_kind_ck", sql`${t.kind} IN (${sql.raw(sqlInList(CONTRACT_KIND_CODES))})`),
    check("employee_contracts_dates_ck", sql`${t.endDate} IS NULL OR ${t.endDate} >= ${t.startDate}`),
    check("employee_contracts_category_ck", sql`${t.category} IN ('employe', 'agent_maitrise', 'cadre')`),
    check(
      "employee_contracts_hours_ck",
      sql`${t.weeklyHours} IS NULL OR (${t.weeklyHours} > 0 AND ${t.weeklyHours} <= 48)`,
    ),
    check(
      "employee_contracts_rate_ck",
      sql`(${t.hourlyRateGross} IS NULL OR ${t.hourlyRateGross} >= 0) AND (${t.monthlyGross} IS NULL OR ${t.monthlyGross} >= 0)`,
    ),
    check(
      "employee_contracts_hire_time_ck",
      sql`${t.hireTime} IS NULL OR ${t.hireTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
    check(
      "employee_contracts_meal_ck",
      sql`${t.mealBenefit} IS NULL OR ${t.mealBenefit} IN ('nature', 'indemnite', 'aucun')`,
    ),
    check("employee_contracts_time_measure_ck", sql`${t.timeMeasure} IN ('heures', 'jours')`),
  ],
);

/** Disponibilités habituelles d'un salarié (v0.211), une ligne par jour de la semaine (1 = lundi … 7 = dimanche). Sans ligne : disponible. */
export const employeeAvailabilities = pgTable(
  "employee_availabilities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    weekday: integer("weekday").notNull(),
    /** disponible, partiel (créneau from–to), indisponible */
    status: text("status").notNull(),
    fromTime: text("from_time"),
    toTime: text("to_time"),
    note: text("note"),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("employee_availabilities_uq").on(t.employeeId, t.weekday),
    index("employee_availabilities_org_idx").on(t.organizationId, t.employeeId),
    check("employee_availabilities_weekday_ck", sql`${t.weekday} BETWEEN 1 AND 7`),
    check("employee_availabilities_status_ck", sql`${t.status} IN ('disponible', 'partiel', 'indisponible')`),
    check(
      "employee_availabilities_time_ck",
      sql`(${t.status} <> 'partiel') OR (${t.fromTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.toTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.fromTime} <> ${t.toTime})`,
    ),
  ],
);

/** Mutuelle d'entreprise (v0.211) : adhésion ou dispense d'un salarié, rattachée à un contrat, avec sa période de couverture. */
export const employeeHealthCoverages = pgTable(
  "employee_health_coverages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    contractId: uuid("contract_id").references(() => employeeContracts.id, { onDelete: "set null" }),
    /** adhesion ou dispense */
    kind: text("kind").notNull(),
    insurer: text("insurer"),
    /** Cotisations mensuelles (part employeur, part salarié), en euros ; vides = non renseignées. */
    employerShare: money("employer_share"),
    employeeShare: money("employee_share"),
    dispenseReason: text("dispense_reason"),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }),
    note: text("note"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("employee_health_coverages_emp_idx").on(t.employeeId, t.startDate),
    index("employee_health_coverages_org_idx").on(t.organizationId, t.employeeId),
    index("employee_health_coverages_contract_idx").on(t.contractId),
    check("employee_health_coverages_kind_ck", sql`${t.kind} IN ('adhesion', 'dispense')`),
    check("employee_health_coverages_dates_ck", sql`${t.endDate} IS NULL OR ${t.endDate} >= ${t.startDate}`),
    check(
      "employee_health_coverages_amounts_ck",
      sql`(${t.employerShare} IS NULL OR ${t.employerShare} >= 0) AND (${t.employeeShare} IS NULL OR ${t.employeeShare} >= 0)`,
    ),
    check("employee_health_coverages_dispense_ck", sql`${t.kind} <> 'dispense' OR ${t.dispenseReason} IS NOT NULL`),
  ],
);

/** Indemnités de transport mensuelles (v0.211) : abonnement transports publics, forfait mobilités durables, prime de transport… */
export const employeeTransportAllowances = pgTable(
  "employee_transport_allowances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    label: text("label"),
    /** Montant mensuel pris en charge par l'employeur, en euros. */
    monthlyAmount: money("monthly_amount").notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("employee_transport_allowances_emp_idx").on(t.employeeId, t.startDate),
    index("employee_transport_allowances_org_idx").on(t.organizationId, t.employeeId),
    check(
      "employee_transport_allowances_kind_ck",
      sql`${t.kind} IN ('transports_publics', 'mobilites_durables', 'prime_transport', 'carburant', 'autre')`,
    ),
    check("employee_transport_allowances_amount_ck", sql`${t.monthlyAmount} >= 0`),
    check("employee_transport_allowances_dates_ck", sql`${t.endDate} IS NULL OR ${t.endDate} >= ${t.startDate}`),
  ],
);

/**
 * Titres de transport public (audit RH du 20/12, Navigo et transports) : un abonnement avec son prix, sa période couverte,
 * son justificatif et sa vérification. Le montant à mettre sur la paie est calculé (src/lib/team/transport.ts), jamais saisi.
 * Un titre « a_verifier » ne compte pas ; seul un titre vérifié par une personne habilitée entre dans la paie.
 */
export const employeeTransportPasses = pgTable(
  "employee_transport_passes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    operator: text("operator"),
    /** Prix payé pour la période couverte (mois, semaine ou année), en euros. */
    amount: money("amount").notNull(),
    coverStart: date("cover_start", { mode: "string" }).notNull(),
    coverEnd: date("cover_end", { mode: "string" }).notNull(),
    /** Taux pris en charge par l'employeur (50 à 100 %). */
    employerRatePct: numeric("employer_rate_pct", { precision: 5, scale: 2 }).notNull().default("50"),
    fileId: uuid("file_id").references(() => employeeFiles.id, { onDelete: "set null" }),
    /** a_verifier, valide, refuse */
    review: text("review").notNull().default("a_verifier"),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    refusalReason: text("refusal_reason"),
    /** salarie (déposé depuis son appli) ou direction */
    source: text("source").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("employee_transport_passes_emp_idx").on(t.employeeId, t.coverStart),
    index("employee_transport_passes_org_idx").on(t.organizationId, t.coverEnd),
    index("employee_transport_passes_file_idx").on(t.fileId),
    index("employee_transport_passes_reviewed_by_idx").on(t.reviewedBy),
    index("employee_transport_passes_created_by_idx").on(t.createdBy),
    check(
      "employee_transport_passes_kind_ck",
      sql`${t.kind} IN ('navigo_mois', 'navigo_semaine', 'navigo_annuel', 'navigo_liberte', 'imagine_r', 'train_abonnement', 'transport_mois', 'transport_annuel', 'velo_public')`,
    ),
    check("employee_transport_passes_amount_ck", sql`${t.amount} > 0`),
    check("employee_transport_passes_dates_ck", sql`${t.coverEnd} >= ${t.coverStart}`),
    check("employee_transport_passes_rate_ck", sql`${t.employerRatePct} >= 50 AND ${t.employerRatePct} <= 100`),
    check("employee_transport_passes_review_ck", sql`${t.review} IN ('a_verifier', 'valide', 'refuse')`),
    check("employee_transport_passes_refusal_ck", sql`${t.review} <> 'refuse' OR ${t.refusalReason} IS NOT NULL`),
    check("employee_transport_passes_source_ck", sql`${t.source} IN ('salarie', 'direction')`),
  ],
);

/**
 * Demandes de justificatif de transport envoyées au salarié (une par salarié et par mois au plus, jamais si un titre
 * valable existe) et sa réponse « Je n'ai plus d'abonnement ». `sentBy` null : relance automatique.
 */
export const employeeTransportRequests = pgTable(
  "employee_transport_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** Mois pour lequel le justificatif est demandé (AAAA-MM). */
    month: text("month").notNull(),
    /** manquant, expire_bientot, expire */
    reason: text("reason").notNull(),
    sentBy: uuid("sent_by").references(() => users.id),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    /** Réponse du salarié : depose (justificatif envoyé) ou sans_abonnement. */
    answer: text("answer"),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("employee_transport_requests_month_uq").on(t.employeeId, t.month),
    index("employee_transport_requests_org_idx").on(t.organizationId, t.month),
    index("employee_transport_requests_sent_by_idx").on(t.sentBy),
    check("employee_transport_requests_month_ck", sql`${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check("employee_transport_requests_reason_ck", sql`${t.reason} IN ('manquant', 'expire_bientot', 'expire')`),
    check(
      "employee_transport_requests_answer_ck",
      sql`${t.answer} IS NULL OR ${t.answer} IN ('depose', 'sans_abonnement')`,
    ),
  ],
);

/** Shift planifié (lot 4, étape 2). Fin < début = le service finit après minuit. Sans salarié = shift à pourvoir. */
export const shifts = pgTable(
  "shifts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "cascade" }),
    team: text("team").notNull(),
    date: date("date").notNull(),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    breakMinutes: integer("break_minutes").notNull().default(0),
    /** Étiquette libre : Matin, Fermeture, Coupure… */
    tag: text("tag"),
    note: text("note"),
    /** Couleur choisie pour le shift (clé de la palette SHIFT_COLORS) ; vide = couleur de l'équipe. */
    color: text("color"),
    /** Heures réelles (étape 3) : saisies à la validation du shift. */
    actualStart: text("actual_start"),
    actualEnd: text("actual_end"),
    actualBreakMinutes: integer("actual_break_minutes"),
    /** Repas pris sur place pendant le shift (avantage en nature). */
    meals: integer("meals").notNull().default(0),
    noShow: boolean("no_show").notNull().default(false),
    validatedAt: timestamp("validated_at", { withTimezone: true }),
    /** Rappel « oubli de pointage » envoyé (audit RH R-18, v0.436) : une seule fois par shift. */
    missedClockAlertAt: timestamp("missed_clock_alert_at", { withTimezone: true }),
    validatedBy: uuid("validated_by").references(() => users.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check("shifts_meals_ck", sql`${t.meals} >= 0 AND ${t.meals} <= 3`),
    index("shifts_org_date_idx").on(t.organizationId, t.date),
    index("shifts_est_date_idx").on(t.establishmentId, t.date),
    index("shifts_emp_date_idx").on(t.employeeId, t.date),
    check(
      "shifts_time_ck",
      sql`${t.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.endTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.startTime} <> ${t.endTime}`,
    ),
    check("shifts_break_ck", sql`${t.breakMinutes} >= 0 AND ${t.breakMinutes} <= 240`),
  ],
);

/** Shifts prédéfinis d'un établissement (Matin 10:00–15:00…) pour planifier en un clic ou par glisser-déposer. */
export const shiftTemplates = pgTable(
  "shift_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Équipe à laquelle le modèle est proposé en premier ; vide = toutes. */
    team: text("team"),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    breakMinutes: integer("break_minutes").notNull().default(0),
    /** Coupure (v0.273) : reprise et fin du second service ; posé sur le planning en deux shifts le même jour. */
    resumeStart: text("resume_start"),
    resumeEnd: text("resume_end"),
    tag: text("tag"),
    color: text("color"),
    /** Repas pris sur place compris dans ce shift (avantage en nature, v0.318) : reporté sur chaque shift posé avec ce modèle. */
    meals: integer("meals").notNull().default(0),
    position: integer("position").notNull().default(0),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("shift_templates_est_idx").on(t.establishmentId),
    check("shift_templates_meals_ck", sql`${t.meals} >= 0 AND ${t.meals} <= 3`),
    check(
      "shift_templates_time_ck",
      sql`${t.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.endTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND ${t.startTime} <> ${t.endTime}`,
    ),
    check("shift_templates_break_ck", sql`${t.breakMinutes} >= 0 AND ${t.breakMinutes} <= 240`),
    check("shift_templates_resume_ck", sql`(${t.resumeStart} IS NULL) = (${t.resumeEnd} IS NULL)`),
  ],
);

/** Journée non travaillée au planning : repos, congé, absence (une ligne par jour, demi-journée possible). */
export const planningAbsences = pgTable(
  "planning_absences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    kind: text("kind").notNull().$type<(typeof ABSENCE_KIND_CODES)[number]>(),
    /** journee, matin, apres_midi */
    part: text("part").notNull().default("journee"),
    note: text("note"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("planning_absences_uq").on(t.employeeId, t.date, t.part),
    check("planning_absences_part_ck", sql`${t.part} IN ('journee', 'matin', 'apres_midi')`),
    check("planning_absences_kind_ck", sql`${t.kind} IN (${sql.raw(sqlInList(ABSENCE_KIND_CODES))})`),
  ],
);

/**
 * Repos hebdomadaire prérempli d'après les disponibilités de la fiche salarié (v0.318) : un jour déjà traité n'est plus
 * jamais prérempli, pour que le repos reste librement déplaçable ou supprimable au planning.
 */
export const planningRestPrefills = pgTable(
  "planning_rest_prefills",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    /** pose = repos posé ; ignore = jour déjà occupé (shift ou absence), laissé tel quel */
    outcome: text("outcome").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.employeeId, t.date] }),
    index("planning_rest_prefills_org_idx").on(t.organizationId, t.employeeId),
    check("planning_rest_prefills_outcome_ck", sql`${t.outcome} IN ('pose', 'ignore')`),
  ],
);

/** Publication d'une semaine de planning par établissement (semaine = lundi). */
export const planningWeeks = pgTable(
  "planning_weeks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    weekStart: date("week_start").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    publishedBy: uuid("published_by").references(() => users.id),
    /** Modifié depuis la dernière publication. */
    changedAt: timestamp("changed_at", { withTimezone: true }),
    /** Budget de la semaine (étape 3) : chiffre d'affaires HT prévu et heures prévues. */
    salesForecastHt: money("sales_forecast_ht"),
    hoursBudget: numeric("hours_budget", { precision: 8, scale: 2 }),
    /** Équipes publiées : null = toutes (publication de l'établissement), sinon seulement celles-ci (ex. Cuisine). */
    publishedTeams: text("published_teams").array(),
    /** PDF du planning tel qu'il a été publié la dernière fois (archive, ADR planning). */
    publishedPdf: bytea("published_pdf"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("planning_weeks_uq").on(t.establishmentId, t.weekStart)],
);

/** Note du jour au planning (livraison, événement, privatisation…), visible de l'équipe une fois la semaine publiée. */
export const planningDayNotes = pgTable(
  "planning_day_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    text: text("text").notNull(),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("planning_day_notes_uq").on(t.establishmentId, t.date),
    check("planning_day_notes_len_ck", sql`char_length(${t.text}) BETWEEN 1 AND 500`),
  ],
);

/**
 * Dernière version du planning envoyée à chaque salarié pour une semaine publiée (v0.395) : ses lignes (jour : horaires ou
 * absence) et les jours changés par rapport à l'envoi précédent. Le planificateur compare le planning du moment à ces lignes
 * pour prévenir le salarié quand SES horaires d'une semaine publiée changent (une alerte pour une série de modifications).
 */
export const planningNotices = pgTable(
  "planning_notices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    weekStart: date("week_start").notNull(),
    lines: jsonb("lines")
      .$type<{ date: string; text: string; avant?: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    changedDays: text("changed_days")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    notifiedAt: timestamp("notified_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // v0.814 : une version par restaurant : le salarié prêté est prévenu aussi par le restaurant qui l'accueille.
    uniqueIndex("planning_notices_uq").on(t.employeeId, t.weekStart, t.establishmentId),
    index("planning_notices_org_idx").on(t.organizationId, t.weekStart),
    index("planning_notices_est_idx").on(t.establishmentId, t.weekStart),
  ],
);

/** Demande d'absence faite par un salarié depuis son espace ; acceptée, elle pose l'absence au planning. */
export const absenceRequests = pgTable(
  "absence_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().$type<(typeof ABSENCE_KIND_CODES)[number]>(),
    part: text("part").notNull().default("journee"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    comment: text("comment"),
    /** en_attente, acceptee, refusee, annulee */
    status: text("status").notNull().default("en_attente"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("absence_requests_emp_idx").on(t.employeeId),
    check("absence_requests_status_ck", sql`${t.status} IN ('en_attente', 'acceptee', 'refusee', 'annulee')`),
    check("absence_requests_dates_ck", sql`${t.endDate} >= ${t.startDate}`),
    check("absence_requests_kind_ck", sql`${t.kind} IN (${sql.raw(sqlInList(ABSENCE_KIND_CODES))})`),
  ],
);

/** Réglages des compteurs de congés d'un établissement (absence de ligne = jours ouvrables, heures sup payées). */
export const leaveSettings = pgTable(
  "leave_settings",
  {
    establishmentId: uuid("establishment_id")
      .primaryKey()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** ouvrables (2,5 j/mois) ou ouvres (25/12 j/mois). */
    cpUnit: text("cp_unit").notNull().default("ouvrables"),
    /** Heures supplémentaires converties en repos compensateur de remplacement (au lieu d'être payées). */
    overtimeAsRest: boolean("overtime_as_rest").notNull().default(false),
    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [check("leave_settings_unit_ck", sql`${t.cpUnit} IN ('ouvrables', 'ouvres')`)],
);

/**
 * Reprise ou correction d'un compteur (secours) : solde repris d'un ancien logiciel ou d'un bulletin, régularisation.
 * Le calcul automatique reste la règle ; chaque ligne est datée, motivée et journalisée.
 */
export const leaveAdjustments = pgTable(
  "leave_adjustments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** cp_n1, cp_n (jours) ou rc (heures). */
    counter: text("counter").notNull(),
    effectiveDate: date("effective_date").notNull(),
    amount: numeric("amount", { precision: 8, scale: 2 }).notNull(),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("leave_adjustments_emp_idx").on(t.employeeId),
    check("leave_adjustments_counter_ck", sql`${t.counter} IN ('cp_n1', 'cp_n', 'rc')`),
    check("leave_adjustments_amount_ck", sql`${t.amount} <> 0 AND abs(${t.amount}) <= 500`),
  ],
);

/** Fichiers du salarié déposés par la direction (bulletins de paie, pièces, documents). Contenu en base, 5 Mo maximum. */
export const employeeFiles = pgTable(
  "employee_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** bulletin, contrat, identite, attestation, sante, autre */
    category: text("category").notNull(),
    title: text("title").notNull(),
    /** Mois concerné pour un bulletin (AAAA-MM). */
    period: text("period"),
    fileName: text("file_name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    data: bytea("data").notNull(),
    /** Empreinte SHA-256 du contenu (lot 12) : repère les doublons exacts, sans les bloquer. */
    sha256: text("sha256"),
    /** Doublon exact repéré au dépôt (même organisation). */
    duplicateOfId: uuid("duplicate_of_id").references((): AnyPgColumn => employeeFiles.id, { onDelete: "set null" }),
    visibleToEmployee: boolean("visible_to_employee").notNull().default(true),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("employee_files_emp_idx").on(t.employeeId),
    index("employee_files_sha_idx").on(t.organizationId, t.sha256),
    check("employee_files_size_ck", sql`${t.size} <= 5242880`),
  ],
);

/**
 * Bulletins en un seul dépôt (v0.400) : le PDF de paie du mois (tous les salariés) déposé par la direction ou le comptable,
 * découpé page par page avant d'être rangé dans le dossier de chaque salarié (employee_files, catégorie « bulletin »).
 * Le PDF d'origine est effacé dès la distribution (seule son empreinte reste) : les bulletins vivent dans chaque dossier.
 */
export const payslipBatches = pgTable(
  "payslip_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** Mois de paie (AAAA-MM), proposé d'après le PDF, confirmé avant la distribution. */
    period: text("period").notNull(),
    fileName: text("file_name").notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    pageCount: integer("page_count").notNull(),
    /** PDF d'origine, effacé à la distribution ou à l'annulation. */
    data: bytea("data"),
    /** Une ligne par page : salarié retenu (ou null = non distribuée), raison de la reconnaissance, début du texte. */
    pages: jsonb("pages")
      .$type<{ page: number; employeeId: string | null; reason: string; excerpt: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** a_verifier, distribue, annule */
    status: text("status").notNull().default("a_verifier"),
    distributedCount: integer("distributed_count").notNull().default(0),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    distributedBy: uuid("distributed_by").references(() => users.id),
    distributedAt: timestamp("distributed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("payslip_batches_org_idx").on(t.organizationId),
    index("payslip_batches_est_idx").on(t.establishmentId, t.period),
    check("payslip_batches_status_ck", sql`${t.status} IN ('a_verifier', 'distribue', 'annule')`),
    check("payslip_batches_period_ck", sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check("payslip_batches_size_ck", sql`${t.size} <= 5242880`),
  ],
);

/** Poste à pourvoir (recrutement). */
export const jobOpenings = pgTable(
  "job_openings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    team: text("team").notNull(),
    contractKind: text("contract_kind").notNull().default("cdi").$type<(typeof CONTRACT_KIND_CODES)[number]>(),
    weeklyHours: numeric("weekly_hours", { precision: 6, scale: 2 }),
    startWanted: date("start_wanted", { mode: "string" }),
    description: text("description"),
    /** ouvert, pourvu (un candidat embauché), ferme (abandonné). */
    status: text("status").notNull().default("ouvert"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("job_openings_org_idx").on(t.organizationId, t.establishmentId, t.status),
    check("job_openings_status_ck", sql`${t.status} IN ('ouvert', 'pourvu', 'ferme')`),
    check("job_openings_hours_ck", sql`${t.weeklyHours} IS NULL OR (${t.weeklyHours} > 0 AND ${t.weeklyHours} <= 48)`),
    check("job_openings_contract_kind_ck", sql`${t.contractKind} IN (${sql.raw(sqlInList(CONTRACT_KIND_CODES))})`),
  ],
);

/** Candidat : suivi par étape jusqu'à l'embauche (fiche salarié créée) ou au refus. */
export const candidates = pgTable(
  "candidates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    jobOpeningId: uuid("job_opening_id").references(() => jobOpenings.id, { onDelete: "set null" }),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    email: text("email"),
    phone: text("phone"),
    source: text("source").notNull().default("autre").$type<(typeof CANDIDATE_SOURCE_CODES)[number]>(),
    stage: text("stage").notNull().default("nouveau"),
    stageChangedAt: timestamp("stage_changed_at", { withTimezone: true }).notNull().defaultNow(),
    interviewAt: timestamp("interview_at", { withTimezone: true }),
    /** Appréciation de 1 à 5 après l'entretien ou l'essai. */
    rating: smallint("rating"),
    notes: text("notes"),
    refusalReason: text("refusal_reason"),
    /** Fiche salarié créée à l'embauche. */
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
    /** Dernier contact : point de départ de la durée de conservation (2 ans, référentiel CNIL recrutement). */
    lastContactAt: timestamp("last_contact_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("candidates_org_idx").on(t.organizationId, t.establishmentId, t.stage),
    index("candidates_opening_idx").on(t.jobOpeningId),
    check(
      "candidates_stage_ck",
      sql`${t.stage} IN ('nouveau', 'preselection', 'entretien', 'essai', 'offre', 'embauche', 'refuse', 'desiste')`,
    ),
    check("candidates_rating_ck", sql`${t.rating} IS NULL OR ${t.rating} BETWEEN 1 AND 5`),
    check("candidates_source_ck", sql`${t.source} IN (${sql.raw(sqlInList(CANDIDATE_SOURCE_CODES))})`),
  ],
);

/** Modèle d'intégration de l'organisation : étapes proposées à chaque nouvel arrivant (équipe vide = toutes les équipes). */
export const onboardingSteps = pgTable(
  "onboarding_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    team: text("team"),
    label: text("label").notNull(),
    /** Jours après l'arrivée (négatif = avant). */
    dayOffset: integer("day_offset").notNull().default(0),
    /** Contrôle automatique (dpae, contrat_signe, compte, code_pin, visite, formation_hygiene) ; null = case à cocher. */
    autoCheck: text("auto_check"),
    position: integer("position").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("onboarding_steps_org_idx").on(t.organizationId),
    check("onboarding_steps_offset_ck", sql`${t.dayOffset} BETWEEN -60 AND 365`),
  ],
);

/** Parcours d'intégration d'un salarié : une ligne par étape, cochée à la main ou constatée automatiquement. */
export const onboardingItems = pgTable(
  "onboarding_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    stepId: uuid("step_id").references(() => onboardingSteps.id, { onDelete: "set null" }),
    label: text("label").notNull(),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    autoCheck: text("auto_check"),
    position: integer("position").notNull().default(0),
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneBy: uuid("done_by").references(() => users.id, { onDelete: "set null" }),
    /** « auto » quand ALTAIR l'a constaté (DPAE enregistrée, code PIN créé…). */
    doneHow: text("done_how"),
    createdAt: createdAt(),
  },
  (t) => [
    index("onboarding_items_emp_idx").on(t.organizationId, t.employeeId),
    uniqueIndex("onboarding_items_step_uq")
      .on(t.employeeId, t.stepId)
      .where(sql`${t.stepId} IS NOT NULL`),
    check("onboarding_items_how_ck", sql`${t.doneHow} IS NULL OR ${t.doneHow} IN ('manuel', 'auto')`),
  ],
);

/** Formation d'un salarié (prévue ou réalisée), avec échéance de recyclage et attestation (fichier du salarié). */
export const employeeTrainings = pgTable(
  "employee_trainings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    category: text("category").notNull().default("autre"),
    provider: text("provider"),
    status: text("status").notNull().default("realisee"),
    plannedOn: date("planned_on", { mode: "string" }),
    doneOn: date("done_on", { mode: "string" }),
    validUntil: date("valid_until", { mode: "string" }),
    hours: numeric("hours", { precision: 6, scale: 2 }),
    cost: money("cost"),
    fundedBy: text("funded_by"),
    fileId: uuid("file_id").references(() => employeeFiles.id, { onDelete: "set null" }),
    notes: text("notes"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("employee_trainings_emp_idx").on(t.organizationId, t.employeeId),
    check("employee_trainings_status_ck", sql`${t.status} IN ('prevue', 'realisee', 'annulee')`),
    check("employee_trainings_done_ck", sql`${t.status} <> 'realisee' OR ${t.doneOn} IS NOT NULL`),
    check(
      "employee_trainings_valid_ck",
      sql`${t.validUntil} IS NULL OR ${t.doneOn} IS NULL OR ${t.validUntil} >= ${t.doneOn}`,
    ),
    check(
      "employee_trainings_amounts_ck",
      sql`(${t.hours} IS NULL OR ${t.hours} > 0) AND (${t.cost} IS NULL OR ${t.cost} >= 0)`,
    ),
  ],
);

/** Cases de la fiche d'entretien (v0.389). */
export type ReviewChecks = { cpf?: boolean; formation?: boolean; certification?: boolean; progression?: boolean };

/**
 * Règles d'hygiène du personnel signées à l'écran (v0.387, HACCP › Personnel) : texte signé gardé tel quel avec la
 * signature (preuve), une ligne par signature (jamais modifiée). La dernière signature de la version en cours fait foi.
 */
export const hygieneRuleSignatures = pgTable(
  "hygiene_rule_signatures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    rulesVersion: text("rules_version").notNull(),
    rulesText: text("rules_text").notNull(),
    signaturePng: bytea("signature_png").notNull(),
    signedAt: timestamp("signed_at", { withTimezone: true }).notNull().defaultNow(),
    /** Compte ou tablette qui a recueilli la signature. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [
    index("hygiene_rule_signatures_emp_idx").on(t.employeeId, t.signedAt),
    index("hygiene_rule_signatures_org_idx").on(t.organizationId),
    index("hygiene_rule_signatures_est_idx").on(t.establishmentId),
  ],
);

/** Entretien (annuel, professionnel, état des lieux à 6 ans, fin de période d'essai) : prévu puis réalisé avec son compte rendu. */
export const employeeReviews = pgTable(
  "employee_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("prevu"),
    scheduledOn: date("scheduled_on", { mode: "string" }),
    doneOn: date("done_on", { mode: "string" }),
    reviewerId: uuid("reviewer_id").references(() => users.id, { onDelete: "set null" }),
    summary: text("summary"),
    objectives: text("objectives"),
    trainingWishes: text("training_wishes"),
    employeeComment: text("employee_comment"),
    /**
     * Fiche d'entretien de parcours professionnel (v0.389, C. trav. L6315-1) : les 5 points du compte rendu
     * (compétences, parcours, besoins de formation = trainingWishes, souhaits d'évolution, information CPF/CEP = checks.cpf).
     */
    competences: text("competences"),
    career: text("career"),
    evolutionWishes: text("evolution_wishes"),
    /** Cases cochées : cpf (informé CPF, abondements, CEP) ; état des lieux : formation, certification, progression. */
    checks: jsonb("checks").$type<ReviewChecks>().notNull().default({}),
    /** Signatures tracées à l'écran (PNG, 100 Ko au plus) : la fiche signée ne se modifie plus. */
    employeeSignature: bytea("employee_signature"),
    employeeSignedAt: timestamp("employee_signed_at", { withTimezone: true }),
    reviewerSignature: bytea("reviewer_signature"),
    reviewerSignedAt: timestamp("reviewer_signed_at", { withTimezone: true }),
    reviewerSignedBy: uuid("reviewer_signed_by").references(() => users.id, { onDelete: "set null" }),
    /** Compte rendu remis au salarié (PDF rangé dans ses documents). */
    fileId: uuid("file_id").references(() => employeeFiles.id, { onDelete: "set null" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("employee_reviews_emp_idx").on(t.organizationId, t.employeeId),
    check("employee_reviews_kind_ck", sql`${t.kind} IN ('annuel', 'professionnel', 'etat_des_lieux', 'fin_essai')`),
    check("employee_reviews_status_ck", sql`${t.status} IN ('prevu', 'realise', 'annule')`),
    check("employee_reviews_done_ck", sql`${t.status} <> 'realise' OR ${t.doneOn} IS NOT NULL`),
    check("employee_reviews_planned_ck", sql`${t.status} <> 'prevu' OR ${t.scheduledOn} IS NOT NULL`),
    check(
      "employee_reviews_signatures_ck",
      sql`(${t.employeeSignature} IS NULL) = (${t.employeeSignedAt} IS NULL) AND (${t.reviewerSignature} IS NULL) = (${t.reviewerSignedAt} IS NULL)
    AND coalesce(octet_length(${t.employeeSignature}), 0) <= 102400 AND coalesce(octet_length(${t.reviewerSignature}), 0) <= 102400`,
    ),
  ],
);

/** Compétence du référentiel de l'organisation (équipe vide = toutes). */
export const skills = pgTable(
  "skills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    team: text("team"),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("skills_name_uq")
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} IS NULL`),
  ],
);

/** Niveau d'un salarié sur une compétence : 0 non formé, 1 en formation, 2 autonome, 3 confirmé, 4 référent (forme les autres). */
export const employeeSkills = pgTable(
  "employee_skills",
  {
    /** Date de création (v0.461, ADR-288) : vide pour les lignes créées avant cette version (date inconnue). */
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    level: smallint("level").notNull(),
    assessedOn: date("assessed_on", { mode: "string" }).notNull(),
    assessedBy: uuid("assessed_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    primaryKey({ columns: [t.employeeId, t.skillId] }),
    check("employee_skills_level_ck", sql`${t.level} BETWEEN 0 AND 4`),
  ],
);

/** Signature de l'employeur tracée une fois à l'écran (PNG, 100 Ko au plus), apposée sur les documents RH générés (v0.101). Une par société. */
export const employerSignatures = pgTable(
  "employer_signatures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    /** Signature tracée ; vide tant que seul le tampon est déposé (v0.286). */
    png: bytea("png"),
    /** Nom du signataire au moment du tracé (représentant de l'employeur). */
    signerName: text("signer_name").notNull(),
    /** Paraphe du signataire (v0.286) : initiales, « J.D. » par défaut. */
    initials: text("initials"),
    /** Tampon de la société (v0.286) : image PNG ou JPEG, 300 Ko au plus. */
    stamp: bytea("stamp"),
    stampMime: text("stamp_mime"),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("employer_signatures_company_uq").on(t.companyId),
    check("employer_signatures_size_ck", sql`octet_length(${t.png}) <= 102400`),
    check(
      "employer_signatures_stamp_ck",
      sql`${t.stamp} IS NULL OR (octet_length(${t.stamp}) <= 307200 AND ${t.stampMime} IN ('image/png', 'image/jpeg'))`,
    ),
  ],
);

/**
 * Fiche de poste (Administratif, v0.801) : une fiche par métier et par établissement, écrite dans ALTAIR (`mission` et `sections`) ou
 * importée en PDF (chiffré). `positions` : intitulés du contrat rattachés à la fiche (aucune saisie par salarié). `version` augmente
 * à chaque changement de contenu : une signature vaut pour la version signée.
 */
export const jobSheets = pgTable(
  "job_sheets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    team: text("team").notNull(),
    positions: text("positions")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    mission: text("mission").notNull().default(""),
    /** Lignes par partie (codes de `src/lib/administratif/job-sheets.ts`). */
    sections: jsonb("sections").$type<Record<string, string[]>>().notNull().default({}),
    version: integer("version").notNull().default(1),
    pdf: bytea("pdf"),
    pdfName: text("pdf_name"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("job_sheets_est_idx").on(t.organizationId, t.establishmentId),
    index("job_sheets_establishment_fkx").on(t.establishmentId),
    index("job_sheets_created_by_fkx").on(t.createdBy),
    check("job_sheets_version_ck", sql`${t.version} >= 1`),
    check("job_sheets_pdf_ck", sql`(${t.pdf} IS NULL) = (${t.pdfName} IS NULL)`),
  ],
);

/**
 * Signature électronique simple d'un document RH par le salarié : lien personnel envoyé par e-mail (SHA-256 du jeton en base),
 * code à usage unique envoyé à la même adresse, document figé à l'envoi (empreinte SHA-256), journal de preuve.
 */
export const signatureRequests = pgTable(
  "signature_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    contractId: uuid("contract_id"),
    title: text("title").notNull(),
    fileName: text("file_name").notNull(),
    documentPdf: bytea("document_pdf").notNull(),
    documentSha256: text("document_sha256").notNull(),
    /** en_attente, signe, refuse, annule */
    status: text("status").notNull().default("en_attente"),
    signerEmail: text("signer_email").notNull(),
    employerName: text("employer_name").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    codeHash: text("code_hash"),
    codeExpiresAt: timestamp("code_expires_at", { withTimezone: true }),
    codeSentAt: timestamp("code_sent_at", { withTimezone: true }),
    codesSent: integer("codes_sent").notNull().default(0),
    codeAttempts: integer("code_attempts").notNull().default(0),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    signedName: text("signed_name"),
    signedPdf: bytea("signed_pdf"),
    signedSha256: text("signed_sha256"),
    refusalNote: text("refusal_note"),
    /** Journal de preuve : [{ at, event, ip, ua }] */
    events: jsonb("events")
      .$type<{ at: string; event: string; ip?: string | null; ua?: string | null }[]>()
      .notNull()
      .default([]),
    fileId: uuid("file_id").references(() => employeeFiles.id, { onDelete: "set null" }),
    /** Signature tracée à l'écran par le salarié (PNG, 100 Ko au plus), reproduite sur l'exemplaire scellé (v0.101). */
    drawnSignature: bytea("drawn_signature"),
    /** Relances automatiques envoyées (au plus 2) et date de la dernière (v0.101). */
    remindersSent: integer("reminders_sent").notNull().default(0),
    lastReminderAt: timestamp("last_reminder_at", { withTimezone: true }),
    /** Fiche de poste envoyée à signer (kind « fiche_poste », v0.801) et version signée. */
    jobSheetId: uuid("job_sheet_id").references(() => jobSheets.id, { onDelete: "set null" }),
    jobSheetVersion: integer("job_sheet_version"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("signature_requests_token_uq").on(t.tokenHash),
    index("signature_requests_emp_idx").on(t.employeeId),
    index("signature_requests_job_sheet_idx").on(t.jobSheetId),
    check("signature_requests_status_ck", sql`${t.status} IN ('en_attente', 'signe', 'refuse', 'annule')`),
    // PR-08 (audit de propreté, v0.645) : un code court sans espace, jamais vide ni un texte libre.
    check("signature_requests_kind_ck", sql`${t.kind} ~ '^\\S{1,80}$'`),
  ],
);

/** Pointeuse : code PIN personnel du salarié (haché argon2id), verrouillage après plusieurs erreurs. */
export const clockPins = pgTable("clock_pins", {
  employeeId: uuid("employee_id")
    .primaryKey()
    .references(() => employees.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  pinHash: text("pin_hash").notNull(),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  updatedBy: uuid("updated_by")
    .notNull()
    .references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Pointages : heure posée par le serveur (borne en ligne), par la tablette (hors ligne, à valider) ou saisie par un responsable avec motif.
 * Un pointage ne se supprime pas : il s'annule avec un motif et reste visible.
 */
export const clockEvents = pgTable(
  "clock_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    /** Journée de service (avant 5 h : la veille). */
    day: date("day").notNull(),
    source: text("source").notNull(),
    status: text("status").notNull().default("ok"),
    reason: text("reason"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    /** Pointage par téléphone avec zone (v0.101) : distance à l'établissement et précision annoncée, en mètres. Jamais la position elle-même. */
    geoDistanceM: integer("geo_distance_m"),
    geoAccuracyM: integer("geo_accuracy_m"),
    /** Départ pointé à la borne : le salarié déclare avoir pris son repas sur place (avantage en nature), repris à l'émargement. */
    mealTaken: boolean("meal_taken"),
    createdAt: createdAt(),
  },
  (t) => [
    index("clock_events_org_day_idx").on(t.organizationId, t.day),
    index("clock_events_est_day_idx").on(t.establishmentId, t.day),
    index("clock_events_a_valider_idx")
      .on(t.establishmentId, t.day)
      .where(sql`${t.status} = 'a_valider'`),
    index("clock_events_emp_day_idx").on(t.employeeId, t.day, t.at),
    check("clock_events_kind_ck", sql`${t.kind} IN ('in', 'break_start', 'break_end', 'out')`),
    check("clock_events_source_ck", sql`${t.source} IN ('borne', 'manuel', 'hors_ligne', 'qr', 'telephone')`),
    check("clock_events_status_ck", sql`${t.status} IN ('ok', 'a_valider', 'annule')`),
  ],
);

/**
 * Pointage par QR code (v0.63.0) : la borne affiche un code qui change toutes les 30 secondes ; le salarié le scanne
 * avec son téléphone, connecté à son espace. `secret` sert seulement à signer ces codes (jamais affiché).
 */
export const clockQrSettings = pgTable(
  "clock_qr_settings",
  {
    establishmentId: uuid("establishment_id")
      .primaryKey()
      .references(() => establishments.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    secret: text("secret").notNull(),
    /** Pointage depuis le téléphone du salarié, sans passer par la borne (v0.101). */
    phoneEnabled: boolean("phone_enabled").notNull().default(false),
    /** Zone de pointage facultative : centre (degrés décimaux) et rayon en mètres. Sans centre, pas de contrôle de position. */
    geoLat: numeric("geo_lat", { precision: 9, scale: 6 }),
    geoLng: numeric("geo_lng", { precision: 9, scale: 6 }),
    geoRadiusM: integer("geo_radius_m"),
    /** Report automatique des heures pointées dans le planning chaque matin, avec les droits de `autoApplyBy`. */
    autoApply: boolean("auto_apply").notNull().default(false),
    autoApplyBy: uuid("auto_apply_by").references(() => users.id, { onDelete: "set null" }),
    autoAppliedDay: date("auto_applied_day"),
    /** Le salarié peut choisir lui-même son code à 4 chiffres depuis son profil (v0.160) ; sinon seul le responsable le fixe. */
    pinByEmployee: boolean("pin_by_employee").notNull().default(false),
    /**
     * Photo à la borne (v0.412, audit RH-002 / CNIL) : « jamais », « hasard » (environ 1 pointage sur 5, par défaut) ou
     * « toujours ». La CNIL juge excessive une photo systématique ; la signature reste demandée à chaque pointage.
     */
    photoMode: text("photo_mode").notNull().default("hasard").$type<(typeof CLOCK_PHOTO_MODE_CODES)[number]>(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("clock_qr_settings_photo_mode_ck", sql`${t.photoMode} IN (${sql.raw(sqlInList(CLOCK_PHOTO_MODE_CODES))})`),
  ],
);

/**
 * Trames de contrats de l'établissement (v0.656, demande de Jonas du 20/12) : chaque établissement dépose ses propres
 * trames Word (un CDI par poste de la liste HCR, zones à compléter en rouge). Rien n'est partagé entre établissements ni
 * entre restaurants ; sans trame, le modèle de contrat d'ALTAIR est utilisé. Remplace les trames communes de
 * l'administration ALTAIR (v0.271), retirées partout.
 */
export const establishmentContractTrames = pgTable(
  "establishment_contract_trames",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** Poste de la liste ALTAIR (HCR_POSITIONS). */
    position: text("position").notNull(),
    /** Poste tel qu'écrit dans la trame (peut différer : « Chef hôtesse »). */
    trameTitle: text("trame_title").notNull(),
    classification: text("classification"),
    fileName: text("file_name").notNull(),
    docx: bytea("docx").notNull(),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("establishment_contract_trames_uq").on(t.establishmentId, t.position),
    index("establishment_contract_trames_org_idx").on(t.organizationId),
    index("establishment_contract_trames_uploaded_by_idx").on(t.uploadedBy),
  ],
);

/**
 * Paramètres de masse salariale chargée estimée (v0.82, FIN-PAYROLL-002 et 004), versionnés par établissement :
 * le tableau de bord et les rapports recalculent N-1 et N-2, une valeur unique appliquerait le taux d'aujourd'hui à l'an dernier.
 * Aucun coefficient par défaut : sans version en vigueur, la masse salariale chargée est « Donnée manquante ».
 */
export const payrollParameters = pgTable(
  "payroll_parameters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** En vigueur à partir de cette date (incluse), jusqu'à la version suivante. */
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    /** Coefficient de charges patronales en % du brut, saisi par le restaurant (à valider par l'expert-comptable). Null = non renseigné. */
    employerChargePct: numeric("employer_charge_pct", { precision: 5, scale: 2 }),
    /** Seuil d'alerte : masse salariale chargée estimée ÷ CA HT × 100. Null = objectif labor cost du budget du mois, sinon pas d'alerte. */
    laborAlertPct: numeric("labor_alert_pct", { precision: 5, scale: 2 }),
    /** Origine du taux (ex. « taux transmis par le cabinet le 12/11/2026 »). */
    sourceNote: text("source_note"),
    /** Productivité minimale visée (CA HT par heure planifiée, v0.134) : heures max du jour = ventes budgétées ÷ ce seuil. Null = non renseignée. */
    minProductivityHt: numeric("min_productivity_ht", { precision: 19, scale: 2 }),
    /** Valeur d'un repas pris sur place (avantage en nature, v0.135), à valider par l'expert-comptable. Null = repas non valorisés. */
    mealValue: numeric("meal_value", { precision: 19, scale: 4 }),
    /** Objectif du planning (v0.361) : heures planifiées maximum sur la semaine, tous salariés. Null = pas d'objectif. */
    maxWeeklyHours: numeric("max_weekly_hours", { precision: 7, scale: 2 }),
    /** Objectif du planning (v0.375) : coût estimé maximum des shifts sur la semaine, en euros. Null = pas d'objectif. */
    maxWeeklyCost: numeric("max_weekly_cost", { precision: 19, scale: 2 }),
    /** Objectifs du mois (v0.375) : heures et coût estimé maximum des shifts sur le mois civil. Null = pas d'objectif. */
    maxMonthlyHours: numeric("max_monthly_hours", { precision: 8, scale: 2 }),
    maxMonthlyCost: numeric("max_monthly_cost", { precision: 19, scale: 2 }),
    /** Période suivie dans le panneau du planning (v0.375) : « semaine » ou « mois ». Null = semaine. */
    objectivePeriod: text("objective_period"),
    /** CA HT visé (v0.408) par semaine et par mois : avec la masse salariale max en %, remplit coût max, heures max et productivité. Null = non fixé. */
    targetWeeklySalesHt: numeric("target_weekly_sales_ht", { precision: 19, scale: 2 }),
    targetMonthlySalesHt: numeric("target_monthly_sales_ht", { precision: 19, scale: 2 }),
    /** Objectifs retirés à cette date (noms des champs ci-dessus) : la valeur d'une version plus ancienne ne vaut plus (`objectifEnVigueur`). */
    clearedObjectives: text("cleared_objectives")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("payroll_parameters_est_from_uq").on(t.establishmentId, t.effectiveFrom),
    index("payroll_parameters_org_idx").on(t.organizationId),
    check(
      "payroll_parameters_pct_ck",
      sql`(${t.employerChargePct} IS NULL OR ${t.employerChargePct} BETWEEN 0 AND 100) AND (${t.laborAlertPct} IS NULL OR ${t.laborAlertPct} BETWEEN 0 AND 100)`,
    ),
    check("payroll_parameters_prod_ck", sql`${t.minProductivityHt} IS NULL OR ${t.minProductivityHt} > 0`),
    check("payroll_parameters_meal_ck", sql`${t.mealValue} IS NULL OR ${t.mealValue} >= 0`),
    check("payroll_parameters_max_hours_ck", sql`${t.maxWeeklyHours} IS NULL OR ${t.maxWeeklyHours} > 0`),
    check("payroll_parameters_max_cost_ck", sql`${t.maxWeeklyCost} IS NULL OR ${t.maxWeeklyCost} > 0`),
    check(
      "payroll_parameters_month_ck",
      sql`(${t.maxMonthlyHours} IS NULL OR ${t.maxMonthlyHours} > 0) AND (${t.maxMonthlyCost} IS NULL OR ${t.maxMonthlyCost} > 0)`,
    ),
    check(
      "payroll_parameters_target_ck",
      sql`(${t.targetWeeklySalesHt} IS NULL OR ${t.targetWeeklySalesHt} > 0) AND (${t.targetMonthlySalesHt} IS NULL OR ${t.targetMonthlySalesHt} > 0)`,
    ),
    check(
      "payroll_parameters_period_ck",
      sql`${t.objectivePeriod} IS NULL OR ${t.objectivePeriod} IN ('semaine', 'mois')`,
    ),
  ],
);

/**
 * Primes (v0.135, FIN-PAYROLL-014) : montant brut versé à un salarié à une date (prime de fin d'année, d'objectif,
 * exceptionnelle…). Saisie de secours tant que la paie n'est pas importée (K-108) ; s'ajoute à la masse salariale estimée.
 */
export const payrollBonuses = pgTable(
  "payroll_bonuses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    label: text("label").notNull(),
    amountGross: money("amount_gross").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("payroll_bonuses_est_date_idx").on(t.establishmentId, t.date),
    index("payroll_bonuses_org_idx").on(t.organizationId),
    check("payroll_bonuses_amount_ck", sql`${t.amountGross} > 0`),
  ],
);

/**
 * Acomptes et saisies sur salaire (v0.267), repris dans l'export du mois pour la ou le comptable.
 * Acompte : un mois, demandé par le salarié (app « Mon planning ») ou saisi par le responsable, puis accepté ou refusé.
 * Saisie sur salaire : montant mensuel retenu sur une période (créancier, référence), saisie par le responsable.
 */
export const payrollDeductions = pgTable(
  "payroll_deductions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    /** Premier mois concerné (AAAA-MM). */
    monthFrom: text("month_from").notNull(),
    /** Dernier mois (saisie) ; égal à `monthFrom` pour un acompte, null = jusqu'à nouvel ordre. */
    monthTo: text("month_to"),
    amount: money("amount").notNull(),
    /** Acompte : demande → accepté ou refusé. Saisie : accepté dès la création. */
    status: text("status").notNull().default("demande"),
    creditor: text("creditor"),
    note: text("note"),
    /** Demande faite par le salarié lui-même depuis son app. */
    requestedByEmployee: boolean("requested_by_employee").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    /** Motif de la réponse (ex. « plafond »), montré au salarié (v0.295). */
    decisionNote: text("decision_note"),
    /** Acompte versé au salarié (date du virement ou de la remise), v0.295. */
    paidOn: date("paid_on"),
    paidBy: uuid("paid_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("payroll_deductions_org_idx").on(t.organizationId),
    index("payroll_deductions_est_idx").on(t.establishmentId, t.monthFrom),
    index("payroll_deductions_emp_idx").on(t.employeeId),
    check("payroll_deductions_kind_ck", sql`${t.kind} IN ('acompte', 'saisie')`),
    check("payroll_deductions_status_ck", sql`${t.status} IN ('demande', 'accepte', 'refuse')`),
    check("payroll_deductions_amount_ck", sql`${t.amount} > 0`),
    check(
      "payroll_deductions_month_ck",
      sql`${t.monthFrom} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND (${t.monthTo} IS NULL OR (${t.monthTo} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND ${t.monthTo} >= ${t.monthFrom}))`,
    ),
  ],
);

/**
 * Fin de mois envoyée à la comptable (v0.390) : photo des variables de paie d'un établissement pour un mois, à la date
 * de l'envoi. Chaque nouvel envoi du même mois crée une version de plus (jamais modifiée ni supprimée) ; les corrections
 * faites ensuite dans le planning se lisent par comparaison avec la dernière version. Rien n'est verrouillé.
 */
export const payrollMonthClosings = pgTable(
  "payroll_month_closings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    /** AAAA-MM */
    month: text("month").notNull(),
    version: integer("version").notNull(),
    /** Lignes de variables (`VariableRow[]` de src/lib/team/month-close.ts), montants compris. */
    snapshot: jsonb("snapshot")
      .$type<{ employeeId: string; name: string; team: string; values: Record<string, string> }[]>()
      .notNull(),
    /** Points du contrôle avant envoi encore ouverts au moment de l'envoi (titres). */
    openChecks: jsonb("open_checks")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    note: text("note"),
    sentBy: uuid("sent_by")
      .notNull()
      .references(() => users.id),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payroll_month_closings_uq").on(t.establishmentId, t.month, t.version),
    index("payroll_month_closings_org_idx").on(t.organizationId, t.establishmentId, t.month),
    check("payroll_month_closings_month_ck", sql`${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check("payroll_month_closings_version_ck", sql`${t.version} >= 1`),
  ],
);

/**
 * Bande d'heures : corrections et reports d'une année sur la suivante (v0.295, sous-menu RH). Une correction ajoute ou
 * retire des minutes au compteur à sa date ; un report retire le solde de l'année `year` au 31/12 et le fait repartir au
 * 1er janvier suivant. Motif obligatoire, journal d'audit.
 */
export const hourBankAdjustments = pgTable(
  "hour_bank_adjustments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    /** Année du compteur concerné (report : année quittée). */
    year: integer("year").notNull(),
    /** Date d'effet d'une correction (dans `year`) ; 31/12 pour un report. */
    effectiveDate: date("effective_date").notNull(),
    /** Minutes signées : + ajoute au compteur, − en retire. Report : solde emporté sur l'année suivante. */
    minutes: integer("minutes").notNull(),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("hour_bank_adjustments_emp_idx").on(t.employeeId, t.year),
    index("hour_bank_adjustments_est_idx").on(t.establishmentId),
    index("hour_bank_adjustments_org_idx").on(t.organizationId),
    check("hour_bank_adjustments_kind_ck", sql`${t.kind} IN ('correction', 'report')`),
    check("hour_bank_adjustments_minutes_ck", sql`${t.minutes} <> 0 AND abs(${t.minutes}) <= 60000`),
    uniqueIndex("hour_bank_adjustments_report_uq")
      .on(t.employeeId, t.year)
      .where(sql`${t.kind} = 'report'`),
  ],
);

/** Signature du planning de la semaine par le salarié (v0.267) : une par salarié et par semaine publiée. */
export const planningSignatures = pgTable(
  "planning_signatures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** v0.272 : période signée, une semaine (lundi → dimanche) ou un mois (1er → dernier jour). */
    period: text("period").notNull().default("semaine"),
    /** Début de la période (lundi de la semaine ou 1er du mois). Nom de colonne d'origine gardé. */
    weekStart: date("week_start", { mode: "string" }).notNull(),
    periodEnd: date("period_end", { mode: "string" }),
    /** Empreinte des shifts et absences signés : une modification après signature demande de signer à nouveau. */
    contentHash: text("content_hash").notNull(),
    signaturePng: bytea("signature_png").notNull(),
    signedAt: timestamp("signed_at", { withTimezone: true }).notNull().defaultNow(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** Journal de preuve (v0.272) : adresse IP et appareil du clic « Je signe ». */
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [
    uniqueIndex("planning_signatures_period_uq").on(t.employeeId, t.period, t.weekStart),
    index("planning_signatures_org_idx").on(t.organizationId),
    index("planning_signatures_est_idx").on(t.establishmentId, t.weekStart),
    check("planning_signatures_period_ck", sql`${t.period} IN ('semaine', 'mois')`),
  ],
);

/**
 * Signature du salarié (v0.272) : tracée une seule fois dans « Mon planning », puis apposée à chaque clic « Je signe »
 * (demande du porteur : une seule signature, la même partout). La preuve de chaque signature est son journal
 * (compte connecté, date, IP, appareil, empreinte des horaires) dans `planning_signatures`.
 */
export const employeeSignatures = pgTable(
  "employee_signatures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    png: bytea("png").notNull(),
    /** Paraphe du salarié (v0.286) : initiales, « L.M. » par défaut, repris en bas de chaque page des contrats et avenants. */
    initials: text("initials"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("employee_signatures_employee_uq").on(t.employeeId),
    index("employee_signatures_org_idx").on(t.organizationId),
  ],
);

/**
 * Envois à signer (v0.272) : le responsable envoie une semaine terminée ou un mois entier à signer ; le salarié reçoit un
 * e-mail et signe la période en une fois dans « Mon planning ». Un nouvel envoi (relance) met à jour la date d'envoi.
 */
export const planningSignatureRequests = pgTable(
  "planning_signature_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    periodStart: date("period_start", { mode: "string" }).notNull(),
    periodEnd: date("period_end", { mode: "string" }).notNull(),
    firstSentAt: timestamp("first_sent_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    sends: integer("sends").notNull().default(1),
    sentBy: uuid("sent_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    uniqueIndex("planning_signature_requests_uq").on(t.employeeId, t.period, t.periodStart),
    index("planning_signature_requests_org_idx").on(t.organizationId),
    index("planning_signature_requests_est_idx").on(t.establishmentId, t.periodStart),
    check("planning_signature_requests_period_ck", sql`${t.period} IN ('semaine', 'mois')`),
  ],
);

/** Ventes budgétées HT d'un jour (bandeau du planning, v0.134) : saisie facultative, sinon déduites de la semaine, du budget du mois ou de N-1. */
export const planningDayBudgets = pgTable(
  "planning_day_budgets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    salesHt: money("sales_ht").notNull(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("planning_day_budgets_uq").on(t.establishmentId, t.date),
    index("planning_day_budgets_org_idx").on(t.organizationId, t.date),
    check("planning_day_budgets_ck", sql`${t.salesHt} >= 0`),
  ],
);

/**
 * Tablettes de l'établissement (v0.154) : borne de pointage ou tablette HACCP appairée depuis l'administration,
 * sans compte de gérant ouvert dessus. La tablette garde un jeton (cookie) dont seule l'empreinte est stockée.
 * Elle agit avec les droits de la personne qui l'a créée, réduits à son usage (pointage ou HACCP).
 */
export const tabletDevices = pgTable(
  "tablet_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    mode: text("mode").notNull(),
    name: text("name").notNull(),
    /** Photo facultative au pointage (borne seulement). */
    photoOnPunch: boolean("photo_on_punch").notNull().default(false),
    /** Signature au doigt à chaque pointage (borne seulement, v0.176 émargement). */
    signatureOnPunch: boolean("signature_on_punch").notNull().default(false),
    /** Code d'appairage à usage unique (empreinte), valable 15 minutes. */
    pairingCodeHash: text("pairing_code_hash"),
    pairingExpiresAt: timestamp("pairing_expires_at", { withTimezone: true }),
    tokenHash: text("token_hash"),
    pairedAt: timestamp("paired_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    /** Tablette HACCP : salarié identifié par son code PIN, pour quelques minutes. */
    operatorEmployeeId: uuid("operator_employee_id").references(() => employees.id, { onDelete: "set null" }),
    operatorTokenHash: text("operator_token_hash"),
    operatorUntil: timestamp("operator_until", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /**
     * Tablette ou téléphone HACCP ouvert avec le code de l'établissement (v0.193) : compte technique propre à l'appareil,
     * sans mot de passe utilisable et désactivé pour la connexion, qui signe les enregistrements (« Tablette HACCP · Cuisine »).
     */
    serviceUserId: uuid("service_user_id").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("tablet_devices_org_idx").on(t.organizationId, t.establishmentId),
    uniqueIndex("tablet_devices_token_uq").on(t.tokenHash),
    uniqueIndex("tablet_devices_pairing_uq").on(t.pairingCodeHash),
    check("tablet_devices_mode_ck", sql`${t.mode} IN ('pointeuse', 'haccp', 'achats')`),
  ],
);

/** Photo prise par la borne au moment du pointage (facultative), effacée après 31 jours. */
export const clockEventPhotos = pgTable(
  "clock_event_photos",
  {
    eventId: uuid("event_id")
      .primaryKey()
      .references(() => clockEvents.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    mime: text("mime").notNull(),
    data: bytea("data").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("clock_event_photos_org_idx").on(t.organizationId, t.createdAt),
    check("clock_event_photos_size_ck", sql`octet_length(${t.data}) <= 307200`),
  ],
);

/** Signature au doigt sur la borne au moment du pointage (émargement, v0.176) : PNG, responsable seulement, effacée après 31 jours. */
export const clockEventSignatures = pgTable(
  "clock_event_signatures",
  {
    eventId: uuid("event_id")
      .primaryKey()
      .references(() => clockEvents.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    mime: text("mime").notNull(),
    data: bytea("data").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("clock_event_signatures_org_idx").on(t.organizationId, t.createdAt),
    check("clock_event_signatures_size_ck", sql`octet_length(${t.data}) <= 61440`),
  ],
);

/**
 * Repas du personnel saisi depuis la fiche technique du plat : offert, au coût de revient ou à prix libre, par bénéficiaire.
 * Coût matière et valeur forfaitaire du repas (paramètres de masse salariale) figés à la saisie. Annulation avec motif.
 */
export const staffMeals = pgTable(
  "staff_meals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "restrict" }),
    mealDate: date("meal_date", { mode: "string" }).notNull(),
    service: text("service"),
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "restrict" }),
    /** Bénéficiaire hors équipe (stagiaire, livreur, invité) : nom libre, pas d'avantage en nature calculé. */
    beneficiaryName: text("beneficiary_name"),
    recipeId: uuid("recipe_id").references(() => recipes.id, { onDelete: "set null" }),
    dishLabel: text("dish_label").notNull(),
    portions: numeric("portions", { precision: 10, scale: 2 }).notNull().default("1"),
    pricing: text("pricing").notNull(),
    /** Coût matière d'une portion au dernier prix d'achat, à la saisie ; null = coût inconnu. */
    unitCost: numeric("unit_cost", { precision: 19, scale: 6 }),
    totalCost: money("total_cost"),
    amountPaid: money("amount_paid").notNull().default("0"),
    /** Valeur forfaitaire du repas en vigueur ce jour-là (paramètres de masse salariale) ; null = non renseignée. */
    mealValue: numeric("meal_value", { precision: 19, scale: 4 }),
    comment: text("comment"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("staff_meals_est_idx").on(t.organizationId, t.establishmentId, t.mealDate),
    index("staff_meals_emp_idx").on(t.employeeId, t.mealDate),
    check("staff_meals_pricing_ck", sql`${t.pricing} IN ('offert', 'cout', 'prix_libre')`),
    check("staff_meals_beneficiary_ck", sql`(${t.employeeId} IS NULL) <> (${t.beneficiaryName} IS NULL)`),
    check(
      "staff_meals_amounts_ck",
      sql`${t.portions} > 0 AND ${t.portions} <= 20 AND ${t.amountPaid} >= 0 AND (${t.pricing} <> 'offert' OR ${t.amountPaid} = 0)`,
    ),
    check("staff_meals_service_ck", sql`${t.service} IS NULL OR ${t.service} IN ('midi', 'soir')`),
  ],
);

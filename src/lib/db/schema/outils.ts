/**
 * Schéma de la base, outils : Outils et automatisations : mail, automatisations, intelligence, intégrations.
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
  numeric,
  date,
  jsonb,
  uniqueIndex,
  index,
  primaryKey,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { bytea, createdAt, money } from "./colonnes";
import { connectionStatusEnum } from "./commun";
import { businessDocuments, establishments, organizations, users } from "./socle";
import { suppliers } from "./achats";
import { pennylaneRecords } from "./finance";
import { maintenanceInvoices, maintenanceIssues } from "./haccp";

export const integrationConnections = pgTable(
  "integration_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    status: connectionStatusEnum("status").notNull().default("not_configured"),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastError: text("last_error"),
    /** Configuration non secrète uniquement. Les secrets vont dans un coffre (voir SECURITY.md). */
    publicConfig: jsonb("public_config").notNull().default({}),
    /** Identifiant saisi par le porteur (ex. mot de passe d'application Gmail), chiffré AES-256-GCM (secret-box). Jamais renvoyé à l'écran. */
    secretEnc: text("secret_enc"),
    /** Synchronisation automatique (planificateur interne) : désactivée par défaut, activée par la personne. */
    autoSync: boolean("auto_sync").notNull().default(false),
    /** Intervalle entre deux lectures automatiques, en heures (1 à 168). */
    syncIntervalHours: integer("sync_interval_hours").notNull().default(24),
    /** Prochaine lecture automatique prévue (null = aucune). Repoussée après une erreur (reprise progressive). */
    nextSyncAt: timestamp("next_sync_at", { withTimezone: true }),
    /** Échecs consécutifs de la lecture automatique (remis à 0 au premier succès). */
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("integration_conn_uq").on(t.organizationId, t.provider, t.establishmentId),
    check("integration_conn_interval_ck", sql`${t.syncIntervalHours} BETWEEN 1 AND 168`),
    check("integration_conn_failures_ck", sql`${t.consecutiveFailures} >= 0`),
  ],
);

/**
 * Historique des synchronisations d'un connecteur (ALTAIR Connect) : une ligne par lecture, manuelle ou automatique.
 * Ne contient que des compteurs et des messages d'erreur, jamais de donnée lue chez l'éditeur. Effacé à la déconnexion.
 */
export const integrationSyncRuns = pgTable(
  "integration_sync_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    /** manual = lancée par une personne ; auto = planificateur interne. */
    trigger: text("trigger").notNull(),
    /** success = tout lu ; partial = une partie lue ; error = rien lu. */
    outcome: text("outcome").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
    /** Nombre d'éléments lus par catégorie (ex. { supplier_invoice: 12 }). */
    counts: jsonb("counts").notNull().default({}),
    /** Erreurs par catégorie, en français (ex. { transaction: "Droit manquant" }). */
    errors: jsonb("errors").notNull().default({}),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    index("integration_sync_runs_idx").on(t.organizationId, t.provider, t.establishmentId, t.startedAt),
    check("integration_sync_runs_trigger_ck", sql`${t.trigger} IN ('manual', 'auto')`),
    check("integration_sync_runs_outcome_ck", sql`${t.outcome} IN ('success', 'partial', 'error')`),
  ],
);

/** Assistant IA (lot IA) : conversations d'une personne, en lecture seule sur les données qu'elle peut déjà consulter. */
export const aiConversations = pgTable(
  "ai_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_conversations_user_idx").on(t.organizationId, t.userId, t.updatedAt)],
);

/** Messages : question, réponse, outils de calcul utilisés (sources) et coût estimé en dollars (tarif public du modèle). */
export const aiMessages = pgTable(
  "ai_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => aiConversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    content: text("content").notNull(),
    tools: jsonb("tools").$type<{ name: string; input: unknown }[]>().notNull().default([]),
    model: text("model"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull().default("0"),
    createdAt: createdAt(),
  },
  (t) => [
    index("ai_messages_conv_idx").on(t.conversationId, t.createdAt),
    index("ai_messages_org_idx").on(t.organizationId, t.createdAt),
    check("ai_messages_role_ck", sql`${t.role} IN ('user', 'assistant')`),
  ],
);

/**
 * Idées, problèmes et questions envoyés depuis n'importe quel écran. Le contexte (page, module, rôle, version, navigateur)
 * est joint automatiquement. Statuts : recue → etude → prevue → en_cours → livree, ou pas_maintenant (avec raison).
 * Une idée fusionnée dans une autre (`merged_into_id`) disparaît du tableau ; ses votes passent sur l'idée gardée.
 * Les problèmes ne sont visibles que par leur auteur et la direction (les captures montrent souvent des chiffres).
 */
export const feedbackItems = pgTable(
  "feedback_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    module: text("module"),
    pagePath: text("page_path"),
    appVersion: text("app_version").notNull(),
    authorRole: text("author_role").notNull(),
    userAgent: text("user_agent"),
    screenshot: bytea("screenshot"),
    screenshotMime: text("screenshot_mime"),
    status: text("status").notNull().default("recue"),
    statusNote: text("status_note"),
    releaseVersion: text("release_version"),
    mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => feedbackItems.id, { onDelete: "set null" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id),
    firstResponseAt: timestamp("first_response_at", { withTimezone: true }),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }).notNull().defaultNow(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("feedback_items_number_uq").on(t.organizationId, t.number),
    index("feedback_items_org_idx").on(t.organizationId, t.status, t.createdAt),
    check("feedback_items_kind_ck", sql`${t.kind} IN ('idee', 'probleme', 'question')`),
    check(
      "feedback_items_status_ck",
      sql`${t.status} IN ('recue', 'etude', 'prevue', 'en_cours', 'livree', 'pas_maintenant')`,
    ),
  ],
);

/** Une voix par personne et par idée. */
export const feedbackVotes = pgTable(
  "feedback_votes",
  {
    feedbackId: uuid("feedback_id")
      .notNull()
      .references(() => feedbackItems.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.feedbackId, t.userId] })],
);

/** Fil d'une idée : commentaires, réponses officielles de la direction et changements de statut (historique). */
export const feedbackComments = pgTable(
  "feedback_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    feedbackId: uuid("feedback_id")
      .notNull()
      .references(() => feedbackItems.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind").notNull().default("commentaire"),
    body: text("body"),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    createdAt: createdAt(),
  },
  (t) => [
    index("feedback_comments_item_idx").on(t.feedbackId, t.createdAt),
    check("feedback_comments_kind_ck", sql`${t.kind} IN ('commentaire', 'reponse', 'statut', 'fusion')`),
    // ARC-16 (v0.622) : les états recopiés viennent de feedback_items.status (même liste que feedback_items_status_ck).
    check(
      "feedback_comments_from_status_ck",
      sql`${t.fromStatus} IS NULL OR ${t.fromStatus} IN ('recue', 'etude', 'prevue', 'en_cours', 'livree', 'pas_maintenant')`,
    ),
    check(
      "feedback_comments_to_status_ck",
      sql`${t.toStatus} IS NULL OR ${t.toStatus} IN ('recue', 'etude', 'prevue', 'en_cours', 'livree', 'pas_maintenant')`,
    ),
  ],
);

/** Micro-question après usage (« Cela vous a fait gagner du temps ? ») : une réponse par personne, par partie et par version. */
export const feedbackPulses = pgTable(
  "feedback_pulses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    module: text("module").notNull(),
    answer: text("answer").notNull(),
    comment: text("comment"),
    appVersion: text("app_version").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("feedback_pulses_once_uq").on(t.organizationId, t.userId, t.module, t.appVersion),
    index("feedback_pulses_org_idx").on(t.organizationId, t.module, t.createdAt),
    check("feedback_pulses_answer_ck", sql`${t.answer} IN ('oui', 'non')`),
  ],
);

/** Programme « Testeurs ALTAIR » : personnes volontaires pour essayer les nouveautés avant tout le monde et donner leur avis. */
export const feedbackTesters = pgTable(
  "feedback_testers",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId] })],
);

export const automationRules = pgTable(
  "automation_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** null = tous les établissements accessibles à chaque destinataire. */
    establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    trigger: text("trigger").notNull(),
    minSeverity: text("min_severity").notNull().default("warning"),
    /** Destinataires (membres de l'organisation) ; chacun ne reçoit que ce qu'il a le droit de voir. */
    recipientIds: jsonb("recipient_ids").$type<string[]>().notNull().default([]),
    byEmail: boolean("by_email").notNull().default(false),
    /** ALORS : notify (prévenir) ou préparer un brouillon (bon de commande, demande d'avoir, demande d'intervention). */
    action: text("action").notNull().default("notify"),
    /** Seuils de la règle (chaînes décimales, jamais de flottant ; minutes en entier). */
    params: jsonb("params")
      .$type<{ thresholdPct?: string; minAmountEur?: string; minutes?: number }>()
      .notNull()
      .default({}),
    enabled: boolean("enabled").notNull().default(true),
    /**
     * Éditeur avancé (v0.167) : conditions supplémentaires (jours de la semaine ISO, plage horaire de Paris, mot dans le titre),
     * délai (la situation doit durer ce nombre de minutes avant d'être signalée) et validation (une personne valide chaque
     * situation avant qu'elle parte aux destinataires).
     */
    conditions: jsonb("conditions")
      .$type<{ weekdays?: number[]; hourFrom?: string; hourTo?: string; keyword?: string }>()
      .notNull()
      .default({}),
    delayMinutes: integer("delay_minutes").notNull().default(0),
    approverId: uuid("approver_id").references(() => users.id, { onDelete: "set null" }),
    lastTriggeredAt: timestamp("last_triggered_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("automation_rules_org_idx").on(t.organizationId, t.enabled),
    check("automation_rules_severity_ck", sql`${t.minSeverity} IN ('warning', 'danger')`),
    check(
      "automation_rules_action_ck",
      sql`${t.action} IN ('notify', 'draft_purchase_order', 'draft_credit_request', 'draft_maintenance_request')`,
    ),
    check("automation_rules_delay_ck", sql`${t.delayMinutes} >= 0 AND ${t.delayMinutes} <= 10080`),
  ],
);

/**
 * Brouillons préparés par une automatisation (v0.88) : rien n'est créé dans les modules (commandes, avoirs, maintenance)
 * tant qu'une personne n'a pas validé ; la création se fait alors par le service existant, avec les droits de cette personne.
 */
export const automationDrafts = pgTable(
  "automation_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id")
      .notNull()
      .references(() => establishments.id, { onDelete: "cascade" }),
    ruleId: uuid("rule_id").references(() => automationRules.id, { onDelete: "set null" }),
    /** Copie du nom de la règle (gardée si la règle est supprimée). */
    ruleName: text("rule_name").notNull(),
    /** purchase_order, credit_request, maintenance_request */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    summary: text("summary"),
    /** Saisie préparée pour le service cible (montants en chaînes décimales, jamais de flottant). */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    sourceHref: text("source_href"),
    /** Créateur de la règle : ses droits ont servi à préparer le brouillon. */
    preparedFor: uuid("prepared_for")
      .notNull()
      .references(() => users.id),
    /** pending, validated, discarded, expired */
    status: text("status").notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    discardReason: text("discard_reason"),
    resultEntityType: text("result_entity_type"),
    resultEntityId: uuid("result_entity_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("automation_drafts_org_idx").on(t.organizationId, t.status, t.createdAt),
    index("automation_drafts_est_idx").on(t.organizationId, t.establishmentId, t.status),
    check("automation_drafts_kind_ck", sql`${t.kind} IN ('purchase_order', 'credit_request', 'maintenance_request')`),
    check("automation_drafts_status_ck", sql`${t.status} IN ('pending', 'validated', 'discarded', 'expired')`),
    check(
      "automation_drafts_validated_ck",
      sql`${t.status} <> 'validated' OR (${t.decidedBy} IS NOT NULL AND ${t.resultEntityType} IS NOT NULL)`,
    ),
    check("automation_drafts_discarded_ck", sql`${t.status} <> 'discarded' OR ${t.discardReason} IS NOT NULL`),
  ],
);

/** Occurrences déjà traitées par une règle qui prépare : la même occurrence ne donne jamais deux brouillons. */
export const automationOccurrences = pgTable(
  "automation_occurrences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => automationRules.id, { onDelete: "cascade" }),
    occurrenceKey: text("occurrence_key").notNull(),
    draftId: uuid("draft_id").references(() => automationDrafts.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("automation_occurrences_uq").on(t.ruleId, t.occurrenceKey),
    index("automation_occurrences_org_key_idx").on(t.organizationId, t.occurrenceKey),
  ],
);

/** Journal des déclenchements : une situation n'est signalée qu'une fois par jour, par règle et par personne. */
export const automationRuns = pgTable(
  "automation_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => automationRules.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    itemKey: text("item_key").notNull(),
    title: text("title").notNull(),
    href: text("href"),
    emailed: boolean("emailed").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("automation_runs_once_uq").on(t.ruleId, t.userId, t.day, t.itemKey),
    index("automation_runs_org_idx").on(t.organizationId, t.createdAt),
  ],
);

/** Arrêt d'urgence : tant qu'il est actif, aucune règle ne tourne. */
export const automationSettings = pgTable("automation_settings", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  paused: boolean("paused").notNull().default(false),
  pausedReason: text("paused_reason"),
  pausedBy: uuid("paused_by").references(() => users.id),
  pausedAt: timestamp("paused_at", { withTimezone: true }),
});

/**
 * Actions préparées par ALTAIR Intelligence (v0.100, niveau 2 « préparation avec validation humaine », §16).
 * Rien n'est envoyé ni modifié tant qu'une personne habilitée n'a pas validé ; le texte peut être corrigé avant.
 */
export const aiActions = pgTable(
  "ai_actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** negotiation_email, price_change (v0.101) */
    kind: text("kind").notNull(),
    /** Recommandation d'origine (ex. achats.hausse.<produit>) : une seule action en attente par recommandation. */
    sourceKey: text("source_key").notNull(),
    title: text("title").notNull(),
    /** Contenu préparé (destinataire, objet, texte, chiffres utilisés en chaînes décimales). */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    sourceHref: text("source_href"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    /** pending, sent (mis en file d'envoi Gmail), applied (appliqué dans ALTAIR), done_manual (traité hors ALTAIR), discarded */
    status: text("status").notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    discardReason: text("discard_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("ai_actions_org_idx").on(t.organizationId, t.status, t.createdAt),
    uniqueIndex("ai_actions_pending_uq")
      .on(t.organizationId, t.sourceKey)
      .where(sql`${t.status} = 'pending'`),
    check("ai_actions_kind_ck", sql`${t.kind} IN ('negotiation_email', 'price_change')`),
    check("ai_actions_status_ck", sql`${t.status} IN ('pending', 'sent', 'applied', 'done_manual', 'discarded')`),
    check("ai_actions_decided_ck", sql`${t.status} = 'pending' OR ${t.decidedAt} IS NOT NULL`),
    check("ai_actions_discarded_ck", sql`${t.status} <> 'discarded' OR ${t.discardReason} IS NOT NULL`),
  ],
);

/**
 * Recommandations ignorées (v0.117) : une recommandation écartée par une personne, avec sa raison, disparaît de la liste
 * jusqu'à `until` (date exclue), puis revient si les chiffres la justifient toujours. Rien n'est supprimé des données.
 */
export const aiRecoDismissals = pgTable(
  "ai_reco_dismissals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** Identifiant stable de la recommandation (ex. achats.hausse.<produit>, carte.prix.<clé>). */
    recoId: text("reco_id").notNull(),
    /** Titre au moment où elle a été ignorée (lisible même si la recommandation a disparu depuis). */
    title: text("title").notNull(),
    reason: text("reason").notNull(),
    until: date("until", { mode: "string" }).notNull(),
    dismissedBy: uuid("dismissed_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("ai_reco_dismissals_uq").on(t.organizationId, t.recoId),
    check("ai_reco_dismissals_reason_ck", sql`length(trim(${t.reason})) >= 3`),
  ],
);

/**
 * Boîte mail reliée (Gmail par OAuth, lecture seule ; Outlook à venir). Plusieurs boîtes par organisation.
 * Boîte d'un établissement (visible par ceux qui y ont accès) ou de toute l'organisation (établissement null :
 * visible seulement des personnes ayant accès à tous les établissements). Jetons chiffrés (secret-box), jamais affichés.
 * Déconnexion : la boîte et tout ce qui en a été lu sont effacés (cascade) ; les copies déjà classées ailleurs restent.
 */
export const mailAccounts = pgTable(
  "mail_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "cascade" }),
    /** gmail (outlook à venir). */
    provider: text("provider").notNull().default("gmail"),
    email: text("email").notNull(),
    /** connected, error (reliez à nouveau ou nouvel essai), disabled. */
    status: text("status").notNull().default("connected"),
    secretEnc: text("secret_enc"),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    /** Date (ms) du plus récent e-mail lu : la lecture suivante repart de là (avec une marge). */
    cursorMs: text("cursor_ms"),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    nextSyncAt: timestamp("next_sync_at", { withTimezone: true }),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    lastError: text("last_error"),
    connectedBy: uuid("connected_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("mail_accounts_email_uq").on(t.organizationId, t.provider, sql`lower(${t.email})`),
    check("mail_accounts_provider_ck", sql`${t.provider} IN ('gmail', 'outlook')`),
    check("mail_accounts_status_ck", sql`${t.status} IN ('connected', 'error', 'disabled')`),
    check("mail_accounts_failures_ck", sql`${t.consecutiveFailures} >= 0`),
  ],
);

/** E-mail reçu dans une boîte reliée (copie en lecture : rien n'est modifié ni supprimé dans Gmail). */
export const mailMessages = pgTable(
  "mail_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => mailAccounts.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    threadId: text("thread_id"),
    fromName: text("from_name"),
    fromEmail: text("from_email"),
    toText: text("to_text"),
    subject: text("subject"),
    snippet: text("snippet"),
    /** Texte de l'e-mail (partie texte, ou HTML réduit au texte), tronqué ; affiché comme du texte, jamais comme du HTML. */
    bodyText: text("body_text"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    /** facture, devis, attestation, reservation, commande, autre (règles fixes, mail/classify.ts). */
    category: text("category").notNull().default("autre"),
    attachmentCount: integer("attachment_count").notNull().default(0),
    /** Ouvert dans ALTAIR (pas dans Gmail). */
    readAt: timestamp("read_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("mail_messages_ext_uq").on(t.accountId, t.externalId),
    index("mail_messages_org_idx").on(t.organizationId, t.receivedAt),
    check(
      "mail_messages_category_ck",
      sql`${t.category} IN ('facture', 'devis', 'attestation', 'reservation', 'commande', 'autre')`,
    ),
  ],
);

/**
 * Pièce jointe gardée (PDF ou photo, 4,5 Mo au plus) d'un e-mail : facture, devis ou attestation détectés.
 * Montants lus dans le PDF (Factur-X ou texte, sans IA) ; à vérifier par une personne avant tout usage.
 */
export const mailDocuments = pgTable(
  "mail_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    messageId: uuid("message_id")
      .notNull()
      .references(() => mailMessages.id, { onDelete: "cascade" }),
    /** Établissement retenu (boîte de l'établissement, facture Pennylane rapprochée, ou choisi à la vérification). */
    establishmentId: uuid("establishment_id").references(() => establishments.id, { onDelete: "set null" }),
    partId: text("part_id").notNull(),
    fileName: text("file_name"),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    data: bytea("data").notNull(),
    sha256: text("sha256").notNull(),
    /** facture, devis, attestation, autre. */
    kind: text("kind").notNull(),
    extracted: jsonb("extracted"),
    supplierName: text("supplier_name"),
    siret: text("siret"),
    invoiceNumber: text("invoice_number"),
    invoiceDate: date("invoice_date", { mode: "string" }),
    amountHt: money("amount_ht"),
    amountTtc: money("amount_ttc"),
    /** a_verifier, verifiee, classee, ignoree. */
    status: text("status").notNull().default("a_verifier"),
    supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
    pennylaneRecordId: uuid("pennylane_record_id").references(() => pennylaneRecords.id, { onDelete: "set null" }),
    /** Panne en attente de facture proposée (même réparateur, devis validé). */
    suggestedIssueId: uuid("suggested_issue_id").references(() => maintenanceIssues.id, { onDelete: "set null" }),
    matchReason: text("match_reason"),
    businessDocumentId: uuid("business_document_id").references(() => businessDocuments.id, { onDelete: "set null" }),
    maintenanceInvoiceId: uuid("maintenance_invoice_id").references(() => maintenanceInvoices.id, {
      onDelete: "set null",
    }),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("mail_documents_part_uq").on(t.messageId, t.partId),
    index("mail_documents_org_idx").on(t.organizationId, t.status, t.createdAt),
    check("mail_documents_kind_ck", sql`${t.kind} IN ('facture', 'devis', 'attestation', 'autre')`),
    check("mail_documents_status_ck", sql`${t.status} IN ('a_verifier', 'verifiee', 'classee', 'ignoree')`),
    check("mail_documents_size_ck", sql`${t.size} <= 4718592`),
  ],
);

/**
 * Modèles de réponse automatique (v0.169) : pour une catégorie d'e-mail reçu (et un mot facultatif), ALTAIR prépare un
 * brouillon de réponse. Rien n'est envoyé sans clic « Envoyer » d'une personne (mail.manage).
 */
export const mailReplyTemplates = pgTable(
  "mail_reply_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: text("category").notNull(),
    keyword: text("keyword"),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [
    index("mail_reply_templates_org_idx").on(t.organizationId),
    check(
      "mail_reply_templates_category_ck",
      sql`${t.category} IN ('facture', 'devis', 'attestation', 'reservation', 'commande', 'autre')`,
    ),
  ],
);

/** Brouillons de réponse préparés (v0.169) : à valider, envoyés (par la boîte d'envoi d'ALTAIR) ou écartés. Un seul par e-mail reçu. */
export const mailReplyDrafts = pgTable(
  "mail_reply_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => mailAccounts.id, { onDelete: "cascade" }),
    messageId: uuid("message_id")
      .notNull()
      .references(() => mailMessages.id, { onDelete: "cascade" }),
    templateId: uuid("template_id").references(() => mailReplyTemplates.id, { onDelete: "set null" }),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    status: text("status").notNull().default("a_valider"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    outboxId: uuid("outbox_id"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("mail_reply_drafts_message_uq").on(t.messageId),
    index("mail_reply_drafts_org_idx").on(t.organizationId, t.status, t.createdAt),
    check("mail_reply_drafts_status_ck", sql`${t.status} IN ('a_valider', 'envoye', 'ecarte')`),
  ],
);

/** Première détection d'une situation par une règle avec délai (v0.167) : signalée seulement si elle dure encore après le délai. */
export const automationPending = pgTable(
  "automation_pending",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => automationRules.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    itemKey: text("item_key").notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ruleId, t.userId, t.itemKey] }),
    index("automation_pending_org_idx").on(t.organizationId),
  ],
);

/**
 * Situations à valider avant envoi (v0.167) : une règle avec « validation » les dépose ici pour la personne chargée de valider ;
 * une fois validée, chaque destinataire est prévenu (avec ses propres droits). Refus : motif obligatoire. Jamais supprimées.
 */
export const automationApprovals = pgTable(
  "automation_approvals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => automationRules.id, { onDelete: "cascade" }),
    approverId: uuid("approver_id")
      .notNull()
      .references(() => users.id),
    day: date("day", { mode: "string" }).notNull(),
    itemKey: text("item_key").notNull(),
    title: text("title").notNull(),
    detail: text("detail"),
    href: text("href"),
    status: text("status").notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    reason: text("reason"),
    delivered: integer("delivered").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("automation_approvals_once_uq").on(t.ruleId, t.day, t.itemKey),
    index("automation_approvals_org_idx").on(t.organizationId, t.status, t.createdAt),
    check("automation_approvals_status_ck", sql`${t.status} IN ('pending', 'approved', 'rejected')`),
    check("automation_approvals_reason_ck", sql`${t.status} <> 'rejected' OR ${t.reason} IS NOT NULL`),
  ],
);

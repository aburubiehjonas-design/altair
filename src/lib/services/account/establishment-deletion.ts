/**
 * Suppression définitive d'un établissement (Administration : propriétaire avec accès complet, ou super-administrateur de la plateforme dans son organisation ; voir structure-deletion-rights.ts).
 *
 * - Le dernier établissement de l'organisation peut être supprimé (v0.156, demande du porteur) : le compte reste, sans
 *   établissement, et l'accueil propose d'en créer un. L'écran de confirmation le signale (isLast).
 * - Confirmation forte : le nom exact de l'établissement doit être retapé.
 * - Tout ce qui dépend de l'établissement est effacé dans UNE transaction. Les dépendances sont lues dans le catalogue
 *   PostgreSQL (clés étrangères) : une table ajoutée plus tard est donc prise en compte sans modifier ce fichier.
 *   Les gardes « ajout seul » (HACCP, pertes, inventaires validés…) sont levées pour cette seule transaction et pour les seules
 *   lignes de cet établissement (migrations 0059 et 0077, réglage altair.purge_establishment). Le journal d'audit n'est jamais effacé.
 * - Le parcours travaille sur un PÉRIMÈTRE d'établissements : la suppression d'une société (company-deletion.ts) part de la
 *   société et efface tous ses établissements d'un coup avec le même code (previewScope / purgeScope).
 * - Fichiers : ALTAIR garde les photos et documents dans la base (colonnes bytea), pas sur le disque. Effacer les lignes
 *   efface donc aussi les fichiers ; il n'y a rien à supprimer ailleurs.
 * - Si une donnée d'un AUTRE établissement dépend d'une donnée à effacer, le lien est retiré quand il est facultatif ;
 *   sinon la suppression est refusée (rien n'est effacé).
 * - Les comptes utilisateurs restent ; seuls leurs accès à cet établissement disparaissent.
 */
import { assertNoSubscription, refreshAfterDeletion, subscriptionBlock } from "@/lib/services/billing/accounts";
import { memeNom } from "@/lib/platform/texte";
import { and, eq, inArray, notExists, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { forgetTabletPeople } from "@/lib/services/account/tablet-people";
import {
  dropWaitingMails,
  membersOf,
  stillExpected,
  tellMembersGone,
  type NotTold,
} from "@/lib/services/account/establishment-deletion-suites";
import { noticeOwners } from "@/lib/services/account/owner-notices";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { allFor, mapLimit } from "@/lib/db/concurrency";
import { assertRecentExport } from "@/lib/services/account/export-archive-gate";
import { archiveHaccpBeforePurge } from "@/lib/services/haccp/haccp-archive";
import { assertCanDeleteStructure, fullScope } from "@/lib/services/account/structure-deletion-rights";
import { DomainError, type DomainErrorOptions } from "@/lib/errors";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type Conn = DB | Tx;

export class EstablishmentDeletionError extends DomainError {
  constructor(message: string, options?: DomainErrorOptions) {
    super(message, options);
    this.name = "EstablishmentDeletionError";
  }
}

/**
 * Libellés lisibles, regroupés par thème : écran de confirmation, journal et noms des fichiers de l'archive complète.
 * Toute table qui porte `organization_id` est décrite ici (C07-062, tests/integration/tables-nommees.test.ts).
 */
const GROUPS: { key: string; label: string; tables: Record<string, string> }[] = [
  {
    key: "structure",
    label: "Sociétés et participations",
    tables: {
      companies: "société",
      company_holdings: "participations entre sociétés",
      establishments: "établissements",
      establishment_group_establishments: "restaurants des groupes",
      establishment_fee_rules: "commissions des plateformes et redevances",
    },
  },
  {
    key: "sales",
    label: "Ventes",
    tables: {
      sales_import_batches: "imports de ventes (caisse)",
      sales_entries: "lignes de ventes",
      sales_payments: "paiements de tickets",
      sales_service_periods: "horaires de service",
      monthly_budgets: "budgets mensuels",
      sales_families: "familles de ventes",
      sales_family_rules: "règles de classement des ventes",
      sales_import_profiles: "modèles d'import de caisse",
      sales_month_history: "ventes mensuelles des années passées",
      sales_product_recipes: "plats de la caisse reliés aux fiches techniques",
      sales_product_recipe_history: "historique des plats reliés aux fiches techniques",
      sales_server_links: "serveurs de la caisse reliés aux salariés",
      forecast_events: "événements de prévision",
    },
  },
  {
    key: "purchases",
    label: "Achats et factures",
    tables: {
      purchase_invoices: "factures d'achat",
      purchase_invoice_lines: "lignes de factures",
      purchase_orders: "bons de commande",
      purchase_order_lines: "lignes de commandes",
      credit_requests: "demandes d'avoir",
      credit_request_lines: "lignes d'avoir",
      credit_request_photos: "photos d'avoir",
      expense_entries: "charges saisies",
      suppliers: "fournisseurs",
      supplier_customer_refs: "numéros de client chez les fournisseurs",
      supplier_logos: "logos des fournisseurs",
      supplier_offers: "articles proposés par les fournisseurs",
      supplier_offer_prices: "prix des fournisseurs",
      supplier_payment_notices: "avis de paiement aux fournisseurs",
      supplier_payment_notice_settings: "réglages des avis de paiement",
      purchase_items: "produits achetés",
      purchase_families: "familles de produits",
      purchase_budgets: "budgets d'achat",
      purchase_carts: "paniers en cours",
      purchase_order_groups: "commandes groupées",
      purchasing_weekly_digests: "résumés d'achat de la semaine",
      order_templates: "commandes types",
      order_template_lines: "lignes des commandes types",
      catalog_price_changes: "changements de prix du catalogue",
      price_list_inboxes: "adresses de réception des tarifs",
      price_list_mail_results: "tarifs reçus par e-mail",
      price_requests: "demandes de prix",
      price_request_lines: "lignes des demandes de prix",
      price_request_offers: "réponses aux demandes de prix",
      price_request_suppliers: "fournisseurs consultés",
      credit_request_receipts: "avoirs reçus",
      delivery_note_scans: "bons de livraison photographiés",
      invoice_label_links: "libellés de facture reliés aux produits",
      platform_offer_account_prices: "prix du catalogue commun pour ce compte",
      platform_offer_assignments: "articles du catalogue commun attribués",
      platform_offer_hidden: "articles du catalogue commun masqués",
      platform_supplier_assignments: "fournisseurs du catalogue commun attribués",
      platform_supplier_hidden: "fournisseurs du catalogue commun masqués",
    },
  },
  {
    key: "team",
    label: "Équipe et paie",
    tables: {
      employees: "salariés",
      employee_contracts: "contrats",
      employee_files: "documents des salariés",
      shifts: "créneaux de planning",
      shift_templates: "shifts prédéfinis",
      planning_weeks: "semaines de planning",
      planning_day_notes: "notes du planning",
      planning_absences: "absences au planning",
      absence_requests: "demandes d'absence",
      clock_events: "pointages",
      clock_pins: "codes de pointage",
      signature_requests: "demandes de signature",
      payroll_parameters: "paramètres de masse salariale",
      job_openings: "postes à pourvoir",
      candidates: "candidats",
      onboarding_items: "étapes d'intégration",
      employee_trainings: "formations des salariés",
      employee_reviews: "entretiens",
      employee_skills: "compétences évaluées",
      staff_meals: "repas du personnel",
      clock_event_photos: "photos de pointage",
      clock_event_signatures: "signatures de pointage",
      clock_qr_settings: "réglages du pointage par QR code",
      employee_availabilities: "disponibilités",
      employee_health_coverages: "mutuelles des salariés",
      employee_signatures: "signatures des salariés",
      employee_transport_allowances: "indemnités de transport",
      employee_transport_passes: "titres de transport",
      employee_transport_requests: "demandes de remboursement de transport",
      employer_signatures: "signatures de l'employeur",
      establishment_contract_trames: "trames de contrat",
      job_sheets: "fiches de poste",
      skills: "compétences",
      leave_settings: "réglages des congés",
      leave_adjustments: "corrections des compteurs de congés",
      hour_bank_adjustments: "corrections du compteur d'heures",
      payroll_bonuses: "primes",
      payroll_deductions: "retenues sur salaire",
      payroll_month_closings: "mois de paie clôturés",
      payslip_batches: "lots de bulletins de paie",
      planning_day_budgets: "budgets du planning par jour",
      planning_notices: "plannings envoyés",
      planning_rest_prefills: "repos préremplis",
      planning_signature_requests: "demandes de signature du planning",
      planning_signatures: "plannings signés",
    },
  },
  {
    key: "haccp",
    label: "Hygiène (HACCP)",
    tables: {
      equipment: "équipements",
      temperature_readings: "relevés de température",
      reception_controls: "contrôles à réception",
      reception_control_lines: "lignes de contrôle à réception",
      cleaning_zones: "zones de nettoyage",
      cleaning_tasks: "tâches de nettoyage",
      cleaning_records: "nettoyages enregistrés",
      cleaning_record_photos: "photos des nettoyages",
      checklist_templates: "modèles de checklist",
      checklist_runs: "checklists remplies",
      checklist_run_photos: "photos de preuve des checklists",
      oil_checks: "contrôles des huiles",
      trace_labels: "étiquettes de traçabilité",
      trace_label_photos: "photos des étiquettes de traçabilité",
      trace_label_outcomes: "produits entamés notés finis ou jetés",
      kitchen_labels: "étiquettes cuisine imprimées",
      product_temperatures: "refroidissements et remises en température",
      product_temperature_points: "mesures intermédiaires des refroidissements",
      cooling_methods: "méthodes de refroidissement",
      temperature_sensors: "sondes de température",
      haccp_corrective_actions: "actions correctives HACCP",
      haccp_thermometers: "thermomètres",
      thermometer_checks: "vérifications des thermomètres",
      equipment_threshold_changes: "changements de plage des équipements",
      haccp_pms_versions: "versions validées du plan de maîtrise sanitaire",
      haccp_import_batches: "fichiers d'historique HACCP importés",
      haccp_imported_records: "enregistrements HACCP importés",
      reception_control_photos: "photos des contrôles à réception",
      haccp_day_settings: "heures et jours des contrôles HACCP",
      haccp_establishment_archives: "archives HACCP d'établissements supprimés",
      haccp_late_alerts: "alertes de contrôles en retard",
      haccp_pms_profiles: "plan de maîtrise sanitaire",
      haccp_sealed_exports: "dossiers HACCP scellés",
      haccp_sealed_archives: "empreintes des dossiers scellés d'établissements supprimés",
      hygiene_rule_signatures: "règles d'hygiène signées",
      lab_contracts: "contrats de laboratoire",
      lab_documents: "rapports de laboratoire",
      lab_visits: "passages du laboratoire",
      pest_control_contracts: "contrats de lutte contre les nuisibles",
      pest_control_documents: "documents de lutte contre les nuisibles",
      pest_control_visits: "passages de lutte contre les nuisibles",
    },
  },
  {
    key: "documents",
    label: "Documents commerciaux",
    tables: {
      business_documents: "documents (factures clients, bons…)",
      business_document_versions: "fichiers remplacés des documents",
      quotes: "devis",
      media_assets: "photothèque",
      sales_guides: "étapes de vente",
      sales_quizzes: "questionnaires de vente",
      sales_quiz_answers: "réponses aux questionnaires de vente",
      objective_sendings: "envois des objectifs",
    },
  },
  {
    key: "stock",
    label: "Stock",
    tables: {
      inventories: "inventaires",
      inventory_lines: "lignes d'inventaire",
      item_stock_settings: "réglages de stock",
      stock_losses: "pertes",
      stock_rotation_settings: "réglages de rotation",
      stock_transfers: "transferts de stock",
      stock_transfer_lines: "lignes de transfert",
      purchase_control_settings: "seuils d'achat",
      stock_expiry_lots: "lots et dates limites",
      express_counts: "inventaires express",
    },
  },
  {
    key: "bank",
    label: "Banque et comptabilité",
    tables: {
      bank_accounts: "comptes bancaires",
      bank_imports: "imports bancaires",
      bank_transactions: "opérations bancaires",
      cash_plan_items: "lignes de prévision de trésorerie",
      pennylane_records: "pièces lues dans Pennylane",
      treasury_settings: "réglages de trésorerie (TVA, seuil)",
      integration_connections: "connexions (Pennylane, fiche Google…)",
      bank_rules: "règles de classement bancaire",
      fixed_assets: "immobilisations",
      period_closes: "mois clôturés",
      pennylane_category_mappings: "catégories Pennylane reliées",
      pennylane_category_spreads: "charges Pennylane étalées",
      pennylane_item_prices: "prix lus dans les factures Pennylane",
      pennylane_match_decisions: "rapprochements Pennylane décidés",
      integration_sync_runs: "lectures des connexions",
      ad_budgets: "budgets publicitaires",
      ad_spend_days: "dépenses publicitaires par jour",
    },
  },
  {
    key: "customers",
    label: "Salle, réservations et clients",
    tables: {
      floor_rooms: "salles",
      floor_items: "tables et éléments du plan",
      reservations: "réservations",
      reservation_tables: "tables réservées",
      reservation_services: "services de réservation",
      reservation_exceptions: "fermetures et exceptions",
      reservation_settings: "réglages de réservation",
      reviews: "avis clients",
      reputation_settings: "réglages des avis",
      reputation_policies: "règles de réponse aux avis",
      review_autopublish: "réglages de publication automatique sur Google",
      review_publications: "réponses publiées ou prévues sur Google",
      google_post_settings: "réglages des actualités Google",
      google_posts: "actualités Google prévues ou publiées",
      google_listing_photos: "photos envoyées sur la fiche Google",
      leads: "contacts commerciaux",
      lead_activities: "suivis commerciaux",
      marketing_campaigns: "campagnes",
      campaign_recipients: "destinataires de campagnes",
      loyalty_programs: "programmes de fidélité",
      loyalty_events: "mouvements de fidélité",
      set_menus: "menus prédéfinis",
      seo_profiles: "fiches de référencement",
      seo_listings: "suivi des annuaires",
      customers: "clients",
      reservation_waitlist: "liste d'attente",
      group_bookings: "réservations de groupe",
      group_booking_changes: "modifications des réservations de groupe",
      partner_booking_imports: "réservations reçues des partenaires",
      booking_channels: "canaux de réservation",
      booking_button_clicks: "clics sur le bouton de réservation",
      loyalty_cards: "cartes de fidélité",
      loyalty_wallet_registrations: "cartes de fidélité sur téléphone",
      review_platforms: "plateformes d'avis",
      review_platform_ratings: "notes sur les plateformes d'avis",
      review_qr_scans: "QR code d'avis scannés",
      group_campaigns: "campagnes communes du groupe",
      group_campaign_sites: "restaurants des campagnes communes",
    },
  },
  {
    key: "studio",
    label: "Studio et réseaux sociaux",
    tables: {
      studio_brands: "charte graphique",
      studio_visuals: "visuels",
      social_settings: "réglages des réseaux sociaux",
      social_posts: "publications Instagram et Facebook",
      xiaohongshu_profiles: "compte et réglages Xiaohongshu",
      xiaohongshu_posts: "publications Xiaohongshu",
      social_videos: "vidéos",
      social_video_parts: "morceaux de vidéos en cours d'envoi",
      marketing_files: "fichiers marketing",
      whatsapp_settings: "réglages WhatsApp",
      whatsapp_sends: "envois WhatsApp",
    },
  },
  {
    key: "compliance",
    label: "Conformité",
    tables: {
      establishment_regulatory_profiles: "profil réglementaire",
      compliance_items: "suivi des obligations",
      privacy_requests: "demandes RGPD de l'établissement",
      register_entries: "lignes du registre de sécurité et des analyses",
      safety_devices: "moyens de secours",
      accident_records: "accidents bénins",
      duerp_units: "unités de travail du DUERP",
      duerp_risks: "risques du DUERP",
      duerp_versions: "versions publiées du DUERP",
      posting_records: "affichages",
      inspection_shares: "liens temporaires pour le contrôleur",
      directory_contacts: "annuaire",
      retention_holds: "fiches gardées au-delà de leur durée",
      retention_states: "suivi des durées de conservation",
    },
  },
  {
    key: "tasks",
    label: "Tâches, service et maintenance",
    tables: {
      task_definitions: "tâches",
      task_completions: "tâches faites",
      maintenance_issues: "pannes signalées",
      maintenance_interventions: "interventions",
      maintenance_quotes: "devis de réparation",
      maintenance_invoices: "factures de réparation et d'entretien",
      incidents: "incidents",
    },
  },
  {
    key: "recipes",
    label: "Fiches techniques",
    tables: {
      recipes: "fiches techniques",
      recipe_lines: "ingrédients des fiches techniques",
      recipe_versions: "versions des fiches techniques",
      recipe_categories: "catégories de fiches techniques",
      dish_quality_checks: "contrôles qualité des plats",
      allergen_pages: "pages publiques des allergènes",
    },
  },
  {
    key: "mail",
    label: "E-mails, notifications et automatisations",
    tables: {
      mail_accounts: "boîtes e-mail reliées",
      mail_messages: "e-mails lus",
      mail_documents: "pièces jointes lues",
      email_outbox: "e-mails envoyés",
      email_attachments: "pièces jointes envoyées",
      notifications: "notifications",
      notification_deliveries: "envois des notifications",
      notification_preferences: "préférences de notification",
      notification_templates: "modèles de notification",
      automation_rules: "automatisations",
      automation_settings: "réglages des automatisations",
      automation_runs: "exécutions des automatisations",
      automation_occurrences: "déclenchements des automatisations",
      automation_pending: "automatisations en attente",
      automation_approvals: "accords donnés aux automatisations",
      automation_drafts: "brouillons préparés",
      report_schedules: "rapports programmés",
    },
  },
  {
    key: "account",
    label: "Compte, accès et journal",
    tables: {
      memberships: "accès des membres",
      membership_establishments: "restaurants des membres",
      account_invites: "invitations",
      sessions: "connexions ouvertes",
      push_subscriptions: "téléphones inscrits aux alertes",
      tablet_devices: "tablettes",
      audit_log: "journal",
      audit_chain_checks: "contrôles du journal",
      sensitive_views: "consultations de données sensibles",
      file_downloads: "téléchargements",
      dashboard_layouts: "disposition des accueils",
      onboarding_steps: "étapes de mise en place",
      ai_conversations: "conversations avec IA.LTAIR",
      ai_messages: "messages avec IA.LTAIR",
      feedback_items: "demandes envoyées à ALTAIR",
      feedback_comments: "réponses aux demandes",
      feedback_pulses: "avis donnés sur ALTAIR",
      feedback_testers: "testeurs",
      envois_uniques: "formulaires déjà envoyés",
      change_marks: "témoins de modification",
      billing_accounts: "offre et période gratuite ALTAIR",
      billing_subscriptions: "abonnements à ALTAIR",
      billing_mandates: "mandats de prélèvement ALTAIR",
      billing_invoices: "factures ALTAIR",
    },
  },
];
const TABLE_GROUP = new Map(
  GROUPS.flatMap((g) => Object.entries(g.tables).map(([t, label]) => [t, { group: g.key, label }] as const)),
);
const GROUP_LABEL = new Map(GROUPS.map((g) => [g.key, g.label]));
/** Libellé lisible d'une table et de son thème (export complet, AUTONOMIE-001) ; null si la table n'est pas décrite ici. */
export function tableLabel(table: string): { group: string; label: string } | null {
  const m = TABLE_GROUP.get(table);
  return m ? { group: GROUP_LABEL.get(m.group)!, label: m.label } : null;
}
/** Hors résumé : la fiche de l'établissement (évidente) et les accès des membres (comptés à part). */
/** Clé de la ligne qui regroupe les tables sans libellé dans le résumé. */
export const OTHER_ITEM = "autres";
export const INTERNAL = new Set(["establishments", "membership_establishments"]);

export interface DeletionGroup {
  key: string;
  label: string;
  total: number;
  items: { table: string; label: string; count: number }[];
}
export interface DeletionPreview {
  establishment: { id: string; name: string };
  isLast: boolean;
  groups: DeletionGroup[];
  total: number;
  accessesRemoved: number;
  blockers: string[];
  /** Abonnement en cours : dit avant l'archive et le mot de passe, pas après (C07-117). */
  subscription: string | null;
  /** Clients attendus et livraisons commandées : la suppression ne les prévient pas (C16-329). */
  notTold: NotTold;
}

interface Fk {
  child: string;
  col: string;
  parent: string;
  pcol: string;
  action: string;
  nullable: boolean;
}

const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;

async function loadGraph(dbx: Conn) {
  const [links, columns] = await allFor(dbx, [
    () =>
      dbx.execute(sql`
    SELECT cc.relname AS child, a.attname AS col, pc.relname AS parent, pa.attname AS pcol, c.confdeltype::text AS action, NOT a.attnotnull AS nullable
    FROM pg_constraint c
    JOIN pg_class cc ON cc.oid = c.conrelid JOIN pg_class pc ON pc.oid = c.confrelid
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace AND array_length(c.conkey, 1) = 1
    ORDER BY 1, 2`),
    () =>
      dbx.execute(
        sql`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'establishment_id'`,
      ),
  ]);
  const fks = links.rows as unknown as Fk[];
  const withEst = new Set((columns.rows as { table_name: string }[]).map((r) => r.table_name));
  return { fks, withEst };
}

/** Point de départ du parcours : l'établissement lui-même, ou la société qui porte les établissements du périmètre. */
export interface PurgeRoot {
  table: "establishments" | "companies";
  id: string;
  organizationId: string;
}

/** Blocage que la personne peut lever elle-même : annuler les transferts (lien vers Stocks › Transferts à l'écran). */
const TRANSFER_BLOCKER = "transferts de stock avec un autre établissement";
export const isTransferBlocker = (b: string) => b.startsWith(TRANSFER_BLOCKER);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Tableau SQL d'UUID validés (`ARRAY[...]::uuid[]`, éventuellement vide : société sans établissement). */
const uuidArray = (ids: string[]) => {
  if (ids.some((id) => !UUID.test(id)))
    throw new EstablishmentDeletionError("Identifiant invalide : rien n'a été effacé.");
  return `ARRAY[${ids.map((id) => `'${id}'`).join(", ")}]::uuid[]`;
};

const outsideBlocker = (table: string, n: number) =>
  `${TABLE_GROUP.get(table)?.label ?? table} d'un autre établissement (${n})`;

/** Compte plusieurs lots de lignes, 25 par requête, trois requêtes à la fois (une seule dans une transaction). */
async function countTogether(dbx: Conn, parts: { table: string; where: string }[]): Promise<number[]> {
  const packs = Array.from({ length: Math.ceil(parts.length / 25) }, (_, i) => parts.slice(i * 25, (i + 1) * 25));
  const counted = await mapLimit(dbx, packs, 3, async (pack) => {
    const selects = pack.map(
      ({ table, where }, k) => `SELECT ${k} AS i, count(*)::int AS n FROM ${q(table)} WHERE ${where}`,
    );
    const r = await dbx.execute<{ i: number; n: number }>(sql.raw(selects.join(" UNION ALL ")));
    const n = new Map(r.rows.map((row) => [row.i, row.n]));
    return pack.map((_, k) => n.get(k) ?? 0);
  });
  return counted.flat();
}

/**
 * Parcourt les données qui dépendent de la racine (établissement ou société), des plus profondes aux plus proches.
 * `scope` = les établissements effacés ensemble (un seul pour un établissement, tous ceux de la société sinon).
 * mode « count » : ne fait que compter. mode « delete » : efface (enfants d'abord), et retire les liens facultatifs
 * depuis les établissements hors du périmètre. Les identifiants sont des UUID lus en base (jamais du texte saisi).
 */
async function walk(dbx: Conn, root: PurgeRoot, scope: string[], mode: "count" | "delete") {
  const { fks, withEst } = await loadGraph(dbx);
  const counts = new Map<string, number>();
  const seen = new Map<string, string[]>(); // mode « count » : une ligne atteinte par deux chemins n'est comptée qu'une fois
  const blockers: string[] = [];
  const outside: { table: string; where: string }[] = []; // mode « count » : lignes d'autres établissements, comptées ensemble
  const arr = uuidArray(scope);
  const inScope = `= ANY (${arr})`;
  const rootWhere = `id = ANY (${uuidArray([root.id])}) AND organization_id = ANY (${uuidArray([root.organizationId])})`;
  const count = async (table: string, where: string) =>
    Number(
      (
        (await dbx.execute(sql.raw(`SELECT count(*)::int AS n FROM ${q(table)} WHERE ${where}`))).rows[0] as {
          n: number;
        }
      ).n,
    );

  async function visit(table: string, where: string, path: string[]) {
    for (const fk of fks) {
      // « SET NULL » : PostgreSQL retire le lien lui-même. Auto-référence : effacée dans la même instruction que la table.
      if (
        fk.parent !== table ||
        fk.child === table ||
        path.includes(fk.child) ||
        fk.action === "n" ||
        fk.action === "d"
      )
        continue;
      const refs = `${q(fk.col)} IN (SELECT ${q(fk.pcol)} FROM ${q(table)} WHERE ${where})`;
      let childWhere = refs;
      if (fk.col !== "establishment_id" && withEst.has(fk.child)) {
        childWhere = `${refs} AND establishment_id ${inScope}`;
        const others = `${refs} AND establishment_id <> ALL (${arr})`;
        // Aperçu : un lien facultatif ne bloque rien, inutile de le compter ; les autres sont comptés à la fin, par paquets.
        if (mode === "count") {
          if (!fk.nullable) outside.push({ table: fk.child, where: others });
        } else {
          const n = await count(fk.child, others);
          if (n > 0 && fk.nullable)
            await dbx.execute(sql.raw(`UPDATE ${q(fk.child)} SET ${q(fk.col)} = NULL WHERE ${others}`));
          else if (n > 0) blockers.push(outsideBlocker(fk.child, n));
        }
      }
      await visit(fk.child, childWhere, [...path, fk.child]);
    }
    if (mode === "count") seen.set(table, [...(seen.get(table) ?? []), where]);
    else {
      const r = await dbx.execute(sql.raw(`DELETE FROM ${q(table)} WHERE ${where}`));
      counts.set(table, (counts.get(table) ?? 0) + (r.rowCount ?? 0));
    }
  }
  // Transferts de stock (FIN-STOCK-008) : si l'autre établissement reste en place, son stock en dépend → bloquant.
  // Un transfert entre deux établissements effacés ensemble (même société) est simplement effacé. Un transfert annulé ne
  // compte dans aucun stock : il part aussi (audit 360° C07-004, avant : suppression impossible pour toujours).
  const transfers = await count("stock_transfers", `${crossTransfers(arr)} AND cancelled_at IS NULL`);
  if (transfers > 0) {
    blockers.push(`${TRANSFER_BLOCKER} (${transfers})`);
    if (mode === "delete") return { counts, blockers };
  }
  await visit(root.table, rootWhere, [root.table]);
  // Audit vitesse du 23/12/2026 : les tables sont comptées par paquets dans une même requête (avant : une requête par table).
  const tables = [...seen].map(([table, wheres]) => ({ table, where: wheres.map((w) => `(${w})`).join(" OR ") }));
  const n = await countTogether(dbx, [...tables, ...outside]);
  tables.forEach((t, i) => counts.set(t.table, n[i]!));
  outside.forEach((t, i) => {
    const others = n[tables.length + i]!;
    if (others > 0) blockers.push(outsideBlocker(t.table, others));
  });
  return { counts, blockers };
}

/** Transferts de stock entre un établissement du périmètre et un autre qui reste. */
const crossTransfers = (arr: string) =>
  `(from_establishment_id = ANY (${arr})) <> (to_establishment_id = ANY (${arr}))`;

/**
 * Efface les transferts ANNULÉS avec un établissement qui reste (leur création et leur annulation sont au journal). La garde
 * « transfert figé » demande les deux établissements : elle est ouverte pour ces seules lignes, puis refermée.
 */
async function purgeCancelledTransfers(tx: Tx, scope: string[]): Promise<number> {
  const where = `${crossTransfers(uuidArray(scope))} AND cancelled_at IS NOT NULL`;
  const rows = (
    await tx.execute(
      sql.raw(`SELECT id, from_establishment_id AS a, to_establishment_id AS b FROM stock_transfers WHERE ${where}`),
    )
  ).rows as { id: string; a: string; b: string }[];
  if (!rows.length) return 0;
  const ids = [...new Set(rows.flatMap((r) => [r.a, r.b]))];
  await tx.execute(sql`SELECT set_config('altair.purge_establishment', ${ids.join(",")}, true)`);
  await tx.execute(sql.raw(`DELETE FROM stock_transfers WHERE id = ANY (${uuidArray(rows.map((r) => r.id))})`));
  return rows.length;
}

/** Ce qui serait effacé pour ce périmètre (aucune modification). */
export async function previewScope(dbx: Conn, root: PurgeRoot, scope: string[], internal: Set<string> = INTERNAL) {
  const { counts, blockers } = await walk(dbx, root, scope, "count");
  return { counts, blockers, ...summarize(counts, internal) };
}

/**
 * Efface le périmètre, À APPELER DANS UNE TRANSACTION (la garde « ajout seul » n'est levée que pour ces établissements
 * et cette transaction). En cas de blocage, rien n'est effacé et `blockers` n'est pas vide : l'appelant doit annuler.
 */
export async function purgeScope(tx: Tx, root: PurgeRoot, scope: string[]) {
  uuidArray(scope);
  const cancelled = await purgeCancelledTransfers(tx, scope);
  await tx.execute(sql`SELECT set_config('altair.purge_establishment', ${scope.join(",")}, true)`);
  // Prénoms des salariés sur les comptes de ces tablettes : ils restaient après l'effacement du restaurant (C14-130).
  const devices = await tx
    .select({ id: schema.tabletDevices.id })
    .from(schema.tabletDevices)
    .where(inArray(schema.tabletDevices.establishmentId, scope));
  await forgetTabletPeople(tx, root.organizationId, { deviceIds: devices.map((d) => d.id) });
  const { counts, blockers } = await walk(tx, root, scope, "delete");
  // Mentions employeur du restaurant (URSSAF, santé au travail) : rangées dans la fiche de la société, hors des liens de la base (C07-112).
  for (const id of scope)
    await tx.execute(sql`UPDATE companies SET hr_settings = hr_settings #- ARRAY['restaurants', ${id}::text]
      WHERE organization_id = ${root.organizationId} AND hr_settings -> 'restaurants' ? ${id}::text`);
  if (cancelled) counts.set("stock_transfers", (counts.get("stock_transfers") ?? 0) + cancelled);
  await tx.execute(sql`SELECT set_config('altair.purge_establishment', '', true)`);
  return { counts, blockers };
}

/**
 * Gérants de groupe (Admin ALTAIR) dont le dernier établissement ici vient d'être effacé : leur accès est retiré (C14-050).
 * Il restait ouvert sur le compte, sans établissement, et le propriétaire ne pouvait pas le retirer lui-même (`viaGroup`).
 * À appeler dans la transaction de la suppression, après `purgeScope`.
 */
export async function closeEmptyGroupAccess(tx: Tx, ctx: AccessContext) {
  const M = schema.memberships,
    ME = schema.membershipEstablishments,
    S = schema.sessions;
  const gone = await tx
    .delete(M)
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        eq(M.viaGroup, true),
        eq(M.allEstablishments, false),
        notExists(tx.select({ id: ME.membershipId }).from(ME).where(eq(ME.membershipId, M.id))),
      ),
    )
    .returning({ id: M.id, userId: M.userId });
  for (const m of gone) {
    await tx.delete(S).where(and(eq(S.userId, m.userId), eq(S.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      // Geste du restaurant, pas de l'administration ALTAIR : son propre journal, pas « platform. ».
      action: "member.remove",
      entityType: "membership",
      entityId: m.id,
      before: { userId: m.userId },
    });
  }
}

export function summarize(counts: Map<string, number>, internal: Set<string> = INTERNAL) {
  const groups = new Map<string, DeletionGroup>(
    GROUPS.map((g) => [g.key, { key: g.key, label: g.label, total: 0, items: [] }]),
  );
  groups.set("other", { key: "other", label: "Autres réglages et données", total: 0, items: [] });
  for (const [table, n] of counts) {
    if (!n || internal.has(table)) continue;
    const meta = TABLE_GROUP.get(table);
    const g = groups.get(meta?.group ?? "other")!;
    g.total += n;
    // Table non décrite ici : jamais son nom technique (anglais) à l'écran, un seul « autres éléments » par groupe.
    if (!meta) {
      const rest = g.items.find((i) => i.table === OTHER_ITEM);
      if (rest) rest.count += n;
      else g.items.push({ table: OTHER_ITEM, label: "autres éléments enregistrés", count: n });
      continue;
    }
    g.items.push({ table, label: meta.label, count: n });
  }
  const list = [...groups.values()].filter((g) => g.total > 0);
  return {
    groups: list,
    total: list.reduce((s, g) => s + g.total, 0),
    accessesRemoved: counts.get("membership_establishments") ?? 0,
  };
}

async function guard(ctx: AccessContext, establishmentId: string, dbx: Conn) {
  // Propriétaire avec accès complet, ou super-administrateur de la plateforme (dans cette organisation seulement).
  await assertCanDeleteStructure(ctx, dbx as DB);
  const e = await requireEstablishment(fullScope(ctx), establishmentId, dbx as DB);
  const [n] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.establishments)
    .where(eq(schema.establishments.organizationId, ctx.organizationId));
  return { e, isLast: (n?.n ?? 0) <= 1 };
}

/** Ce qui sera effacé (aucune modification). */
export async function previewEstablishmentDeletion(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<DeletionPreview> {
  const { e, isLast } = await guard(ctx, establishmentId, dbx);
  const p = await previewScope(dbx, { table: "establishments", id: e.id, organizationId: ctx.organizationId }, [e.id]);
  return {
    establishment: { id: e.id, name: e.name },
    isLast,
    blockers: p.blockers,
    groups: p.groups,
    total: p.total,
    accessesRemoved: p.accessesRemoved,
    subscription: await subscriptionBlock(dbx, ctx.organizationId, [e.id]),
    notTold: await stillExpected(dbx, ctx.organizationId, [e.id]),
  };
}

/** Efface l'établissement et tout ce qui en dépend, dans une seule transaction. */
export async function deleteEstablishment(
  ctx: AccessContext,
  input: { establishmentId: string; confirmName: string },
  dbx: DB = defaultDb,
) {
  const done = await dbx.transaction(async (tx) => {
    const { e } = await guard(ctx, input.establishmentId, tx);
    if (!memeNom(input.confirmName, e.name))
      throw new EstablishmentDeletionError(
        `Pour confirmer, retapez exactement le nom de l'établissement : « ${e.name} ».`,
      );
    await assertNoSubscription(tx, ctx.organizationId, (m) => new EstablishmentDeletionError(m), [e.id]);
    await assertRecentExport(ctx.organizationId, tx); // REG-013 : archive téléchargée avant tout effacement
    // Verrou : deux suppressions de la même organisation passent l'une après l'autre.
    await tx.execute(sql`SELECT id FROM organizations WHERE id = ${ctx.organizationId} FOR NO KEY UPDATE`);
    // HX-22 : registres HACCP figés en PDF (lecture seule) avant l'effacement ; impossible = rien n'est effacé.
    const haccpArchives = await archiveHaccpBeforePurge(tx as unknown as DB, ctx, [e.id]);
    const lost = await membersOf(tx, ctx, [e.id]);
    await dropWaitingMails(tx, ctx.organizationId, [e.id]);
    const { counts, blockers } = await purgeScope(
      tx,
      { table: "establishments", id: e.id, organizationId: ctx.organizationId },
      [e.id],
    );
    if (blockers.length)
      throw new EstablishmentDeletionError(
        `Suppression impossible : des données d'un autre établissement en dépendent (${blockers.join(", ")}). Rien n'a été effacé.`,
      );
    const [still] = await tx
      .select({ id: schema.establishments.id })
      .from(schema.establishments)
      .where(and(eq(schema.establishments.id, e.id), eq(schema.establishments.organizationId, ctx.organizationId)));
    if (still) throw new EstablishmentDeletionError("Suppression incomplète : rien n'a été effacé.");
    await closeEmptyGroupAccess(tx, ctx);
    const s = summarize(counts);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "establishment.delete",
      entityType: "establishment",
      entityId: e.id,
      before: { name: e.name, companyId: e.companyId, city: e.city },
      after: {
        total: s.total,
        accessesRemoved: s.accessesRemoved,
        haccpArchives,
        counts: Object.fromEntries([...counts].filter(([, n]) => n > 0)),
      },
    });
    await noticeOwners(tx, ctx.organizationId, {
      kind: "restaurant_supprime",
      title: `Restaurant supprimé : ${e.name}`,
      body: "Toutes ses données ont été effacées. Si ce n'était pas voulu, changez votre mot de passe et prévenez l'équipe ALTAIR.",
      href: "/administration",
    });
    await tellMembersGone(tx, ctx.organizationId, lost);
    return { name: e.name, haccpArchives, ...s };
  });
  await refreshAfterDeletion(ctx.organizationId, undefined, dbx);
  return done;
}

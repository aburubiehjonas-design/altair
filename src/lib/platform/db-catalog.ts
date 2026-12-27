/**
 * Catalogue de la base pour Admin ALTAIR › Base de données (lot 4 du chantier Base de données, v0.491, ADR-304) :
 * domaine de chaque table, colonnes personnelles et secrètes (jamais affichées en clair), règles de rangement
 * partagées avec `tests/integration/db-regles.test.ts`. Module pur : aucune lecture de la base ici.
 */
import { fmtDateTime } from "@/lib/format/date-heure";

export type DomainKey = "structure" | "rh" | "haccp" | "achats" | "finance" | "clients" | "outils" | "securite";

/** Domaines dans l'ordre d'affichage ; une table appartient au premier domaine dont un motif la reconnaît. */
export const DB_DOMAINS: { key: DomainKey; label: string; hint: string; match: RegExp[] }[] = [
  {
    key: "securite",
    label: "Comptes et sécurité",
    hint: "Connexions, appareils, journal « qui a fait quoi », conservation",
    match: [
      /^(users|user_photos|sessions|known_devices|auth_throttle|mfa_challenges|recovery_codes|account_invites|push_subscriptions|tablet_devices|clock_pins)$/,
      /^audit_/,
      /^db_/,
      /^(sensitive_views|file_downloads|retention_|privacy_requests|envois_uniques)/,
    ],
  },
  {
    key: "structure",
    label: "Structure",
    hint: "Organisations, sociétés, établissements, membres, réglages",
    match: [
      /^(organizations|companies|company_holdings|establishments?|establishment_|memberships?|membership_)/,
      /^(platform_settings|platform_costs|platform_incidents|client_measures|change_marks)$/,
      /^billing_/,
      /^(dashboard_layouts|notification|notifications)/,
    ],
  },
  {
    key: "rh",
    label: "RH et planning",
    hint: "Salariés, contrats, planning, pointage, paie (export)",
    match: [
      /^employee/,
      /^(employer_signatures|shifts?|shift_|planning_|absence_requests|leave_|hour_bank|clock_|payroll_|payslip_|skills|job_openings|candidates|onboarding_|signature_requests|job_sheets|sales_guides|sales_quiz|staff_meals|establishment_contract_trames|platform_contract_trames)/,
      /^hygiene_rule_signatures$/,
    ],
  },
  {
    key: "haccp",
    label: "HACCP et hygiène",
    hint: "Relevés, nettoyage, étiquettes, sondes, contrôles, maintenance",
    match: [
      /^(lab_|haccp_|temperature_|thermometer_|cleaning_|checklist_|cooling_|oil_checks|trace_label|kitchen_labels|product_temperature|product_recalls|alimconfiance_|pest_control_|reception_control|allergen_|dish_quality|incidents|logbook_|duerp_|equipment|maintenance_|regulatory_|compliance_|inspection_shares|register_entries|safety_devices|accident_records|posting_records|task_)/,
    ],
  },
  {
    key: "achats",
    label: "Achats et stocks",
    hint: "Fournisseurs, produits, commandes, réceptions, stocks, fiches techniques",
    match: [
      /^(suppliers?|supplier_|purchase_|purchasing_|order_template|credit_request|delivery_note|price_request|price_list_|catalog_|platform_catalog|platform_offer|platform_supplier|platform_family|product_photo|item_stock|stock_|inventor|express_count|recipe|set_menus|invoice_label|ciqual_)/,
    ],
  },
  {
    key: "finance",
    label: "Finance et ventes",
    hint: "Ventes de la caisse, banque, Pennylane, budgets, bénéfice",
    match: [
      /^(sales_|bank_|pennylane_|cash_|monthly_budgets|purchase_budgets|period_closes|expense_entries|fixed_assets|investment_|treasury_|waiter_closings|forecast_|weather_|context_|school_holiday|nearby_events|report_schedules|objective_sendings)/,
    ],
  },
  {
    key: "clients",
    label: "Clients et marketing",
    hint: "Réservations, clients, avis, réseaux, affichage, carte",
    match: [
      /^(reservation|customers|loyalty_|leads?|lead_|quotes|reviews?|review_|reputation_|marketing_|campaign_|group_campaign|ad_budgets|ad_spend_|social_|google_|seo_|studio_|canva_|menu_card|poster_|media_assets|whatsapp_|xiaohongshu_|group_booking|partner_booking|booking_|floor_|sales_challenges)/,
    ],
  },
  {
    key: "outils",
    label: "Outils et automatisations",
    hint: "Mail, automatisations, intelligence, intégrations, documents",
    match: [/^(mail_|email_|automation_|ai_|integration_|business_document|directory_contacts|feedback_)/],
  },
];

export function domainOf(table: string): DomainKey | null {
  for (const d of DB_DOMAINS) if (d.match.some((r) => r.test(table))) return d.key;
  return null;
}
export const domainLabel = (k: DomainKey | null) => DB_DOMAINS.find((d) => d.key === k)?.label ?? "Autres";

/** Secrets : jamais lus, jamais affichés (chiffrés, empreintes, jetons). */
const SECRET = /(_enc$|password|_hash$|^hash$|token|secret|api_key|private_key|^key$|recovery|totp)/;
/**
 * Données personnelles (RGPD) : affichées « •••• » dans l'aperçu. Liste large par nom de colonne : mieux vaut masquer
 * une colonne de trop qu'en montrer une de trop. Les textes libres (notes, demandes, messages) sont personnels par défaut.
 */
const PERSONAL = new RegExp(
  [
    "(^|_)(first|last|birth|display|full|maiden|contact|client|customer|guest|holder)_?name$",
    // Personnes citées dans un registre ou un document : accidenté, témoin, technicien, signataire, serveur… (C14-150).
    "(^|_)(person|signer|signed|responsible|validator|technician|beneficiary|answered|accepted|created_by|validated_by|published_by|from|server|subject)_(name|label)$",
    "^(account_holder|witness|author|username|contact|replaced_person|done_by|performed_by|prepared_by|recipients)$",
    "^name$",
    "^nickname$",
    "e?mail",
    "phone",
    "mobile",
    "(^|_)address",
    "address_line",
    "postal_code",
    "^city$",
    "_city$",
    "birth",
    "nationality",
    "social_security",
    "(^|_)nir$",
    "iban",
    "(^|_)bic$",
    "work_permit",
    "emergency",
    "disability",
    "medical",
    "allergies",
    "family_situation",
    "(^|_)ip$",
    "user_agent",
    "signature",
    "photo",
    "image",
    "selfie",
    "(^|_)notes?$",
    "^content_text$",
    "comment",
    "message",
    "request$",
    "body$",
    "reason$",
    "geo|latitude|longitude",
    "registry_number",
  ].join("|"),
);

/** Tables où `name` désigne une chose, pas une personne (fournisseur, produit, zone…). */
const NAME_IS_THING =
  /^(suppliers|purchase_items|platform_catalog_|recipes|recipe_categories|cleaning_zones|cleaning_tasks|equipment|establishments|companies|organizations|skills|sales_families|purchase_families|stock_|temperature_sensors|haccp_thermometers|floor_|reservation_tables|reservation_services|shift_templates|checklist_templates|automation_rules|menu_card|set_menus|marketing_|loyalty_programs|business_documents|product_photo_folders|establishment_groups|duerp_units|task_definitions|bank_accounts|review_platforms|weather_places|job_openings)/;

/** Toujours personnel, quel que soit le suffixe ou le type (titre de séjour, santé, identité). */
const ALWAYS_PERSONAL =
  /^(gender|sex|work_permit_.*|birth_.*|nationality|social_security.*|disability|medical_.*|reinforced_medical|family_situation)$/;

/**
 * Nombres et codes qui parlent d'une seule personne : salaire, prime, acompte, motif d'absence, mutuelle, dossier rangé en
 * « Santé », numéro au registre du personnel, note d'un candidat, niveau d'un salarié, carte de fidélité (son code ouvre la carte du client). Le type de la colonne ne les protège pas (C13-049).
 */
const PERSONAL_COLUMNS =
  /^(employee_contracts\.(hourly_rate_gross|monthly_gross)|payroll_bonuses\.amount_gross|payroll_deductions\.(amount|kind)|(planning_absences|absence_requests)\.kind|employee_health_coverages\.(kind|employee_share|employer_share)|employee_files\.category|employee_transport_(allowances|passes)\.(amount|monthly_amount)|loyalty_cards\.code|employees\.registry_number|candidates\.rating|employee_skills\.level)$/;

export type ColumnClass = "secret" | "personnel" | "normal";
/** Types qui ne portent jamais une donnée personnelle à eux seuls (oui/non, nombres, identifiants, horodatages). */
// ALWAYS_PERSONAL passe avant : une date de naissance ou un titre de séjour reste personnel.
const PLAIN_TYPES = new Set([
  "boolean",
  "integer",
  "bigint",
  "smallint",
  "numeric",
  "uuid",
  "timestamp with time zone",
]);
/**
 * Classe d'une colonne. `dataType` (information_schema) affine : un booléen « emailed » ou un compteur n'est pas personnel ;
 * une date l'est seulement pour la naissance, la santé ou le titre de séjour.
 */
export function classifyColumn(table: string, column: string, dataType?: string): ColumnClass {
  const c = column.toLowerCase();
  if (/_enc$/.test(c)) return "secret";
  if (ALWAYS_PERSONAL.test(c) || PERSONAL_COLUMNS.test(`${table}.${c}`)) return "personnel";
  if (
    c === "id" ||
    /(_id|_at|_on|_count|_kind|_status|_type|_mime|_size|_required|_enabled|_mode|_format|_tokens|_last4)$/.test(c)
  )
    return "normal";
  if (SECRET.test(c)) return "secret";
  if (dataType && PLAIN_TYPES.has(dataType)) return "normal";
  if (dataType === "date") return /(birth|medical|work_permit)/.test(c) ? "personnel" : "normal";
  if (c === "name" && NAME_IS_THING.test(table)) return "normal";
  return PERSONAL.test(c) ? "personnel" : "normal";
}

/** Colonnes numériques au nom « argent » qui n'en sont pas (pourcentages, heures, jours, coût d'API en dollars). */
export const NOT_EUROS = [
  "purchase_control_settings.price_tolerance_pct",
  "suppliers.delivery_fee_percent",
  "planning_weeks.hours_budget",
  "ai_messages.cost_usd",
  "monthly_budgets.food_cost_pct",
  "monthly_budgets.beverage_cost_pct",
  "monthly_budgets.labor_cost_pct",
  "delivery_note_scans.cost_usd",
  "leave_adjustments.amount",
  "google_posts.ai_cost_usd",
];
/** Compteurs par jour (aucune ligne « créée » par une personne). */
export const NO_DATE_OK = ["booking_button_clicks", "review_qr_scans", "billing_counters"];
export const MONEY_COLUMN = "(amount|price|cost|total|_ht$|_ttc$|salary|fee|budget)";

/**
 * Textes dont la valeur peut s'afficher dans l'aperçu (audit admin AA-01, v0.580) : liste BLANCHE. Un texte libre (avis,
 * e-mail, note, libellé bancaire, résumé d'entretien…) peut contenir une donnée personnelle quel que soit son nom : il
 * n'apparaît que « rempli / vide ». Seules les valeurs codées (statut, type, unité…) et le nom d'une chose sont lus.
 */
const SAFE_TEXT =
  /^(status|state|kind|type|source|mode|code|unit|currency|channel|role|action|origin|format|level|category|frequency|scope|locale|timezone|period|direction|priority|severity|tone|pack|module|step|stage|outcome|result|transport|provider|platform|rule_action|reply_origin|entity_type|domain|weekday|weekdays|variant|vat_rate|country)$|_(status|state|kind|type|source|mode|code|unit|currency|channel|role|origin|format|level|category|frequency|scope|period|direction|priority|severity|module|stage|outcome|provider|platform)$/;
/** Types affichés tels quels dans l'aperçu (jamais un texte libre). */
const SHOWN_TYPES = new Set([
  ...PLAIN_TYPES,
  "date",
  "real",
  "double precision",
  "timestamp without time zone",
  "time without time zone",
]);

/** Vrai si l'aperçu peut montrer la valeur de cette colonne ; sinon seulement « rempli / vide ». */
export function previewShowsValue(table: string, column: string, dataType?: string): boolean {
  if (classifyColumn(table, column, dataType) !== "normal") return false;
  const c = column.toLowerCase();
  if (dataType && SHOWN_TYPES.has(dataType)) return true;
  if (c === "name" && NAME_IS_THING.test(table)) return true;
  if (dataType && !["text", "character varying", "character", "USER-DEFINED"].includes(dataType)) return false;
  return SAFE_TEXT.test(c);
}

/** Valeur d'une cellule de l'aperçu, prête à afficher (jamais plus de 80 caractères). */
export function previewCell(table: string, column: string, value: unknown, dataType?: string): string {
  const cls = classifyColumn(table, column, dataType);
  // « Non » est une réponse, pas une case vide (C14-249).
  if (typeof value === "boolean" && dataType === "boolean" && previewShowsValue(table, column, dataType))
    return value ? "Oui" : "Non";
  if (value === null || value === undefined || value === false) return "—";
  if (cls === "secret") return "[secret]";
  if (cls === "personnel") return "••••";
  if (!previewShowsValue(table, column, dataType)) return "[texte]";
  if (value instanceof Date) return fmtDateTime(value);
  // Une lecture directe rend l'heure en texte et en UTC : l'afficher telle quelle décalait d'une ou deux heures.
  if (typeof value === "string" && dataType?.startsWith("timestamp with time zone")) {
    const at = new Date(value.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
    if (!Number.isNaN(at.getTime())) return fmtDateTime(at);
  }
  if (Buffer.isBuffer(value)) return `[binaire ${value.length} o]`;
  const s = typeof value === "object" ? JSON.stringify(value) : String(value);
  if (/^data:/.test(s)) return "[fichier]";
  return s.length > 80 ? `${s.slice(0, 79)}…` : s;
}

/** Nom de table sûr (lettres minuscules, chiffres, _) : seul moyen d'en citer une dans une requête. */
export const SAFE_TABLE = /^[a-z][a-z0-9_]{0,62}$/;

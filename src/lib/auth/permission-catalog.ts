/**
 * Libellés des droits, regroupés par module, pour l'écran « Accès personnalisés » de l'administration.
 * Chaque permission de PERMISSIONS doit figurer ici une fois (un test l'impose).
 */
import type { Permission } from "./permissions";

export type PermissionGroup = { module: string; items: { code: Permission; label: string; sensitive?: boolean }[] };

export const PERMISSION_GROUPS: PermissionGroup[] = [
  { module: "Pilotage et finances", items: [
    { code: "dashboard.view", label: "Voir le tableau de bord" },
    { code: "finance.view", label: "Voir les finances et le résultat estimé" },
    { code: "sales.view", label: "Voir les ventes" },
    { code: "sales.import", label: "Importer les ventes" },
    { code: "expenses.view", label: "Voir les dépenses" },
    { code: "expenses.create", label: "Saisir une dépense" },
    { code: "expenses.delete", label: "Supprimer une dépense" },
    { code: "budget.manage", label: "Saisir le budget mensuel" },
    { code: "reports.manage", label: "Programmer les rapports par e-mail" },
    { code: "reports.export", label: "Exporter les rapports (Excel, CSV)" },
    { code: "investments.view", label: "Voir les simulations d'investissement" },
    { code: "investments.manage", label: "Créer et modifier les simulations d'investissement" },
    { code: "bank.view", label: "Voir la banque et la trésorerie", sensitive: true },
    { code: "bank.manage", label: "Gérer la banque (relevés, rapprochement)", sensitive: true },
  ] },
  { module: "Achats, stocks et cuisine", items: [
    { code: "purchases.view", label: "Voir les achats et fournisseurs" },
    { code: "purchases.manage", label: "Commander, réceptionner, gérer les fournisseurs" },
    { code: "purchases.cancel", label: "Annuler un achat" },
    { code: "stock.view", label: "Voir les stocks" },
    { code: "stock.manage", label: "Inventaires et mouvements de stock" },
    { code: "stock.export", label: "Exporter les niveaux de stock" },
    { code: "recipes.view", label: "Voir les fiches techniques" },
    { code: "recipes.manage", label: "Créer et modifier les fiches techniques" },
  ] },
  { module: "Équipe, planning et pointeuse", items: [
    { code: "team.view", label: "Voir l'équipe et le planning" },
    { code: "team.manage", label: "Gérer les fiches salariés et le planning" },
    { code: "team.sensitive", label: "Données sensibles des salariés (sécurité sociale, IBAN, santé)", sensitive: true },
    { code: "team.export", label: "Exporter le registre du personnel et les congés", sensitive: true },
    { code: "clock.kiosk", label: "Ouvrir la borne de pointage" },
    { code: "clock.view", label: "Voir les heures pointées réelles" },
    { code: "clock.manage", label: "Corriger les pointages et codes PIN" },
    { code: "clock.export", label: "Exporter la préparation de paie", sensitive: true },
    { code: "self.view", label: "Espace salarié (mon planning, mes documents)" },
    { code: "messages.use", label: "Messagerie d'équipe" },
  ] },
  { module: "HACCP, tâches et maintenance", items: [
    { code: "haccp.view", label: "Voir les relevés HACCP" },
    { code: "haccp.record", label: "Faire les relevés HACCP" },
    { code: "haccp.manage", label: "Paramétrer l'HACCP (équipements, plages)" },
    { code: "haccp.export", label: "Exporter les relevés HACCP (Excel, dossier PDF)" },
    { code: "tasks.view", label: "Voir les tâches du jour" },
    { code: "tasks.do", label: "Cocher les tâches" },
    { code: "tasks.manage", label: "Créer et modifier les tâches" },
    { code: "maintenance.view", label: "Voir la maintenance" },
    { code: "maintenance.report", label: "Signaler une panne" },
    { code: "maintenance.manage", label: "Gérer les équipements et interventions" },
    { code: "maintenance.approve", label: "Valider les devis de réparation" },
    { code: "logbook.use", label: "Lire et écrire le cahier de liaison" },
    { code: "cash.count", label: "Compter la caisse (à l'aveugle sans les finances)", sensitive: true },
  ] },
  { module: "Salle, réservations et clients", items: [
    { code: "floor.view", label: "Voir le plan de salle" },
    { code: "floor.manage", label: "Modifier le plan de salle" },
    { code: "reservations.view", label: "Voir les réservations" },
    { code: "reservations.manage", label: "Prendre et modifier les réservations" },
    { code: "reservations.settings", label: "Régler services, horaires et capacités" },
    { code: "customers.view", label: "Voir les fiches clients" },
    { code: "customers.manage", label: "Modifier, anonymiser les clients" },
    { code: "customers.export", label: "Exporter le fichier clients", sensitive: true },
    { code: "quotes.view", label: "Voir les devis" },
    { code: "quotes.manage", label: "Créer et envoyer les devis" },
  ] },
  { module: "Marketing et réputation", items: [
    { code: "marketing.view", label: "Voir les campagnes" },
    { code: "marketing.manage", label: "Préparer et envoyer les campagnes" },
    { code: "reviews.view", label: "Voir les avis clients" },
    { code: "reviews.manage", label: "Répondre aux avis" },
  ] },
  { module: "Documents et conformité", items: [
    { code: "documents.view", label: "Voir les documents de l'établissement" },
    { code: "documents.manage", label: "Ajouter et renouveler les documents" },
    { code: "documents.sensitive", label: "Documents restreints (banque, impôts)", sensitive: true },
    { code: "documents.export", label: "Exporter l'archive des documents", sensitive: true },
    { code: "compliance.view", label: "Voir la conformité" },
    { code: "compliance.manage", label: "Gérer la conformité et ses justificatifs" },
    { code: "privacy.view", label: "Voir le registre RGPD" },
    { code: "privacy.manage", label: "Traiter les demandes RGPD" },
    { code: "mail.view", label: "Lire la boîte mail et les factures reçues", sensitive: true },
    { code: "mail.manage", label: "Relier les boîtes Gmail, vérifier et classer les pièces reçues", sensitive: true },
  ] },
  { module: "Outils et administration", items: [
    { code: "ai.use", label: "Assistant IA (sur ses propres données)" },
    { code: "automations.manage", label: "Automatisations" },
    { code: "feedback.use", label: "Boîte à idées" },
    { code: "feedback.manage", label: "Trier la boîte à idées" },
    { code: "connect.view", label: "Voir les connecteurs (Pennylane, caisse…)" },
    { code: "connect.manage", label: "Brancher et débrancher les connecteurs", sensitive: true },
    { code: "structure.view", label: "Voir sociétés et établissements" },
    { code: "structure.manage", label: "Modifier sociétés et établissements", sensitive: true },
    { code: "members.manage", label: "Gérer les membres et leurs rôles", sensitive: true },
    { code: "audit.view", label: "Voir le journal d'audit" },
    { code: "audit.export", label: "Exporter le journal d'audit", sensitive: true },
  ] },
];

export const permissionLabel = (code: string) => PERMISSION_GROUPS.flatMap((g) => g.items).find((i) => i.code === code)?.label ?? code;

/* ── Matrice des accès (V2 §9) : chaque droit rangé par module et par action ─────────────────────────── */

export const MATRIX_ACTIONS = [
  { key: "view", label: "Voir" },
  { key: "edit", label: "Créer et modifier" },
  { key: "validate", label: "Valider" },
  { key: "delete", label: "Supprimer ou annuler" },
  { key: "export", label: "Exporter" },
  { key: "finance", label: "Finances et données sensibles" },
] as const;
export type MatrixAction = (typeof MATRIX_ACTIONS)[number]["key"];
export type MatrixRow = { module: string; cells: Partial<Record<MatrixAction, readonly Permission[]>> };

/** Chaque permission figure dans une seule case (un test l'impose) ; une case vide = action sans objet pour ce module. */
export const PERMISSION_MATRIX: readonly { section: string; rows: readonly MatrixRow[] }[] = [
  { section: "Pilotage", rows: [
    { module: "Tableau de bord et rapports", cells: { view: ["dashboard.view"], edit: ["reports.manage", "budget.manage"], export: ["reports.export"], finance: ["finance.view"] } },
    { module: "Ventes", cells: { edit: ["sales.import"], finance: ["sales.view"] } },
    { module: "Dépenses", cells: { edit: ["expenses.create"], delete: ["expenses.delete"], finance: ["expenses.view"] } },
    { module: "Banque et trésorerie", cells: { edit: ["bank.manage"], finance: ["bank.view"] } },
    { module: "Investissements", cells: { view: ["investments.view"], edit: ["investments.manage"] } },
  ] },
  { section: "Ressources humaines", rows: [
    { module: "Salariés et planning", cells: { view: ["team.view"], edit: ["team.manage"], export: ["team.export"], finance: ["team.sensitive"] } },
    { module: "Pointeuse", cells: { view: ["clock.view"], edit: ["clock.kiosk"], validate: ["clock.manage"], export: ["clock.export"] } },
    { module: "Espace salarié et messagerie", cells: { view: ["self.view"], edit: ["messages.use"] } },
  ] },
  { section: "Exploitation", rows: [
    { module: "Achats et fournisseurs", cells: { view: ["purchases.view"], edit: ["purchases.manage"], delete: ["purchases.cancel"] } },
    { module: "Stocks et inventaires", cells: { view: ["stock.view"], edit: ["stock.manage"], export: ["stock.export"] } },
    { module: "Fiches techniques", cells: { view: ["recipes.view"], edit: ["recipes.manage"] } },
    { module: "HACCP", cells: { view: ["haccp.view"], edit: ["haccp.record"], validate: ["haccp.manage"], export: ["haccp.export"] } },
    { module: "Tâches et checklists", cells: { view: ["tasks.view"], edit: ["tasks.do"], validate: ["tasks.manage"] } },
    { module: "Maintenance", cells: { view: ["maintenance.view"], edit: ["maintenance.report", "maintenance.manage"], validate: ["maintenance.approve"] } },
    { module: "Service, liaison et caisse", cells: { edit: ["logbook.use"], finance: ["cash.count"] } },
  ] },
  { section: "Commercial", rows: [
    { module: "Plan de salle", cells: { view: ["floor.view"], edit: ["floor.manage"] } },
    { module: "Réservations", cells: { view: ["reservations.view"], edit: ["reservations.manage", "reservations.settings"] } },
    { module: "Clientèle", cells: { view: ["customers.view"], edit: ["customers.manage"], export: ["customers.export"] } },
    { module: "Devis et demandes de groupes", cells: { view: ["quotes.view"], edit: ["quotes.manage"] } },
  ] },
  { section: "Marketing", rows: [
    { module: "Campagnes", cells: { view: ["marketing.view"], edit: ["marketing.manage"] } },
    { module: "Avis clients", cells: { view: ["reviews.view"], edit: ["reviews.manage"] } },
  ] },
  { section: "Administration", rows: [
    { module: "Documents", cells: { view: ["documents.view"], edit: ["documents.manage"], export: ["documents.export"], finance: ["documents.sensitive"] } },
    { module: "Conformité", cells: { view: ["compliance.view"], edit: ["compliance.manage"] } },
    { module: "Données personnelles (RGPD)", cells: { view: ["privacy.view"], edit: ["privacy.manage"] } },
    { module: "Boîte mail", cells: { view: ["mail.view"], edit: ["mail.manage"] } },
    { module: "Intégrations", cells: { view: ["connect.view"], edit: ["connect.manage"] } },
    { module: "Sociétés et établissements", cells: { view: ["structure.view"], edit: ["structure.manage"] } },
    { module: "Membres et accès", cells: { edit: ["members.manage"] } },
    { module: "Journal d'audit", cells: { view: ["audit.view"], export: ["audit.export"] } },
    { module: "Assistant et automatisations", cells: { edit: ["ai.use", "automations.manage"] } },
    { module: "Boîte à idées", cells: { edit: ["feedback.use"], validate: ["feedback.manage"] } },
  ] },
];

/** Codes rangés dans la matrice, dans l'ordre d'affichage. */
export const matrixCodes = (): Permission[] => PERMISSION_MATRIX.flatMap((s) => s.rows.flatMap((r) => MATRIX_ACTIONS.flatMap((a) => r.cells[a.key] ?? [])));
export const isSensitivePermission = (code: string) => PERMISSION_GROUPS.some((g) => g.items.some((i) => i.code === code && i.sensitive));

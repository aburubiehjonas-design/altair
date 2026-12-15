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
    { code: "investments.view", label: "Voir les simulations d'investissement" },
    { code: "investments.manage", label: "Créer et modifier les simulations d'investissement" },
    { code: "bank.view", label: "Voir la banque et la trésorerie", sensitive: true },
    { code: "bank.manage", label: "Gérer la banque (relevés, rapprochement)", sensitive: true },
    { code: "pennylane.write", label: "Écrire dans Pennylane (contester, marquer payée)", sensitive: true },
  ] },
  { module: "Achats, stocks et cuisine", items: [
    { code: "purchases.view", label: "Voir les achats et fournisseurs" },
    { code: "purchases.manage", label: "Commander, réceptionner, gérer les fournisseurs" },
    { code: "purchases.cancel", label: "Annuler un achat" },
    { code: "purchases.approve", label: "Valider les commandes au-delà du budget et régler les budgets par poste" },
    { code: "stock.view", label: "Voir les stocks" },
    { code: "stock.manage", label: "Inventaires et mouvements de stock" },
    { code: "recipes.view", label: "Voir les fiches techniques" },
    { code: "recipes.manage", label: "Créer et modifier les fiches techniques" },
  ] },
  { module: "Équipe, planning et pointeuse", items: [
    { code: "team.view", label: "Voir l'équipe et le planning" },
    { code: "team.manage", label: "Gérer les fiches salariés et le planning" },
    { code: "team.sensitive", label: "Données sensibles des salariés (sécurité sociale, IBAN, santé)", sensitive: true },
    { code: "clock.kiosk", label: "Ouvrir la borne de pointage" },
    { code: "clock.view", label: "Voir les heures pointées réelles" },
    { code: "clock.manage", label: "Corriger les pointages et codes PIN" },
    { code: "self.view", label: "Espace salarié (mon planning, mes documents)" },
  ] },
  { module: "HACCP, tâches et maintenance", items: [
    { code: "haccp.view", label: "Voir les relevés HACCP" },
    { code: "haccp.record", label: "Faire les relevés HACCP" },
    { code: "haccp.manage", label: "Paramétrer l'HACCP (équipements, plages)" },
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
    { code: "customers.manage", label: "Modifier, exporter, anonymiser les clients" },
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
  ] },
];

export const permissionLabel = (code: string) => PERMISSION_GROUPS.flatMap((g) => g.items).find((i) => i.code === code)?.label ?? code;

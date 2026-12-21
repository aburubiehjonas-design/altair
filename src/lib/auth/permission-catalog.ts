/**
 * Libellés des droits, regroupés par module, pour l'écran « Accès personnalisés » de l'administration.
 * Chaque permission de PERMISSIONS doit figurer ici une fois (un test l'impose).
 */
import type { Permission } from "./permissions";

/**
 * `modules` : slugs du registre ; le droit n'est proposé que si l'un d'eux est ouvert à l'organisation (audit Réglages RG-06,
 * 16/12/2026). `retired` : fonction retirée à la demande du porteur (boîte à idées), jamais proposée. Rien n'est effacé :
 * un droit masqué déjà accordé est gardé tel quel à l'enregistrement.
 */
export type PermissionItem = {
  code: Permission;
  label: string;
  sensitive?: boolean;
  modules?: readonly string[];
  retired?: boolean;
};
export type PermissionGroup = { module: string; items: PermissionItem[] };

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    module: "Pilotage et finances",
    items: [
      { code: "dashboard.view", label: "Voir le tableau de bord" },
      {
        code: "finance.view",
        label: "Voir les finances et le résultat estimé",
        modules: ["mon-argent", "charges-fixes", "finance"],
      },
      {
        code: "accounting.view",
        label: "Voir la comptabilité Pennylane (écritures, journaux, chiffres du comptable)",
        sensitive: true,
        modules: ["finance"],
      },
      { code: "sales.view", label: "Voir les ventes", modules: ["ventes"] },
      { code: "sales.import", label: "Importer les ventes", modules: ["ventes"] },
      { code: "expenses.view", label: "Voir les dépenses", modules: ["charges"] },
      { code: "expenses.create", label: "Saisir une dépense", modules: ["charges"] },
      { code: "expenses.delete", label: "Supprimer une dépense", modules: ["charges"] },
      { code: "budget.manage", label: "Saisir le budget mensuel", modules: ["budget"] },
      { code: "reports.manage", label: "Programmer les rapports par e-mail", modules: ["rapports"] },
      {
        code: "investments.view",
        label: "Voir les simulations d'investissement",
        modules: ["investissements", "simulations"],
      },
      {
        code: "investments.manage",
        label: "Créer et modifier les simulations d'investissement",
        modules: ["investissements", "simulations"],
      },
      { code: "bank.view", label: "Voir la banque et la trésorerie", sensitive: true, modules: ["banque"] },
      { code: "bank.manage", label: "Gérer la banque (relevés, rapprochement)", sensitive: true, modules: ["banque"] },
      {
        code: "pennylane.write",
        label: "Écrire dans Pennylane (contester, marquer payée)",
        sensitive: true,
        modules: ["factures-pennylane", "a-payer"],
      },
    ],
  },
  {
    module: "Achats, stocks et cuisine",
    items: [
      { code: "purchases.view", label: "Voir les achats et fournisseurs", modules: ["achats"] },
      { code: "purchases.manage", label: "Commander, réceptionner, gérer les fournisseurs", modules: ["achats"] },
      { code: "purchases.cancel", label: "Annuler un achat", modules: ["achats"] },
      {
        code: "purchases.approve",
        label: "Valider les commandes au-delà du budget et régler les budgets par poste",
        modules: ["achats"],
      },
      { code: "stock.view", label: "Voir les stocks", modules: ["stocks", "achats"] },
      { code: "stock.manage", label: "Inventaires et mouvements de stock", modules: ["stocks", "achats"] },
      { code: "recipes.view", label: "Voir les fiches techniques", modules: ["menus"] },
      { code: "recipes.manage", label: "Créer et modifier les fiches techniques", modules: ["menus"] },
    ],
  },
  {
    module: "Équipe, planning et pointeuse",
    items: [
      { code: "team.view", label: "Voir l'équipe et le planning", modules: ["planning", "rh"] },
      { code: "team.manage", label: "Gérer les fiches salariés et le planning", modules: ["planning", "rh"] },
      {
        code: "team.sensitive",
        label: "Données sensibles des salariés (sécurité sociale, IBAN, santé)",
        sensitive: true,
        modules: ["rh"],
      },
      { code: "clock.kiosk", label: "Ouvrir la borne de pointage", modules: ["pointeuse"] },
      { code: "clock.view", label: "Voir les heures pointées réelles", modules: ["pointeuse"] },
      { code: "clock.manage", label: "Corriger les pointages", modules: ["pointeuse"] },
      { code: "self.view", label: "Espace salarié (mon planning, mes documents)" },
    ],
  },
  {
    module: "HACCP, tâches et maintenance",
    items: [
      { code: "haccp.view", label: "Voir les relevés HACCP", modules: ["haccp"] },
      { code: "haccp.record", label: "Faire les relevés HACCP", modules: ["haccp"] },
      { code: "haccp.manage", label: "Paramétrer l'HACCP (équipements, plages)", modules: ["haccp"] },
      { code: "tasks.view", label: "Voir les tâches du jour", modules: ["taches"] },
      { code: "tasks.do", label: "Cocher les tâches", modules: ["taches"] },
      { code: "tasks.manage", label: "Créer et modifier les tâches", modules: ["taches"] },
      { code: "maintenance.view", label: "Voir la maintenance", modules: ["maintenance"] },
      { code: "maintenance.report", label: "Signaler une panne", modules: ["maintenance"] },
      { code: "maintenance.manage", label: "Gérer les équipements et interventions", modules: ["maintenance"] },
      { code: "maintenance.approve", label: "Valider les devis de réparation", modules: ["maintenance"] },
      { code: "logbook.use", label: "Lire et écrire le cahier de liaison", modules: ["service"] },
      {
        code: "cash.count",
        label: "Compter la caisse (à l'aveugle sans les finances)",
        sensitive: true,
        modules: ["service"],
      },
    ],
  },
  {
    module: "Salle, réservations et clients",
    items: [
      { code: "floor.view", label: "Voir le plan de salle", modules: ["plan-de-salle"] },
      { code: "floor.manage", label: "Modifier le plan de salle", modules: ["plan-de-salle"] },
      { code: "reservations.view", label: "Voir les réservations", modules: ["reservations", "reservations-google"] },
      {
        code: "reservations.manage",
        label: "Prendre et modifier les réservations",
        modules: ["reservations", "reservations-google"],
      },
      {
        code: "reservations.settings",
        label: "Régler services, horaires et capacités",
        modules: ["reservations", "reservations-google"],
      },
      { code: "customers.view", label: "Voir les fiches clients", modules: ["clientele", "marketing"] },
      {
        code: "customers.manage",
        label: "Modifier, exporter, anonymiser les clients",
        modules: ["clientele", "marketing"],
      },
      { code: "quotes.view", label: "Voir les devis", modules: ["devis"] },
      { code: "quotes.manage", label: "Créer et envoyer les devis", modules: ["devis"] },
    ],
  },
  {
    module: "Marketing et réputation",
    items: [
      {
        code: "marketing.view",
        label: "Voir les campagnes",
        modules: ["marketing", "mes-fichiers", "altair-pdf", "marketing-aujourdhui"],
      },
      { code: "marketing.manage", label: "Préparer et envoyer les campagnes", modules: ["marketing", "mes-fichiers"] },
      { code: "reviews.view", label: "Voir les avis clients", modules: ["reputation"] },
      { code: "reviews.manage", label: "Répondre aux avis", modules: ["reputation"] },
    ],
  },
  {
    module: "Documents et conformité",
    items: [
      { code: "documents.view", label: "Voir les documents de l'établissement", modules: ["documents"] },
      { code: "documents.manage", label: "Ajouter et renouveler les documents", modules: ["documents"] },
      {
        code: "documents.sensitive",
        label: "Documents restreints (banque, impôts)",
        sensitive: true,
        modules: ["documents"],
      },
      { code: "compliance.view", label: "Voir la conformité", modules: ["conformite"] },
      { code: "compliance.manage", label: "Gérer la conformité et ses justificatifs", modules: ["conformite"] },
      { code: "privacy.view", label: "Voir le registre RGPD", modules: ["conformite"] },
      { code: "privacy.manage", label: "Traiter les demandes RGPD", modules: ["conformite"] },
      { code: "mail.view", label: "Lire la boîte mail et les factures reçues", sensitive: true, modules: ["gmail"] },
      {
        code: "mail.manage",
        label: "Relier les boîtes Gmail, vérifier et classer les pièces reçues",
        sensitive: true,
        modules: ["gmail"],
      },
    ],
  },
  {
    module: "Outils et administration",
    items: [
      { code: "ai.use", label: "Assistant IA (sur ses propres données)", modules: ["intelligence"] },
      { code: "automations.manage", label: "Automatisations", modules: ["automatisations"] },
      { code: "feedback.use", label: "Boîte à idées", retired: true },
      { code: "feedback.manage", label: "Trier la boîte à idées", retired: true },
      { code: "connect.view", label: "Voir les connecteurs (Pennylane, caisse…)", modules: ["integrations"] },
      {
        code: "connect.manage",
        label: "Brancher et débrancher les connecteurs",
        sensitive: true,
        modules: ["integrations"],
      },
      { code: "structure.view", label: "Voir sociétés et établissements" },
      { code: "structure.manage", label: "Modifier sociétés et établissements", sensitive: true },
      { code: "members.manage", label: "Gérer les membres et leurs rôles", sensitive: true },
      { code: "audit.view", label: "Voir le journal d'audit" },
    ],
  },
];

export const permissionLabel = (code: string) =>
  PERMISSION_GROUPS.flatMap((g) => g.items).find((i) => i.code === code)?.label ?? code;

/** Familles de droits proposées à une organisation, selon ses modules ouverts ; `hidden` : droits non proposés. */
export function visiblePermissionGroups(isOpen: (slug: string) => boolean): {
  groups: PermissionGroup[];
  hidden: Permission[];
} {
  const shown = (i: PermissionItem) => !i.retired && (!i.modules || i.modules.some(isOpen));
  const groups = PERMISSION_GROUPS.map((g) => ({ ...g, items: g.items.filter(shown) })).filter(
    (g) => g.items.length > 0,
  );
  return { groups, hidden: PERMISSION_GROUPS.flatMap((g) => g.items.filter((i) => !shown(i)).map((i) => i.code)) };
}

/** Droits sensibles ajoutés à la main (audit rôles RO-04) : nommés dans la liste des membres, pas seulement comptés. */
export const sensitiveAdded = (added: readonly string[]): string[] =>
  PERMISSION_GROUPS.flatMap((g) => g.items)
    .filter((i) => i.sensitive && added.includes(i.code))
    .map((i) => i.label);

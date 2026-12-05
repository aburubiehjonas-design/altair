/**
 * RBAC ALTAIR — rôles et permissions (SECURITY.md §3).
 * Les permissions sont vérifiées côté serveur à chaque action ; l'interface
 * ne fait que masquer ce qui est interdit.
 */
export const ROLES = ["owner", "admin", "director", "manager", "rh", "controller", "purchasing", "accountant", "chef", "staff", "cuisine", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  owner: "Propriétaire",
  admin: "Administrateur",
  director: "Directeur",
  manager: "Responsable",
  rh: "RH et planning",
  controller: "Contrôleur de gestion",
  purchasing: "Achats",
  accountant: "Comptable",
  chef: "Chef de cuisine",
  staff: "Salarié",
  cuisine: "Compte cuisine partagé",
  viewer: "Lecture seule",
};

export const PERMISSIONS = [
  "dashboard.view",
  "finance.view",
  "sales.view",
  "sales.import",
  "expenses.view",
  "expenses.create",
  "expenses.delete",
  "purchases.view",
  "purchases.manage",
  "purchases.cancel",
  "stock.view",
  "stock.manage",
  "recipes.view",
  "recipes.manage",
  "connect.view",
  "connect.manage",
  "structure.view",
  "structure.manage",
  "members.manage",
  "audit.view",
  "team.view",
  "team.manage",
  "team.sensitive",
  /** Espace salarié : son planning publié, son profil, ses documents, ses demandes d'absence. */
  "self.view",
  /** Messagerie d'équipe. */
  "messages.use",
  /** HACCP : consulter les relevés et le tableau de bord. */
  "haccp.view",
  /** HACCP : faire les relevés et contrôles (cuisinier, sur téléphone). */
  "haccp.record",
  /** HACCP : équipements, plages de température, annulation d'un relevé. */
  "haccp.manage",
  /** Tâches planifiées : voir et cocher les tâches du jour. */
  "tasks.view",
  "tasks.do",
  /** Tâches : créer, modifier, archiver, annuler une tâche cochée. */
  "tasks.manage",
  /** Maintenance : consulter le registre, signaler une panne (toute l'équipe). */
  "maintenance.view",
  "maintenance.report",
  /** Maintenance : fiches équipement, suivi des pannes, interventions et coûts. */
  "maintenance.manage",
  /** Maintenance : valider ou refuser les devis de réparation (direction, v0.158). */
  "maintenance.approve",
  /** Cahier de liaison entre services : lire, écrire, marquer lu ou traité (toute l'équipe, v0.127). */
  "logbook.use",
  /** Comptage de caisse à la fermeture : billets et pièces (l'écart avec les ventes exige finance.view). */
  "cash.count",
  /** Plan de salle : consulter les salles et les tables. */
  "floor.view",
  /** Plan de salle : créer, dessiner et modifier les salles, tables et structure. */
  "floor.manage",
  /** Réservations : consulter l'agenda. */
  "reservations.view",
  /** Réservations : prendre, modifier, annuler, changer le statut (arrivée, non venue…). */
  "reservations.manage",
  /** Réservations : services, horaires, capacités, exceptions du calendrier. */
  "reservations.settings",
  /** Banque : comptes, opérations importées, prévision de trésorerie. */
  "bank.view",
  /** Banque : créer les comptes, importer les relevés, classer, rapprocher, saisir les flux prévus. */
  "bank.manage",
  /** Clientèle : consulter les fiches clients (coordonnées, allergies, historique). */
  "customers.view",
  /** Clientèle : modifier une fiche, les consentements, exporter, anonymiser. */
  "customers.manage",
  /** Devis : consulter. */
  "quotes.view",
  /** Devis : créer, envoyer, marquer accepté ou refusé. */
  "quotes.manage",
  /** Documents de l'établissement et échéances : consulter. */
  "documents.view",
  /** Documents : ajouter, renouveler, archiver. */
  "documents.manage",
  /** Documents à accès « restreint » (banque, impôts…) : consulter et télécharger (ADR-096). */
  "documents.sensitive",
  /** Données personnelles (RGPD) : registre des demandes et modèles à valider. */
  "privacy.view",
  /** Données personnelles (RGPD) : enregistrer et suivre les demandes, préparer un export individuel. */
  "privacy.manage",
  /** Rapports : programmer l'envoi automatique par e-mail. */
  "reports.manage",
  /** Assistant IA : poser des questions sur les données que l'on peut déjà consulter (lecture seule). */
  "ai.use",
  /** Marketing : consulter les campagnes et leurs résultats. */
  "marketing.view",
  /** Marketing : préparer et envoyer des campagnes e-mail aux clients consentants. */
  "marketing.manage",
  /** Pointeuse : ouvrir la borne partagée où chacun pointe avec son code PIN. */
  "clock.kiosk",
  /** Pointeuse : voir les présences, les pointages et les écarts avec le planning. */
  "clock.view",
  /** Pointeuse : codes PIN, corrections avec motif, validation des pointages hors ligne, report dans le planning. */
  "clock.manage",
  /** Boîte à idées : proposer une idée, signaler un problème, voter, commenter (toute l'équipe). */
  "feedback.use",
  /** Boîte à idées : trier, répondre, changer le statut, fusionner les doublons. */
  "feedback.manage",
  /** Investissements : consulter les simulations de rachat et de projets (EBE, emprunt, DSCR). */
  "investments.view",
  /** Investissements : créer, modifier, dupliquer et classer les simulations. */
  "investments.manage",
  /** Automatisations : règles « SI une situation ALORS prévenir », arrêt d'urgence, journal. */
  "automations.manage",
  /** Réputation : consulter les avis clients et leurs indicateurs. */
  "reviews.view",
  /** Réputation : saisir, importer, répondre, régler le lien d'avis. */
  "reviews.manage",
  /** Budget mensuel : saisir les objectifs (CA, couverts, charges, ratios) par établissement. */
  "budget.manage",
  /** Conformité : consulter le référentiel et l'état par établissement. */
  "compliance.view",
  /** Conformité : profil réglementaire, justificatifs, déclarations de non-applicabilité. */
  "compliance.manage",
  /** ALTAIR Mail : lire la boîte de réception centralisée et les pièces reçues (factures, devis, attestations). */
  "mail.view",
  /** ALTAIR Mail : relier ou retirer une boîte Gmail, vérifier, classer ou ignorer les pièces reçues. */
  "mail.manage",
  /* Exports de fichiers (V2 §9) : séparés de la consultation, pour qu'un salarié puisse voir sans pouvoir tout télécharger. */
  /** Exporter les relevés HACCP (Excel, dossier PDF). */
  "haccp.export",
  /** Exporter les niveaux de stock. */
  "stock.export",
  /** Exporter les données de l'équipe (congés, registre du personnel). */
  "team.export",
  /** Exporter la préparation de paie (heures du mois). */
  "clock.export",
  /** Exporter le fichier clients. */
  "customers.export",
  /** Exporter les documents de l'établissement (archive). */
  "documents.export",
  /** Exporter les rapports (Excel). */
  "reports.export",
  /** Exporter le journal d'audit. */
  "audit.export",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL: readonly Permission[] = PERMISSIONS;

/**
 * Droit d'export → droit qui l'ouvrait jusqu'ici. Chaque rôle qui détient ce droit reçoit l'export par défaut
 * (aucune perte d'accès à la mise en place) ; le propriétaire peut ensuite le retirer à une personne.
 */
export const EXPORT_GATES: Readonly<Partial<Record<Permission, Permission>>> = {
  "haccp.export": "haccp.view", "stock.export": "stock.view", "team.export": "team.view", "clock.export": "clock.manage",
  "customers.export": "customers.manage", "documents.export": "documents.manage", "reports.export": "dashboard.view", "audit.export": "audit.view",
};
/** Droits « exporter », ajoutés aux rôles d'après EXPORT_GATES. */
export const EXPORT_PERMISSIONS = Object.keys(EXPORT_GATES) as Permission[];
function withExports(list: readonly Permission[]): readonly Permission[] {
  const set = new Set(list);
  for (const [exp, gate] of Object.entries(EXPORT_GATES) as [Permission, Permission][]) if (set.has(gate)) set.add(exp);
  return [...set];
}

const BASE_ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: ALL,
  admin: ALL,
  director: ["mail.view", "mail.manage", "documents.sensitive", "privacy.view", "privacy.manage", "compliance.view", "compliance.manage", "budget.manage", "reviews.view", "reviews.manage", "automations.manage", "investments.view", "investments.manage", "feedback.use", "feedback.manage", "clock.kiosk", "clock.view", "clock.manage", "ai.use", "marketing.view", "marketing.manage", "reports.manage", "documents.view", "documents.manage", "quotes.view", "quotes.manage", "bank.view", "bank.manage", "customers.view", "customers.manage", "reservations.view", "reservations.manage", "reservations.settings", "floor.view", "floor.manage", "self.view", "messages.use", "haccp.view", "haccp.record", "haccp.manage", "tasks.view", "tasks.do", "tasks.manage", "maintenance.view", "maintenance.report", "maintenance.manage", "maintenance.approve", "team.view", "team.manage", "team.sensitive", "stock.view", "stock.manage", "recipes.view", "recipes.manage", "dashboard.view", "finance.view", "sales.view", "sales.import", "expenses.view", "expenses.create", "expenses.delete", "purchases.view", "purchases.manage", "purchases.cancel", "connect.view", "structure.view", "audit.view", "logbook.use", "cash.count"],
  manager: ["mail.view", "compliance.view", "compliance.manage", "reviews.view", "reviews.manage", "feedback.use", "clock.kiosk", "clock.view", "clock.manage", "ai.use", "marketing.view", "marketing.manage", "documents.view", "documents.manage", "quotes.view", "quotes.manage", "customers.view", "customers.manage", "reservations.view", "reservations.manage", "reservations.settings", "floor.view", "floor.manage", "self.view", "messages.use", "haccp.view", "haccp.record", "haccp.manage", "tasks.view", "tasks.do", "tasks.manage", "maintenance.view", "maintenance.report", "maintenance.manage", "team.view", "team.manage", "stock.view", "stock.manage", "recipes.view", "recipes.manage", "dashboard.view", "finance.view", "sales.view", "sales.import", "expenses.view", "expenses.create", "purchases.view", "purchases.manage", "connect.view", "structure.view", "logbook.use", "cash.count"],
  accountant: ["mail.view", "mail.manage", "documents.sensitive", "compliance.view", "budget.manage", "reviews.view", "investments.view", "feedback.use", "clock.view", "ai.use", "reports.manage", "documents.view", "documents.manage", "quotes.view", "bank.view", "bank.manage", "self.view", "messages.use", "haccp.view", "tasks.view", "maintenance.view", "team.view", "team.sensitive", "stock.view", "recipes.view", "dashboard.view", "finance.view", "sales.view", "sales.import", "expenses.view", "expenses.create", "expenses.delete", "purchases.view", "purchases.manage", "purchases.cancel", "structure.view", "audit.view"],
  /** RH et planning : fiches salariés (y compris données sensibles), planning, pointeuse, documents RH. Ni finances ni achats. */
  rh: ["feedback.use", "self.view", "messages.use", "team.view", "team.manage", "team.sensitive", "clock.kiosk", "clock.view", "clock.manage", "documents.view", "compliance.view", "tasks.view", "maintenance.view", "maintenance.report", "structure.view"],
  /** Contrôleur de gestion : tous les chiffres en lecture (ventes, achats, stocks, banque, budget, rapports), sans gérer l'équipe ni les achats. */
  controller: ["feedback.use", "self.view", "messages.use", "dashboard.view", "finance.view", "sales.view", "sales.import", "expenses.view", "expenses.create", "purchases.view", "stock.view", "recipes.view", "bank.view", "budget.manage", "reports.manage", "investments.view", "investments.manage", "team.view", "clock.view", "structure.view", "audit.view", "documents.view", "quotes.view", "reviews.view", "compliance.view", "connect.view", "ai.use"],
  /** Achats : commandes, réceptions, fournisseurs, stocks et fiches techniques. */
  purchasing: ["feedback.use", "self.view", "messages.use", "purchases.view", "purchases.manage", "purchases.cancel", "stock.view", "stock.manage", "recipes.view", "recipes.manage", "expenses.view", "documents.view", "haccp.view", "haccp.record", "tasks.view", "tasks.do", "maintenance.view", "maintenance.report", "structure.view"],
  chef: ["feedback.use", "clock.kiosk", "clock.view", "customers.view", "reservations.view", "floor.view", "self.view", "messages.use", "haccp.view", "haccp.record", "haccp.manage", "tasks.view", "tasks.do", "tasks.manage", "maintenance.view", "maintenance.report", "maintenance.manage", "team.view", "stock.view", "stock.manage", "recipes.view", "recipes.manage", "dashboard.view", "expenses.view", "purchases.view", "purchases.manage", "logbook.use"],
  staff: ["feedback.use", "self.view", "messages.use", "haccp.view", "haccp.record", "tasks.view", "tasks.do", "maintenance.view", "maintenance.report", "logbook.use", "cash.count"],
  /** Compte de cuisine : l'HACCP, les tâches, les pannes et la borne de pointage de son établissement (ni planning, ni RH, ni messages). */
  cuisine: ["feedback.use", "clock.kiosk", "haccp.view", "haccp.record", "tasks.view", "tasks.do", "maintenance.view", "maintenance.report", "logbook.use"],
  viewer: ["compliance.view", "reviews.view", "feedback.use", "marketing.view", "documents.view", "quotes.view", "bank.view", "reservations.view", "floor.view", "self.view", "messages.use", "haccp.view", "tasks.view", "maintenance.view", "stock.view", "recipes.view", "dashboard.view", "finance.view", "sales.view", "expenses.view", "purchases.view", "structure.view"],
};

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = Object.fromEntries(
  // Le compte de cuisine partagé n'exporte rien : un appareil commun ne télécharge pas de fichiers.
  (Object.entries(BASE_ROLE_PERMISSIONS) as [Role, readonly Permission[]][]).map(([r, list]) => [r, r === "cuisine" ? list : withExports(list)]),
) as Record<Role, readonly Permission[]>;

/** Qui détient des droits : un rôle seul, ou un membre avec ses accès ajoutés ou retirés par le propriétaire. */
export type PermissionSubject = Role | { role: Role; permissions?: ReadonlySet<Permission> | null };

/**
 * Droit effectif. Pour un membre dont le propriétaire a personnalisé les accès, `permissions` fait foi ;
 * sinon les droits du rôle. Le propriétaire a toujours tous les droits.
 */
export function hasPermission(subject: PermissionSubject, permission: Permission): boolean {
  if (typeof subject === "string") return ROLE_PERMISSIONS[subject].includes(permission);
  if (subject.role === "owner") return true;
  if (subject.permissions) return subject.permissions.has(permission);
  return ROLE_PERMISSIONS[subject.role].includes(permission);
}

/** Droits effectifs d'un rôle après ajouts et retraits individuels (le propriétaire garde tout). */
export function effectivePermissions(role: Role, added: readonly string[] = [], removed: readonly string[] = []): Set<Permission> {
  if (role === "owner") return new Set(ALL);
  const known = new Set<string>(PERMISSIONS);
  const set = new Set<Permission>(ROLE_PERMISSIONS[role]);
  for (const p of added) if (known.has(p)) set.add(p as Permission);
  for (const p of removed) set.delete(p as Permission);
  return set;
}

/** Sujet de droits d'une ligne de membre (role + accès ajoutés / retirés lus en base). */
export function memberSubject(m: { role: string; permissionsAdded?: readonly string[] | null; permissionsRemoved?: readonly string[] | null }): { role: Role; permissions: Set<Permission> | null } {
  const role = m.role as Role;
  const custom = !!(m.permissionsAdded?.length || m.permissionsRemoved?.length);
  return { role, permissions: custom ? effectivePermissions(role, m.permissionsAdded ?? [], m.permissionsRemoved ?? []) : null };
}

export class PermissionDeniedError extends Error {
  constructor(public readonly permission: Permission | "establishment" | "service") {
    super(permission === "establishment" ? "Accès refusé à cet établissement." : permission === "service" ? "Accès refusé : ce salarié ou ce shift relève d'un autre service." : `Permission requise : ${permission}`);
    this.name = "PermissionDeniedError";
  }
}

export interface AccessContext {
  userId: string;
  organizationId: string;
  role: Role;
  /** Droits effectifs quand le propriétaire a ajouté ou retiré des accès à ce membre ; absent = droits du rôle. */
  permissions?: ReadonlySet<Permission> | null;
  /** null = accès à tous les établissements de l'organisation */
  establishmentIds: readonly string[] | null;
  /**
   * Services (équipes) dont la personne voit et gère les salariés, le planning et les pointages (V2 §9).
   * Absent ou null = tous les services.
   */
  teams?: readonly string[] | null;
}

export function assertPermission(ctx: AccessContext, permission: Permission): void {
  if (!hasPermission(ctx, permission)) throw new PermissionDeniedError(permission);
}

export function canAccessEstablishment(ctx: AccessContext, establishmentId: string): boolean {
  return ctx.establishmentIds === null || ctx.establishmentIds.includes(establishmentId);
}

export function assertEstablishment(ctx: AccessContext, establishmentId: string): void {
  if (!canAccessEstablishment(ctx, establishmentId)) throw new PermissionDeniedError("establishment");
}

const teamKey = (t: string) => t.trim().toLocaleLowerCase("fr");
/** Le service (équipe) d'un salarié ou d'un shift est-il dans le périmètre de la personne ? */
export function canAccessTeam(ctx: Pick<AccessContext, "teams">, team: string | null | undefined): boolean {
  if (!ctx.teams?.length) return true;
  return !!team && ctx.teams.some((t) => teamKey(t) === teamKey(team));
}
export function assertTeam(ctx: Pick<AccessContext, "teams">, team: string | null | undefined): void {
  if (!canAccessTeam(ctx, team)) throw new PermissionDeniedError("service");
}
/** Vrai si la personne est limitée à certains services. */
export const teamScoped = (ctx: Pick<AccessContext, "teams">) => !!ctx.teams?.length;

/** Rôles de direction pour lesquels la double authentification est obligatoire (hors organisation de démonstration). */
export const MFA_REQUIRED_ROLES: readonly Role[] = ["owner", "admin", "director", "manager", "accountant", "rh", "controller"];

/**
 * Vrai si ce compte doit d'abord activer la double authentification avant d'utiliser ALTAIR : toujours pour les rôles
 * de direction d'une organisation réelle (le réglage de l'organisation ne permet plus de la retirer), et toujours pour
 * un super-administrateur de la plateforme (accès à toutes les organisations). Jamais en démonstration.
 */
export function mfaSetupRequired(o: { requireMfa: boolean; isDemo: boolean } | null, role: Role, mfaEnabled: boolean, platformAdmin = false): boolean {
  if (mfaEnabled) return false;
  if (platformAdmin) return true;
  return !!o && !o.isDemo && MFA_REQUIRED_ROLES.includes(role);
}

/**
 * Profils métier (MET-011) : réglages d'accès tout prêts pour les métiers qui n'ont pas de rôle propre (maître d'hôtel,
 * serveur, barman, commis ou plongeur, réceptionnaire, maintenance, marketing, paie). Un profil part d'un rôle et
 * ajoute ou retire des accès ; appliqué en un clic sur la fiche d'accès d'un membre de ce rôle, il reste modifiable
 * case par case. Aucun profil ne donne un droit de direction (finance, membres, structure).
 */
import { ROLE_PERMISSIONS, type Permission, type Role } from "./permissions";

export interface JobProfile {
  code: string;
  label: string;
  role: Role;
  add: readonly Permission[];
  remove: readonly Permission[];
  hint: string;
  /** Profil annoncé « ne modifie rien » : uniquement des droits de lecture (« .view »), vérifié par un test. */
  readOnly?: boolean;
}

/**
 * Droits « .view » qui permettent pourtant d'écrire : « self.view » ouvre l'espace salarié (coordonnées, demande
 * d'absence, pointage au téléphone). Toute nouvelle exception de ce genre doit être ajoutée ici.
 */
export const WRITE_CAPABLE_VIEWS: readonly Permission[] = ["self.view"];

/** Droit de pure lecture : consulter, sans rien créer, modifier, valider ni envoyer. */
export const isReadPermission = (p: Permission) => p.endsWith(".view") && !WRITE_CAPABLE_VIEWS.includes(p);

export const JOB_PROFILES: readonly JobProfile[] = [
  {
    code: "maitre_hotel",
    label: "Maître d'hôtel",
    role: "staff",
    add: ["reservations.view", "reservations.manage", "floor.view", "customers.view"],
    remove: [],
    hint: "Salle : réservations, plan de salle, fiches clients (allergies), comptage de caisse.",
  },
  {
    code: "serveur",
    label: "Serveur, chef de rang",
    role: "staff",
    add: ["reservations.view", "floor.view"],
    remove: [],
    hint: "Service du jour, réservations et plan de salle en lecture, comptage de sa caisse.",
  },
  {
    code: "barman",
    label: "Barman",
    role: "staff",
    add: ["reservations.view", "stock.view"],
    remove: [],
    hint: "Service du jour, comptage de caisse, stock du bar en lecture.",
  },
  {
    code: "commis",
    label: "Commis, plongeur",
    role: "staff",
    add: [],
    remove: ["cash.count"],
    hint: "HACCP, tâches, pannes ; pas de comptage de caisse.",
  },
  {
    code: "receptionnaire",
    label: "Réceptionnaire",
    role: "purchasing",
    add: [],
    remove: ["purchases.cancel", "recipes.manage"],
    hint: "Réceptions et contrôles à réception, commandes et stock ; n'annule pas de facture d'achat et ne crée ni ne modifie de fiche technique.",
  },
  {
    code: "maintenance",
    label: "Responsable maintenance",
    role: "staff",
    add: ["maintenance.manage", "documents.view"],
    remove: ["cash.count"],
    hint: "Registre des équipements, pannes, interventions ; pas de caisse.",
  },
  {
    code: "marketing",
    label: "Marketing et communication",
    role: "viewer",
    add: ["marketing.manage", "reviews.manage", "customers.view"],
    remove: [
      "finance.view",
      "bank.view",
      "expenses.view",
      "purchases.view",
      "sales.view",
      "quotes.view",
      "stock.view",
      "recipes.view",
    ],
    hint: "Réseaux sociaux, avis, référencement, clientèle, réservations ; sans finance, banque, achats, devis, stock ni fiches techniques.",
  },
  {
    code: "paie",
    label: "Gestionnaire de paie (externe)",
    role: "rh",
    add: [],
    readOnly: true,
    remove: [
      "self.view",
      "team.manage",
      "team.sensitive",
      "clock.manage",
      "clock.kiosk",
      "feedback.use",
      "maintenance.report",
      "tasks.view",
      "maintenance.view",
    ],
    hint: "Lit, pour préparer la paie, les fiches des salariés avec leurs contrats et salaires, les bulletins et pièces déposés (sauf santé), le planning, les pointages, les absences, les documents, la conformité et l'administration (sociétés et établissements) ; ne modifie rien. L'export de préparation de paie demande le droit de gestion de la pointeuse : à cocher seulement si vous l'acceptez.",
  },
];

/** Accès exacts d'un profil : ceux de son rôle, plus les ajouts, moins les retraits. */
export function profilePermissions(p: JobProfile): Permission[] {
  const set = new Set<Permission>(ROLE_PERMISSIONS[p.role]);
  for (const x of p.add) set.add(x);
  for (const x of p.remove) set.delete(x);
  return [...set].sort();
}

export const profilesForRole = (role: Role) => JOB_PROFILES.filter((p) => p.role === role);
export const findProfile = (code: string) => JOB_PROFILES.find((p) => p.code === code);

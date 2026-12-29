/**
 * « Pour démarrer » (HACCP-002, audit v0.410) : un compte neuf ne voit plus « Tout est à jour » alors que rien n'est
 * paramétré. À la place, 6 étapes courtes, cochées toutes seules d'après ce qui est enregistré : rien à saisir pour cocher.
 * Fonctions pures, sans base de données.
 */
export type StarterFacts = {
  /** Frigos, chambres froides, congélateurs suivis en température. */
  equipment: number;
  /** Postes du plan de nettoyage. */
  cleaningTasks: number;
  /** Salariés de l'établissement : ce sont les prénoms de la tablette. */
  staff: number;
  /** Au moins une personne formée à l'hygiène (ou dispensée). */
  trained: boolean;
  /** Tablettes ou téléphones HACCP reliés et non retirés. */
  devices: number;
  /** Relevés de température enregistrés, depuis le début. */
  readings: number;
};

export type StarterKey = "frigos" | "nettoyage" | "equipe" | "formation" | "tablette" | "releve";
export type StarterStep = { key: StarterKey; label: string; href: string; done: boolean; manager: boolean };

/** Les 6 étapes, dans l'ordre où les faire. `manager` : réservé au responsable HACCP (paramétrage). */
export function starterSteps(f: StarterFacts, query = ""): StarterStep[] {
  return [
    {
      key: "frigos",
      label: "Ajouter vos frigos",
      href: `/haccp/equipements${query}`,
      done: f.equipment > 0,
      manager: true,
    },
    {
      key: "nettoyage",
      label: "Créer le plan de nettoyage",
      href: `/haccp/nettoyage/plan${query}`,
      done: f.cleaningTasks > 0,
      manager: true,
    },
    {
      key: "equipe",
      label: "Ajouter votre équipe",
      href: `/haccp/personnel${query}`,
      done: f.staff > 0,
      manager: true,
    },
    {
      key: "formation",
      label: "Ajouter l'attestation hygiène",
      href: `/haccp/personnel${query}#attestation`,
      done: f.trained,
      manager: true,
    },
    {
      key: "tablette",
      label: "Relier une tablette",
      href: `/haccp/appareils${query}`,
      done: f.devices > 0,
      manager: true,
    },
    {
      key: "releve",
      label: "Faire le premier relevé",
      href: `/haccp/releves${query}`,
      done: f.readings > 0,
      manager: false,
    },
  ];
}

/**
 * La liste reste affichée tant que l'essentiel manque : aucun frigo, aucun plan de nettoyage ou aucun relevé jamais fait.
 * La formation et la tablette sont proposées mais ne la gardent pas ouverte (un restaurant peut n'utiliser qu'un ordinateur).
 */
export function starterNeeded(f: StarterFacts): boolean {
  return f.equipment === 0 || f.cleaningTasks === 0 || f.readings === 0;
}

/** Une étape ne s'ouvre que si on peut la faire : le relevé attend au moins un frigo. */
export function stepOpen(s: StarterStep, facts: StarterFacts, canManage: boolean, canRecord = true): boolean {
  if (s.done) return false;
  if (s.key === "releve") return canRecord && facts.equipment > 0;
  return !s.manager || canManage;
}

/**
 * Équipements courants d'un restaurant (audit « nouveau membre autonome », 21/12/2026) : ajoutés en un clic sur un compte
 * neuf, avec la plage de repère du type (EQUIPMENT_KINDS) et 2 relevés par jour. Tout se renomme ou se règle ensuite.
 * `checked` : coché d'avance (presque tous les restaurants en ont).
 */
export const STARTER_EQUIPMENT: readonly {
  code: string;
  name: string;
  kind: "refrigerateur" | "congelateur" | "chambre_positive" | "chambre_negative" | "saladette" | "vitrine";
  location: string;
  checked: boolean;
}[] = [
  { code: "frigo-cuisine", name: "Frigo cuisine", kind: "refrigerateur", location: "Cuisine", checked: true },
  { code: "congelateur", name: "Congélateur", kind: "congelateur", location: "Cuisine", checked: true },
  { code: "frigo-bar", name: "Frigo bar", kind: "refrigerateur", location: "Bar", checked: false },
  { code: "saladette", name: "Saladette", kind: "saladette", location: "Cuisine", checked: false },
  {
    code: "chambre-positive",
    name: "Chambre froide positive",
    kind: "chambre_positive",
    location: "Réserve",
    checked: false,
  },
  {
    code: "chambre-negative",
    name: "Chambre froide négative",
    kind: "chambre_negative",
    location: "Réserve",
    checked: false,
  },
  { code: "vitrine", name: "Vitrine réfrigérée", kind: "vitrine", location: "Salle", checked: false },
];

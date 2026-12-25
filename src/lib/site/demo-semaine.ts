/** Planning fictif de la démonstration publique : aucune personne réelle, minutes entières. */
export const DAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
export const STAFF = [
  { name: "Camille Exemple", team: "Cuisine", contract: 39 },
  { name: "Alex Démo", team: "Salle", contract: 35 },
  { name: "Lou Essai", team: "Salle", contract: 24 },
];
type Shift = { label: string; hours: string[]; minutes: number };
export const SHIFTS: (Shift | null)[] = [
  null,
  { label: "Matin", hours: ["9h30 – 14h30"], minutes: 300 },
  { label: "Soir", hours: ["18h30 – 23h00"], minutes: 270 },
  { label: "Coupure", hours: ["10h00 – 14h30", "18h30 – 22h30"], minutes: 510 },
  { label: "Repos", hours: [], minutes: 0 },
];
/**
 * Semaine crédible : deux jours de repos, onze heures entre deux journées, et les heures du contrat au compte près.
 * Il ne manque qu'un shift à Lou, le jeudi : c'est le geste à faire.
 */
export const WEEK = [
  [4, 3, 3, 1, 3, 3, 4],
  [4, 1, 3, 2, 3, 3, 4],
  [4, 1, 1, 0, 2, 2, 4],
];

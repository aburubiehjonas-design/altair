/**
 * Planning du mois en tableau (PDF, Excel, écran) : types, codes et couleurs des cases, totaux par ligne et pour l'équipe.
 * Aucune bibliothèque PDF ici : une page qui n'a besoin que des couleurs ne charge pas le moteur PDF.
 */
import { payRule } from "./absence-rules";

/** Style d'une case : travail, repos, hors contrat, ou un type d'absence (code de `ABSENCE_KINDS`). */
export type CellStyle = "work" | "rest" | "off" | string;
export interface MonthGridCell {
  text: string;
  style: CellStyle;
  /**
   * Demi-journée : la moitié gauche prend ce style (absence), la case garde le texte (heures travaillées). Avec `halfDay` :
   * absence de l'après-midi, d'un autre motif que celle du matin (`style`) ; la moitié droite prend ce style (C02-278).
   */
  half?: CellStyle;
  /** Demi-journée d'absence sans travail : compte 0,5 jour dans les totaux (une journée entière compte 1). */
  halfDay?: boolean;
  /**
   * Jour travaillé avec plus d'une demi-journée d'absence restée posée (venu malgré un congé d'une journée, ou deux motifs) :
   * jours à compter par motif, comme la préparation de la paie, au lieu de la demi-journée de `half` (C02-280).
   */
  counts?: Record<string, number>;
  /** Repas pris sur place ce jour-là (avantage en nature, v0.267) : point orange dans la case. */
  meals?: number;
}
export interface MonthGridRow {
  /** Salarié, équipe et minutes du mois : pour la vue Mois à l'écran, jamais imprimés. */ id?: string;
  team?: string;
  minutes?: number;
  /** Solde de la bande d'heures en fin de mois (« +6h »), si elle est activée. */ bank?: string;
  /** Repas pris sur place dans le mois (avantage en nature, v0.267). */ meals?: number;
  /** Acompte et saisie sur salaire du mois (« 300,00 € »), vides si aucun ; absents sans droit aux montants. */ acompte?: string;
  saisie?: string;
  /** Signature du mois (v0.323), absente si l'export n'a pas de colonne Signature. */ signature?: MonthGridSignature;
  name: string;
  /** Heures hebdomadaires du contrat (« 35h »), vide si inconnues. */ contract: string;
  cells: MonthGridCell[];
  hours: string;
  workedDays: number;
}
export interface MonthGridGroup {
  name: string;
  rows: MonthGridRow[];
}
/**
 * Signature du salarié pour le mois (v0.323) : dernière colonne de l'export et page « Signatures des salariés »
 * (preuve des présences signées, contrôle URSSAF). `label` : texte court de la case ; `periods` : périodes signées et date.
 */
export interface MonthGridSignature {
  status: "signe" | "partiel" | "a_resigner" | "non_signe" | "aucun";
  label: string;
  png?: Uint8Array | null;
  periods?: { label: string; signedAt: string }[];
}
export interface MonthGridDay {
  day: number;
  weekday: string;
  weekend: boolean;
  holiday: string | null;
}
export interface MonthGridInput {
  establishment: string;
  monthLabel: string;
  status: string;
  generatedAt: string;
  days: MonthGridDay[];
  groups: MonthGridGroup[];
  totalHours: string;
}

/** Code court et couleurs (fond, texte) de chaque type de case. Une absence inconnue prend le style « autre ». */
export const GRID_CODES: Record<string, { code: string; label: string; bg: string; fg: string }> = {
  work: { code: "7h30", label: "Jour travaillé : heures du jour", bg: "#FFFFFF", fg: "#1C1C21" },
  rest: { code: "R", label: "Repos hebdomadaire", bg: "#ECEAE4", fg: "#5E5E63" },
  off: { code: "-", label: "Hors contrat (avant l'embauche ou après la sortie)", bg: "#FFFFFF", fg: "#737378" },
  repos_hebdo: { code: "R", label: "Repos hebdomadaire", bg: "#ECEAE4", fg: "#5E5E63" },
  conge_paye: { code: "CP", label: "Congé payé", bg: "#D9EEDD", fg: "#1F6B3A" },
  maladie: { code: "AM", label: "Arrêt maladie", bg: "#F8D5D6", fg: "#A3242A" },
  accident_travail: { code: "AT", label: "Accident du travail", bg: "#F6D9C4", fg: "#9A4A12" },
  accident_trajet: { code: "ATJ", label: "Accident de trajet", bg: "#F6D9C4", fg: "#9A4A12" },
  recuperation: { code: "RC", label: "Repos compensateur", bg: "#DCE6F5", fg: "#0C3974" },
  repos_comp_nuit: { code: "RCN", label: "Repos compensateur de nuit", bg: "#DCE6F5", fg: "#0C3974" },
  recup_bande: { code: "RB", label: "Récupération bande d'heures", bg: "#DCE6F5", fg: "#0C3974" },
  recup_ferie: { code: "RF", label: "Récupération jour férié", bg: "#DCE6F5", fg: "#0C3974" },
  ferie: { code: "F", label: "Jour férié chômé", bg: "#F3E1F0", fg: "#7A2E6E" },
  formation: { code: "FO", label: "Formation", bg: "#FFF0C7", fg: "#7A5A00" },
  examen: { code: "EX", label: "Examen", bg: "#FFF0C7", fg: "#7A5A00" },
  visite_medicale: { code: "VM", label: "Visite médicale", bg: "#FFF0C7", fg: "#7A5A00" },
  evenement_familial: { code: "EF", label: "Évènement familial", bg: "#E6E0F3", fg: "#4B3A7A" },
  sans_solde: { code: "SS", label: "Congé sans solde", bg: "#E6E0F3", fg: "#4B3A7A" },
  absence_justifiee: { code: "AJ", label: "Absence justifiée", bg: "#E6E0F3", fg: "#4B3A7A" },
  absence_injustifiee: { code: "AI", label: "Absence injustifiée", bg: "#FBE3C8", fg: "#8A3B00" },
  indisponibilite: { code: "I", label: "Indisponibilité", bg: "#ECEAE4", fg: "#5E5E63" },
  chomage_partiel: { code: "CHP", label: "Chômage partiel", bg: "#E6E0F3", fg: "#4B3A7A" },
  conge_parental: { code: "CPA", label: "Congé parental", bg: "#E6E0F3", fg: "#4B3A7A" },
  conge_maternite: { code: "MAT", label: "Congé maternité", bg: "#E6E0F3", fg: "#4B3A7A" },
  conge_paternite: { code: "PAT", label: "Congé paternité", bg: "#E6E0F3", fg: "#4B3A7A" },
  conge_naissance: { code: "NAI", label: "Congé de naissance", bg: "#E6E0F3", fg: "#4B3A7A" },
  maladie_pro: { code: "MP", label: "Maladie professionnelle", bg: "#F6D9C4", fg: "#9A4A12" },
  temps_partiel_therapeutique: { code: "TPT", label: "Temps partiel thérapeutique", bg: "#F8D5D6", fg: "#A3242A" },
  conge_naissance_supp: { code: "CSN", label: "Congé supplémentaire de naissance", bg: "#E6E0F3", fg: "#4B3A7A" },
  conge_adoption: { code: "ADO", label: "Congé d'adoption", bg: "#E6E0F3", fg: "#4B3A7A" },
  enfant_malade: { code: "CEM", label: "Congé enfant malade", bg: "#E6E0F3", fg: "#4B3A7A" },
  presence_parentale: { code: "CPP", label: "Congé de présence parentale", bg: "#E6E0F3", fg: "#4B3A7A" },
  proche_aidant: { code: "CPAI", label: "Congé de proche aidant", bg: "#E6E0F3", fg: "#4B3A7A" },
  mise_a_pied: { code: "MAP", label: "Mise à pied", bg: "#FBE3C8", fg: "#8A3B00" },
  greve: { code: "GR", label: "Grève", bg: "#FBE3C8", fg: "#8A3B00" },
  prete: { code: "Prêt", label: "Dans un autre restaurant", bg: "#E3ECF7", fg: "#1F4470" },
  noshow: { code: "NV", label: "Non venu (shift prévu, absence constatée)", bg: "#FBE3C8", fg: "#8A3B00" },
};
export const gridStyle = (s: CellStyle) =>
  GRID_CODES[s] ?? { code: "AU", label: "Autre absence", bg: "#E6E0F3", fg: "#4B3A7A" };

/**
 * Totaux en jours par code (« R », « CP », « AM »…) d'une ligne ; une demi-journée compte 0,5. Un jour prêté n'est ni un repos ni
 * une absence : il se lit dans sa case, sans colonne de total chez le comptable (tour 247).
 */
export function rowCounts(cells: MonthGridCell[]) {
  const out = new Map<string, number>();
  const add = (style: CellStyle, n: number) => {
    const c = gridStyle(style === "repos_hebdo" ? "rest" : style).code;
    out.set(c, (out.get(c) ?? 0) + n);
  };
  for (const c of cells) {
    if (c.counts) for (const [k, n] of Object.entries(c.counts)) add(k, n);
    else if (c.half) add(c.half, 0.5);
    if (c.style !== "work" && c.style !== "off" && c.style !== "prete") add(c.style, c.halfDay ? 0.5 : 1);
  }
  return out;
}
/**
 * Colonnes de totaux toujours présentes à droite du tableau (v0.322, demande du porteur du 11/12) : repos, congés payés et
 * les arrêts et absences les plus courants, même à zéro, pour que la ou le comptable retrouve chaque mois les mêmes colonnes.
 */
export const ALWAYS_COUNTED = [
  "rest",
  "conge_paye",
  "maladie",
  "accident_travail",
  "accident_trajet",
  "maladie_pro",
  "conge_maternite",
  "conge_paternite",
  "sans_solde",
  "absence_injustifiee",
] as const;

/**
 * Ce que le PDF et l'Excel partagent : légende (styles présents et colonnes fixes), colonnes de totaux par code (les
 * colonnes fixes de `ALWAYS_COUNTED`, puis les autres codes présents dans le mois), totaux par ligne et pour l'équipe.
 */
export function gridSummary(p: MonthGridInput) {
  const allRows = p.groups.flatMap((g) => g.rows);
  const used = new Set<string>(["work", "rest", "conge_paye", "maladie"]);
  for (const r of allRows)
    for (const c of r.cells) {
      used.add(c.style === "repos_hebdo" ? "rest" : c.style);
      if (c.half) used.add(c.half);
      for (const k of Object.keys(c.counts ?? {})) used.add(k);
    }
  const uniq = <T extends { code: string }>(a: T[]) => a.filter((v, i) => a.findIndex((x) => x.code === v.code) === i);
  const present = uniq([...used].map((s) => ({ key: s, ...gridStyle(s) })));
  const fixed = ALWAYS_COUNTED.map((s) => ({ key: s as string, ...gridStyle(s) }));
  const countCols = uniq([...fixed, ...present.filter((l) => l.key !== "work" && l.key !== "off")]);
  const legend = uniq([...present.filter((l) => l.key === "work" || l.key === "off"), ...countCols]);
  const counts = new Map(allRows.map((r) => [r, rowCounts(r.cells)]));
  const hasHalf = allRows.some((r) => r.cells.some((c) => c.half || c.halfDay));
  const hasBank = allRows.some((r) => r.bank !== undefined);
  const sum = (code: string) => allRows.reduce((n, r) => n + (counts.get(r)!.get(code) ?? 0), 0);
  const workedAll = allRows.reduce((n, r) => n + r.workedDays, 0);
  // v0.267 : colonnes Repas AN (si au moins un repas), Acompte et Saisie (si au moins un montant dans le mois).
  const hasMeals = allRows.some((r) => (r.meals ?? 0) > 0);
  const mealsAll = allRows.reduce((n, r) => n + (r.meals ?? 0), 0);
  const hasAdvance = allRows.some((r) => !!r.acompte),
    hasSeizure = allRows.some((r) => !!r.saisie);
  const hasSignature = allRows.some((r) => !!r.signature);
  // v0.264 : règle de paie de chaque code présent dans le mois (absences et repos), pour la ou le comptable.
  const rules = present
    .filter((l) => l.key !== "work" && l.key !== "off")
    .map((l) => ({ ...l, rule: payRule(l.key), days: sum(l.code) }));
  // Lignes « paie » des règles (v0.267) : repas, acompte, saisie ; la colonne Jours donne le nombre de repas ou rien.
  const PAY = { bg: "#FFF6E8", fg: "#7A4B00" };
  if (hasMeals)
    rules.push({
      key: "repas_an",
      code: "AN",
      label: "Repas pris sur place",
      ...PAY,
      rule: payRule("repas_an"),
      days: mealsAll,
    });
  if (hasAdvance)
    rules.push({ key: "acompte", code: "ACP", label: "Acompte", ...PAY, rule: payRule("acompte"), days: 0 });
  if (hasSeizure)
    rules.push({ key: "saisie", code: "SAS", label: "Saisie sur salaire", ...PAY, rule: payRule("saisie"), days: 0 });
  return {
    allRows,
    legend,
    countCols,
    counts,
    hasHalf,
    hasBank,
    sum,
    workedAll,
    rules,
    hasMeals,
    mealsAll,
    hasAdvance,
    hasSeizure,
    hasSignature,
  };
}

/** Couleur du texte de la case Signature. */
export const SIGNATURE_TONE: Record<MonthGridSignature["status"], string> = {
  signe: "#1F6B3A",
  partiel: "#9A4A12",
  a_resigner: "#9A4A12",
  non_signe: "#A3242A",
  aucun: "#737378",
};
export const fmtCount = (n: number) => (n ? String(n).replace(".", ",") : "");

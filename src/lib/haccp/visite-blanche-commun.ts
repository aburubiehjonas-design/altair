/** Visite blanche HACCP : niveaux, domaines, types et petites règles (voir `visite-blanche.ts`). */

export type VisiteLevel = "tres_satisfaisant" | "satisfaisant" | "a_ameliorer" | "a_corriger_urgence";
export type GapSeverity = "urgent" | "majeur" | "mineur" | "conseil";
export type VisiteDomain =
  "froid" | "reception" | "nettoyage" | "tracabilite" | "cuisson" | "nuisibles" | "autocontroles" | "documents";

export const LEVELS: readonly { code: VisiteLevel; label: string; hint: string }[] = [
  { code: "tres_satisfaisant", label: "Très satisfaisant", hint: "Rien à reprendre." },
  { code: "satisfaisant", label: "Satisfaisant", hint: "Quelques détails." },
  { code: "a_ameliorer", label: "À améliorer", hint: "Des points à corriger." },
  { code: "a_corriger_urgence", label: "À corriger d'urgence", hint: "À traiter avant le prochain service." },
];

export const DOMAINS: Record<VisiteDomain, string> = {
  froid: "Chaîne du froid",
  reception: "Réception des marchandises",
  nettoyage: "Nettoyage et désinfection",
  tracabilite: "Traçabilité et dates limites",
  cuisson: "Cuisson, refroidissement et huiles",
  nuisibles: "Lutte contre les nuisibles",
  autocontroles: "Autocontrôles et actions correctives",
  documents: "Plan sanitaire, formation et allergènes",
};

/** Fait sur attendu, sur les jours ouverts de la période (aujourd'hui exclu : la journée n'est pas finie). */
export type Completion = { done: number; expected: number; expectedDays: number; missedDays: number };

export type VisiteInput = {
  /** Équipements froids suivis (frigos, chambres froides, congélateurs). */
  equipment: number;
  temperatures: Completion;
  /** Thermomètres en service, dont ceux hors tolérance et ceux sans vérification depuis un mois (C01-350). */
  thermometers: { total: number; unreliable: number; due: number };
  /** null : aucune livraison attendue d'après les commandes, on juge alors sur le dernier contrôle. */
  receptionsExpected: Completion | null;
  receptionsTotal: number;
  /** Une fermeture exceptionnelle a été déduite d'au moins un des âges ci-dessous : les titres le disent. */
  closureDeducted?: boolean;
  /** Âges en jours, fermetures exceptionnelles déduites (C01-355). */
  receptionLastDays: number | null;
  cleaningTasks: number;
  cleaning: Completion;
  /** Postes de la semaine ou du mois : en place, jamais faits, oubliés (C01-353). */
  cleaningPeriodic: { total: number; neverDone: number; forgotten: readonly string[] };
  checklistTemplates: number;
  checklists: Completion;
  fryers: number;
  /** Friteuse contrôlée depuis le plus longtemps ; null si une friteuse n'a jamais été contrôlée. */
  oilLastDays: number | null;
  /** Son nom, s'il y a plusieurs friteuses. */
  oilFryer?: string | null;
  traceLastDays: number | null;
  /** Entamés ou préparations dont la DLC est dépassée et qui sont peut-être encore en cuisine. */
  openedExpired: number;
  coolingLate: number;
  /** Refroidi à temps, mais sans mesure de fin alors que le délai est passé. */
  coolingToEnd: number;
  /** Contrôles de produit commencés il y a plus de deux heures : un contrôle en cours n'est pas un oubli (C01-334). */
  productTempsLate: number;
  correctiveOpen: number;
  correctiveOldestDays: number | null;
  pest: {
    contract: boolean;
    contractExpired: boolean;
    late: boolean;
    /** Au moins un passage au registre (24 mois). */
    visited: boolean;
    /** Une date de prochain passage est connue (fréquence et départ renseignés). */
    scheduled: boolean;
    /** Activité au dernier passage ; null si personne ne l'a renseignée. */
    lastActivity: string | null;
  };
  lab: {
    contract: boolean;
    contractExpired: boolean;
    late: boolean;
    /** Analyses non conformes de l'année qu'aucune analyse conforme n'a suivies. */
    nonConform12m: number;
    /** Prélèvements de l'année, résultat rendu ou non. */
    visits12m: number;
    /** Résultats attendus depuis trop longtemps (C01-349). */
    overdueResults: number;
  };
  /** Plan de maîtrise sanitaire : validé une fois, inchangé depuis, revu dans l'année (C01-333). */
  pms: { validated: boolean; upToDate: boolean; reviewOverdue: boolean };
  /** Personnel actif, formés à l'hygiène, formés dont l'attestation est jointe (C01-333). */
  training: { staff: number; trained: number; proven: number };
  /** Plats à la carte, et ceux dont les allergènes restent à vérifier (C01-351). */
  allergens: { dishes: number; incomplete: number };
};

export type VisiteGap = {
  id: string;
  domain: VisiteDomain;
  severity: GapSeverity;
  /** Ce qui ne va pas, en une phrase simple. */
  title: string;
  /** Pourquoi l'inspecteur le relève. */
  why: string;
  /** Ce que l'équipe fait, concrètement. */
  todo: string;
  href: string;
  cta: string;
};
export type VisiteOk = { id: string; domain: VisiteDomain; title: string };
export type VisiteResult = { level: VisiteLevel; gaps: VisiteGap[]; ok: VisiteOk[]; checked: number };

export const SEVERITY_ORDER: Record<GapSeverity, number> = { urgent: 0, majeur: 1, mineur: 2, conseil: 3 };
export const severityLabel: Record<GapSeverity, string> = {
  urgent: "Urgent",
  majeur: "Important",
  mineur: "À reprendre",
  conseil: "Conseil",
};

export const pct = (c: Completion) =>
  c.expected ? Math.floor((Math.min(c.done, c.expected) * 100) / c.expected) : 100;
export const days = (n: number) => `${n} jour${n > 1 ? "s" : ""}`;
/** « 9 jours », ou « 9 jours d'activité » quand une fermeture exceptionnelle a été déduite. */
export const activeDays = (i: Pick<VisiteInput, "closureDeducted">, n: number) =>
  `${days(n)}${i.closureDeducted ? " d'activité" : ""}`;

/** Niveau d'après l'écart le plus grave (les conseils ne comptent pas). */
export function levelOf(gaps: readonly Pick<VisiteGap, "severity">[]): VisiteLevel {
  if (gaps.some((g) => g.severity === "urgent")) return "a_corriger_urgence";
  if (gaps.some((g) => g.severity === "majeur")) return "a_ameliorer";
  if (gaps.some((g) => g.severity === "mineur")) return "satisfaisant";
  return "tres_satisfaisant";
}

/** Un registre régulier, compté sur les jours où il était attendu (C01-340) : moins de 80 % fait = majeur, moins de 95 % = mineur. */
export function completionGap(
  c: Completion,
  base: Omit<VisiteGap, "severity" | "title"> & { what: string },
): VisiteGap | null {
  if (!c.expected) return null;
  const p = pct(c);
  if (p >= 95) return null;
  const { what, ...rest } = base;
  return {
    ...rest,
    severity: p < 80 ? "majeur" : "mineur",
    title: `${what} : ${p} % fait, ${days(c.missedDays)} sur ${c.expectedDays} avec un oubli`,
  };
}

/** Prépare une visite : les points à corriger et ceux qui sont en règle, remplis domaine par domaine. */
export function ouvrirVisite(i: VisiteInput, q: string) {
  const gaps: VisiteGap[] = [];
  const ok: VisiteOk[] = [];
  const equipments = `${i.equipment} équipement${i.equipment > 1 ? "s" : ""}`;
  const fryer = i.oilFryer ? ` (${i.oilFryer})` : "";
  const check = (gap: VisiteGap | null, good: VisiteOk | null) => {
    if (gap) gaps.push(gap);
    else if (good) ok.push(good);
  };
  return { i, q, gaps, ok, equipments, fryer, check };
}
export type Visite = ReturnType<typeof ouvrirVisite>;

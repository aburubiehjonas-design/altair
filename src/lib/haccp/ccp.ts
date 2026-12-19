/**
 * Méthode HACCP (HX-06, audit v0.610) : diagrammes de fabrication par famille de production et arbre de décision CCP.
 * Règles pures, sans base de données : la page, le PDF et les tests lisent les mêmes fonctions.
 *
 * - Familles de production : cuisson et service immédiat, préparations froides, liaison froide (cuit, refroidi, remis en
 *   température), liaison chaude (maintenu au chaud), produits décongelés. Sans choix du responsable, elles se déduisent des
 *   réglages (cellule ou méthode de refroidissement, maintien au chaud, congélateur).
 * - Arbre de décision simplifié (inspiré de l'arbre du Codex Alimentarius, 4 questions oui/non) :
 *   Q1 non → BPH ; Q2 oui → CCP ; Q3 non → BPH ; Q4 oui → PRPo ; Q4 non → CCP.
 * - Réponses types proposées par ALTAIR (guide de bonnes pratiques de la restauration comme référence), marquées « À valider »
 *   tant que le responsable ne les a pas enregistrées.
 * Dangers : B biologique, C chimique, P physique, A allergène.
 */
import { formatTemperature, PRODUCT_TEMP_KINDS, RECEPTION_CATEGORIES } from "./rules";
import { COOLING_LIMIT } from "./cooling";

export { CCP_QUESTIONS, decideCcp, type CcpClass } from "./ccp-tree";
import { decideCcp, type CcpClass } from "./ccp-tree";

type StepDef = {
  label: string;
  dangers: string;
  /** Limite critique et surveillance (registre ALTAIR) ; utiles surtout pour un CCP. */
  limit: string;
  monitoring: string;
  action: string;
};
const rule = (code: string) => PRODUCT_TEMP_KINDS.find((k) => k.code === code)?.rule ?? "-";
const receptionMax = (code: string) => {
  const c = RECEPTION_CATEGORIES.find((k) => k.code === code);
  return c?.max ? formatTemperature(c.max) : "-";
};

export const STEPS: Record<string, StepDef> = {
  reception: {
    label: "Réception",
    dangers: "B : chaîne du froid rompue · P : corps étrangers · C : emballage abîmé · A : allergène non déclaré",
    limit: `Frais ${receptionMax("frais_global")} max, surgelés ${receptionMax("surgele")} max`,
    monitoring: "Réceptions, à chaque livraison",
    action: "Refus ou isolement, fournisseur prévenu",
  },
  stockage_froid: {
    label: "Stockage au froid",
    dangers: "B : multiplication des microbes · A : contact entre produits",
    limit: "Plage réglée par équipement",
    monitoring: "Relevés, chaque jour",
    action: "Produits déplacés et évalués, réparateur appelé",
  },
  stockage_negatif: {
    label: "Stockage surgelé",
    dangers: "B : remontée en température",
    limit: `${formatTemperature("-18")} au plus`,
    monitoring: "Relevés, chaque jour",
    action: "Produits évalués, jetés si décongelés",
  },
  decongelation: {
    label: "Décongélation",
    dangers: "B : multiplication en surface",
    limit: "Au froid positif, DLC courte après décongélation",
    monitoring: "Étiquettes DLC (décongélation)",
    action: "Produit jeté si décongelé hors du froid",
  },
  lavage_vegetaux: {
    label: "Lavage des végétaux",
    dangers: "B : terre, microbes · P : corps étrangers · C : reste de produit de lavage",
    limit: "Lavage, désinfection et rinçage selon la fiche du produit",
    monitoring: "Listes de contrôle",
    action: "Relaver ; jeter si doute",
  },
  preparation: {
    label: "Préparation",
    dangers:
      "B : contamination croisée cru / cuit · A : contact allergènes · P : corps étrangers · C : produits d'entretien",
    limit: "-",
    monitoring: "Listes de contrôle, Nettoyage",
    action: "Produit jeté si doute",
  },
  cuisson: {
    label: "Cuisson",
    dangers: "B : survie des microbes",
    limit: `Cœur : ${rule("coeur_chaud")}`,
    monitoring: "Températures produit",
    action: "Cuisson prolongée",
  },
  refroidissement: {
    label: "Refroidissement rapide",
    dangers: "B : spores (Clostridium perfringens, Bacillus cereus)",
    limit: `De ${formatTemperature(COOLING_LIMIT.startTemp)} à moins de ${formatTemperature(COOLING_LIMIT.targetTemp)} en moins de ${COOLING_LIMIT.maxMinutes / 60} h`,
    monitoring: "Refroidissement, courbe mesurée",
    action: "Produit jeté si le délai est dépassé",
  },
  conservation_froid: {
    label: "Conservation au froid de la préparation",
    dangers: "B : multiplication des microbes",
    limit: "0 à 3 °C, jusqu'à la DLC de l'étiquette",
    monitoring: "Relevés, Étiquettes DLC",
    action: "Produit jeté à la date limite ou si la plage est dépassée",
  },
  remise_temperature: {
    label: "Remise en température",
    dangers: "B : survie et multiplication des microbes",
    limit: rule("remise_en_temperature"),
    monitoring: "Températures produit",
    action: "Prolonger ; jeter si le délai est dépassé",
  },
  maintien_chaud: {
    label: "Maintien au chaud",
    dangers: "B : multiplication des microbes",
    limit: `${formatTemperature("63")} au moins`,
    monitoring: "Relevés, Températures produit",
    action: "Réchauffer ou jeter selon la durée",
  },
  service: {
    label: "Service",
    dangers: "B : temps hors froid ou hors chaud · A : information du client",
    limit: "Le plus court possible",
    monitoring: "Allergènes (carte), Listes de contrôle",
    action: "Produit jeté si oublié hors froid",
  },
};

const T = true,
  F = false;
/** Réponses types : PRPo (mesure à surveiller, réduit plus loin), BPH, CCP. */
const A = {
  prpo: [T, F, T, T],
  bph: [T, F, F, F],
  ccpKill: [T, T, T, F],
  ccpLast: [T, F, T, F],
} as const;

export type FamilyDef = { code: string; label: string; steps: { step: string; defaults: readonly boolean[] }[] };
export const PRODUCTION_FAMILIES: readonly FamilyDef[] = [
  {
    code: "chaud_direct",
    label: "Cuisson et service immédiat",
    steps: [
      { step: "reception", defaults: A.prpo },
      { step: "stockage_froid", defaults: A.prpo },
      { step: "preparation", defaults: A.bph },
      { step: "cuisson", defaults: A.ccpKill },
      { step: "service", defaults: A.bph },
    ],
  },
  {
    code: "froid",
    label: "Préparations froides (crudités, tartares, desserts)",
    steps: [
      { step: "reception", defaults: A.ccpLast },
      { step: "stockage_froid", defaults: A.prpo },
      { step: "lavage_vegetaux", defaults: A.ccpKill },
      { step: "preparation", defaults: A.bph },
      { step: "conservation_froid", defaults: A.ccpLast },
      { step: "service", defaults: A.bph },
    ],
  },
  {
    code: "liaison_froide",
    label: "Cuit à l'avance, refroidi (liaison froide)",
    steps: [
      { step: "reception", defaults: A.prpo },
      { step: "stockage_froid", defaults: A.prpo },
      { step: "preparation", defaults: A.bph },
      { step: "cuisson", defaults: A.ccpKill },
      { step: "refroidissement", defaults: A.ccpLast },
      { step: "conservation_froid", defaults: A.prpo },
      { step: "remise_temperature", defaults: A.ccpKill },
      { step: "service", defaults: A.bph },
    ],
  },
  {
    code: "liaison_chaude",
    label: "Cuit à l'avance, maintenu au chaud",
    steps: [
      { step: "reception", defaults: A.prpo },
      { step: "stockage_froid", defaults: A.prpo },
      { step: "preparation", defaults: A.bph },
      { step: "cuisson", defaults: A.ccpKill },
      { step: "maintien_chaud", defaults: A.ccpLast },
      { step: "service", defaults: A.bph },
    ],
  },
  {
    code: "decongele",
    label: "Produits surgelés décongelés",
    steps: [
      { step: "reception", defaults: A.prpo },
      { step: "stockage_negatif", defaults: A.bph },
      { step: "decongelation", defaults: A.prpo },
      { step: "preparation", defaults: A.bph },
      { step: "cuisson", defaults: A.ccpKill },
      { step: "service", defaults: A.bph },
    ],
  },
];
export const FAMILY_CODES = PRODUCTION_FAMILIES.map((f) => f.code);
export const answerKey = (family: string, step: string) => `${family}:${step}`;

/** Familles déduites des réglages : toujours cuisson directe et froid ; les autres selon l'équipement. */
export function deduceFamilies(o: { equipmentKinds: readonly string[]; coolingMethods: number }): string[] {
  const k = new Set(o.equipmentKinds);
  const out = ["chaud_direct", "froid"];
  if (k.has("cellule") || o.coolingMethods > 0) out.push("liaison_froide");
  if (k.has("maintien_chaud")) out.push("liaison_chaude");
  if (k.has("congelateur") || k.has("chambre_negative")) out.push("decongele");
  return out;
}

/** Familles retenues : le choix du responsable s'il existe, sinon la déduction. Ordre de la liste de référence. */
export function resolveFamilies(chosen: readonly string[] | null | undefined, deduced: readonly string[]) {
  const pick = chosen?.length ? chosen : deduced;
  return { codes: FAMILY_CODES.filter((c) => pick.includes(c)), deduced: !chosen?.length };
}

export type DiagramStep = {
  step: string;
  label: string;
  dangers: string;
  answers: boolean[];
  cls: CcpClass;
  why: string;
  limit: string;
  monitoring: string;
  action: string;
};
export type Diagram = { family: string; label: string; confirmed: boolean; steps: DiagramStep[] };

/** Diagramme d'une famille, avec le classement de chaque étape (réponses enregistrées, sinon réponses types). */
export function buildDiagram(family: string, answers: Record<string, boolean[]> | null | undefined): Diagram | null {
  const f = PRODUCTION_FAMILIES.find((x) => x.code === family);
  if (!f) return null;
  let confirmed = true;
  const steps = f.steps.map(({ step, defaults }) => {
    const saved = answers?.[answerKey(family, step)];
    const ok = Array.isArray(saved) && saved.length === 4;
    if (!ok) confirmed = false;
    const a = ok ? saved.map(Boolean) : [...defaults];
    const d = STEPS[step]!;
    return {
      step,
      label: d.label,
      dangers: d.dangers,
      answers: a,
      ...decideCcp(a),
      limit: d.limit,
      monitoring: d.monitoring,
      action: d.action,
    };
  });
  return { family, label: f.label, confirmed, steps };
}

/** Réponses envoyées par le formulaire (case cochée = oui) pour une famille ; étapes inconnues ignorées. */
export function parseFamilyAnswers(family: string, has: (name: string) => boolean): Record<string, boolean[]> {
  const f = PRODUCTION_FAMILIES.find((x) => x.code === family);
  if (!f) return {};
  const out: Record<string, boolean[]> = {};
  for (const { step } of f.steps) out[answerKey(family, step)] = [0, 1, 2, 3].map((i) => has(`${step}.${i}`));
  return out;
}

/** Types, libellés et petites fonctions du plan de maîtrise sanitaire (voir `pms.ts`). */
import {
  CLEANING_FREQUENCIES,
  EQUIPMENT_KINDS,
  PRODUCT_TEMP_KINDS,
  RECEPTION_CATEGORIES,
  formatTemperature,
} from "./rules";

export type PmsStatus = "renseigne" | "a_valider" | "manquant";
export const PMS_STATUS_LABEL: Record<PmsStatus, string> = {
  renseigne: "Renseigné",
  a_valider: "À valider",
  manquant: "Donnée manquante",
};
/** Plan validé et inchangé : le responsable a adopté les textes types, plus rien n'est « à valider » (C01-337). */
export const pmsStatusLabel = (s: PmsStatus, adopted: boolean) =>
  adopted && s === "a_valider" ? "Validé" : PMS_STATUS_LABEL[s];

export type PmsBlock =
  | { kind: "text"; text: string }
  /** Texte type proposé par ALTAIR, à relire et adopter par le responsable. */
  | { kind: "verify"; text: string; href?: string; action?: string }
  /** Donnée absente : ce qui manque et où le régler. */
  | { kind: "missing"; text: string; href: string; action: string }
  /** Vie courante à traiter (action corrective ouverte) : le plan lui-même est complet. */
  | { kind: "todo"; text: string; href: string; action: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; columns: string[]; rows: string[][] }
  /** Consigne courte pour l'équipe qui utilise l'HACCP au quotidien. */
  | { kind: "team"; text: string };

export type PmsSection = { id: string; number: string; title: string; status: PmsStatus; blocks: PmsBlock[] };

export const WATER_SOURCES = [
  { code: "reseau_public", label: "Réseau public d'eau potable" },
  { code: "forage", label: "Puits ou forage privé" },
  { code: "autre", label: "Autre (préciser)" },
] as const;
export const waterSourceLabel = (c: string | null | undefined) =>
  WATER_SOURCES.find((w) => w.code === c)?.label ?? null;

export type PmsInput = {
  establishment: {
    name: string;
    company: string | null;
    addressLine: string | null;
    postalCode: string | null;
    city: string | null;
    siret: string | null;
    apeCode: string | null;
  };
  activity: {
    onSite: boolean | null;
    takeaway: boolean | null;
    delivery: boolean | null;
    seatingCapacity: number | null;
  } | null;
  profile: {
    responsibleName: string | null;
    waterSource: string | null;
    waterNote: string | null;
    wasteNote: string | null;
  } | null;
  equipment: {
    name: string;
    kind: string;
    location: string | null;
    tempTracked: boolean;
    tempMin: string | null;
    tempMax: string | null;
    readingsPerDay: number;
    serviceEveryMonths: number | null;
    servicePartner: string | null;
    sensor: boolean;
  }[];
  cleaning: { zone: string; tasks: { name: string; frequency: string; method: string | null }[] }[];
  checklists: { name: string; moment: string | null; items: number; dueBy: string | null }[];
  coolingMethods: {
    name: string;
    method: string;
    targetTemp: string;
    maxMinutes: number;
    maxQuantityKg: string | null;
  }[];
  shelfLife: {
    recipes: { name: string; days: number | null; storageNote: string | null }[];
    items: { name: string; days: number | null }[];
  };
  suppliers: { name: string; siret: string | null; family: string | null }[];
  /** Fournisseurs écrits à la main sur les contrôles à réception des 12 derniers mois, sans fiche (C01-179). */
  receptionSuppliers?: string[];
  pest: { provider: string; certibiocide: string | null; visitsPerYear: number | null; endsOn: string | null } | null;
  lab: { provider: string; visitsPerYear: number | null; endsOn: string | null } | null;
  /** Enregistrements des 30 derniers jours (annulés exclus). */
  records: { label: string; total: number; nonConform: number | null }[];
  corrective: { total: number; open: number };
  /** HX-06 : familles de production choisies (null = déduites des réglages) et réponses à l'arbre de décision CCP. */
  method?: { families: string[] | null; answers: Record<string, boolean[]> | null } | null;
  today: string;
};

export const fr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
/** Titre du tableau des fournisseurs notés à la réception : il suit les livraisons, hors empreinte du plan. */
export const PMS_RECEPTION_SUPPLIERS = "Fournisseur noté à la réception";
export const yesNo = (v: boolean | null | undefined) => (v === null || v === undefined ? null : v);
export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;
export const freqLabel = (c: string) => CLEANING_FREQUENCIES.find((f) => f.code === c)?.label ?? c;
export const kindLabel = (c: string) => EQUIPMENT_KINDS.find((k) => k.code === c)?.label ?? c;
export const COLD_KINDS = new Set([
  "refrigerateur",
  "chambre_positive",
  "congelateur",
  "chambre_negative",
  "vitrine",
  "saladette",
  "cellule",
]);
export const MOMENT: Record<string, string> = {
  ouverture: "à l'ouverture",
  service: "pendant le service",
  fermeture: "à la fermeture",
};
export const rule = (code: string) => PRODUCT_TEMP_KINDS.find((k) => k.code === code)!.rule;
export const receptionMax = (code: string) => {
  const c = RECEPTION_CATEGORIES.find((k) => k.code === code)!;
  return c.max ? formatTemperature(c.max) : "-";
};

export function statusOf(blocks: PmsBlock[]): PmsStatus {
  if (blocks.some((b) => b.kind === "missing")) return "manquant";
  if (blocks.some((b) => b.kind === "verify")) return "a_valider";
  return "renseigne";
}
export const section = (id: string, number: string, title: string, blocks: PmsBlock[]): PmsSection => ({
  id,
  number,
  title,
  status: statusOf(blocks),
  blocks,
});

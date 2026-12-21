/**
 * Plan de salle (lot 6, étape 1) : types d'éléments, tailles par défaut et contrôles purs (sans base de données),
 * partagés par l'éditeur (navigateur) et le service (serveur). Toutes les mesures sont en centimètres.
 */
export const FLOOR_KINDS = [
  { code: "table", label: "Table" },
  { code: "wall", label: "Mur" },
  { code: "bar", label: "Bar / comptoir" },
  { code: "door", label: "Porte" },
  { code: "window", label: "Fenêtre" },
  { code: "pillar", label: "Pilier" },
  { code: "plant", label: "Plante" },
  { code: "zone", label: "Zone" },
  { code: "text", label: "Texte" },
] as const;
export type FloorKind = (typeof FLOOR_KINDS)[number]["code"];

export const TABLE_SHAPES = [
  { code: "round", label: "Ronde" },
  { code: "square", label: "Carrée" },
  { code: "rect", label: "Rectangulaire" },
] as const;
export type TableShape = (typeof TABLE_SHAPES)[number]["code"];

/** Couleurs proposées pour les zones (terrasse, fumeur, privatisable…), lisibles en clair et en sombre. */
export const ZONE_COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#64748b"] as const;

export const ROOM_LIMITS = { min: 200, max: 10000 } as const;
export const ITEM_LIMITS = { min: 5, max: 10000, maxItems: 500, maxSeats: 40, labelMax: 24 } as const;

export interface FloorItemDraft {
  id?: string | null;
  kind: FloorKind;
  shape?: TableShape | null;
  label?: string | null;
  seats?: number | null;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  color?: string | null;
}

/** Normalise un angle en degrés entiers 0–359. */
export const normRotation = (deg: number) => ((Math.round(deg) % 360) + 360) % 360;

/** Numéros de table en double dans une liste (comparaison sans tenir compte des majuscules ni des espaces autour). */
export function duplicateLabels(items: Pick<FloorItemDraft, "kind" | "label">[]): string[] {
  const seen = new Map<string, number>();
  for (const i of items)
    if (i.kind === "table" && i.label?.trim()) {
      const k = i.label.trim().toLowerCase();
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
  return [...seen.entries()]
    .filter(([, n]) => n > 1)
    .map(([k]) => items.find((i) => i.label?.trim().toLowerCase() === k)!.label!.trim());
}

/** Capacité d'une salle : nombre de tables et de couverts. */
export function capacity(items: { kind: string; seats?: number | null }[]): { tables: number; seats: number } {
  let tables = 0,
    seats = 0;
  for (const i of items)
    if (i.kind === "table") {
      tables++;
      seats += i.seats ?? 0;
    }
  return { tables, seats };
}

/** Un élément est dans la salle si son centre est à l'intérieur. */
export const insideRoom = (i: Pick<FloorItemDraft, "x" | "y">, room: { widthCm: number; heightCm: number }) =>
  i.x >= 0 && i.y >= 0 && i.x <= room.widthCm && i.y <= room.heightCm;

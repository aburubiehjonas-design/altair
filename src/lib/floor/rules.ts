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

/** Taille par défaut d'un nouvel élément. */
export function defaultItem(kind: FloorKind, shape: TableShape = "round"): Omit<FloorItemDraft, "x" | "y" | "label"> {
  switch (kind) {
    case "table":
      if (shape === "rect") return { kind, shape, seats: 4, w: 140, h: 80, rotation: 0 };
      return {
        kind,
        shape,
        seats: shape === "round" ? 4 : 2,
        w: shape === "round" ? 90 : 75,
        h: shape === "round" ? 90 : 75,
        rotation: 0,
      };
    case "wall":
      return { kind, w: 300, h: 15, rotation: 0 };
    case "bar":
      return { kind, w: 400, h: 70, rotation: 0 };
    case "door":
      return { kind, w: 90, h: 15, rotation: 0 };
    case "window":
      return { kind, w: 150, h: 10, rotation: 0 };
    case "pillar":
      return { kind, w: 40, h: 40, rotation: 0 };
    case "plant":
      return { kind, w: 50, h: 50, rotation: 0 };
    case "zone":
      return { kind, w: 400, h: 300, rotation: 0, color: ZONE_COLORS[0] };
    case "text":
      return { kind, w: 200, h: 40, rotation: 0 };
  }
}

export const kindLabel = (k: string) => FLOOR_KINDS.find((x) => x.code === k)?.label ?? k;
export const shapeLabel = (s: string | null | undefined) => TABLE_SHAPES.find((x) => x.code === s)?.label ?? "";

/** Normalise un angle en degrés entiers 0–359. */
export const normRotation = (deg: number) => ((Math.round(deg) % 360) + 360) % 360;

/** Aimantation sur une grille (5 cm par défaut). */
export const snap = (v: number, step = 5) => Math.round(v / step) * step;

/** Numéro de table libre, proposé à l'ajout : le plus petit entier non utilisé. */
export function nextTableLabel(used: Iterable<string | null | undefined>): string {
  const taken = new Set([...used].filter(Boolean).map((l) => String(l).trim().toLowerCase()));
  for (let n = 1; n < 10_000; n++) if (!taken.has(String(n))) return String(n);
  return "";
}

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

/** Ordre d'affichage : zones en dessous, puis structure, puis tables, puis textes. */
const LAYER: Record<FloorKind, number> = {
  zone: 0,
  wall: 1,
  window: 1,
  door: 1,
  bar: 1,
  pillar: 1,
  plant: 1,
  table: 2,
  text: 3,
};
export const layerOf = (k: FloorKind) => LAYER[k] ?? 1;

/** Rectangle englobant d'un élément tourné (pour savoir s'il dépasse de la salle). */
export function boundingBox(i: Pick<FloorItemDraft, "x" | "y" | "w" | "h" | "rotation" | "kind" | "shape">) {
  if (i.kind === "table" && i.shape === "round")
    return { minX: i.x - i.w / 2, maxX: i.x + i.w / 2, minY: i.y - i.h / 2, maxY: i.y + i.h / 2 };
  const r = (i.rotation * Math.PI) / 180,
    c = Math.abs(Math.cos(r)),
    s = Math.abs(Math.sin(r));
  const hw = (i.w * c + i.h * s) / 2,
    hh = (i.w * s + i.h * c) / 2;
  return { minX: i.x - hw, maxX: i.x + hw, minY: i.y - hh, maxY: i.y + hh };
}

/** Tables qui se chevauchent (rectangles englobants), signalées dans l'éditeur sans bloquer l'enregistrement. */
export function overlappingTables(items: (FloorItemDraft & { key: string })[]): Set<string> {
  const tables = items.filter((i) => i.kind === "table").map((i) => ({ key: i.key, b: boundingBox(i) }));
  const out = new Set<string>();
  for (let a = 0; a < tables.length; a++)
    for (let b = a + 1; b < tables.length; b++) {
      const A = tables[a]!.b,
        B = tables[b]!.b;
      if (A.minX < B.maxX - 1 && B.minX < A.maxX - 1 && A.minY < B.maxY - 1 && B.minY < A.maxY - 1) {
        out.add(tables[a]!.key);
        out.add(tables[b]!.key);
      }
    }
  return out;
}

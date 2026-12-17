import type { CanvasItem } from "./floor-canvas";

/** Lignes `floor_items` → éléments dessinables (la clé est l'identifiant en base). */
export const toCanvas = (
  items: {
    id: string;
    kind: string;
    shape: string | null;
    label: string | null;
    seats: number | null;
    x: number;
    y: number;
    w: number;
    h: number;
    rotation: number;
    color: string | null;
  }[],
): CanvasItem[] =>
  items.map((i) => ({
    key: i.id,
    id: i.id,
    kind: i.kind as CanvasItem["kind"],
    shape: i.shape as CanvasItem["shape"],
    label: i.label,
    seats: i.seats,
    x: i.x,
    y: i.y,
    w: i.w,
    h: i.h,
    rotation: i.rotation,
    color: i.color,
  }));

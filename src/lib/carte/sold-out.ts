/**
 * Ma carte, plats épuisés (v0.379) : en plein service, un plat est marqué « Épuisé » en un geste ; la carte en ligne
 * (QR code sur les tables) le barre ce jour-là. Le lendemain (heure de Paris), tout redevient disponible sans rien faire.
 * Le PDF à imprimer n'est jamais touché. Règles pures, sans base ni navigateur.
 */
import { z } from "zod";
import { isPrice, type CardEdits, type CardItem } from "./rules";
import { allItems, current, drawOps, type CardLayout } from "./layout";

export type SoldOut = { day: string; ids: string[] };
export const MAX_SOLD_OUT = 200;

/** Jour de Paris « 2026-12-12 ». */
export const parisDay = (d: Date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

const schema = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), ids: z.array(z.string().regex(/^p\d+-\d+$/)).max(MAX_SOLD_OUT) });

/** Plats épuisés aujourd'hui : ceux d'un autre jour sont oubliés. */
export function soldOutToday(v: unknown, now: Date = new Date()): string[] {
  const p = schema.safeParse(v);
  if (!p.success || p.data.day !== parisDay(now)) return [];
  return [...new Set(p.data.ids)];
}

/** Ajoute ou retire un plat des épuisés du jour (repart de zéro si la liste date d'un autre jour). */
export function toggleSoldOut(v: unknown, id: string, on: boolean, now: Date = new Date()): SoldOut {
  const ids = soldOutToday(v, now).filter((x) => x !== id);
  if (on) ids.push(id);
  return { day: parisDay(now), ids: ids.slice(-MAX_SOLD_OUT) };
}

/** Un texte peut être marqué épuisé s'il n'est ni vide ni un prix seul (on marque le nom du plat). */
export const canSellOut = (text: string) => text.trim().length >= 2 && !isPrice(text);

export type SoldOutBox = { id: string; page: number; x: number; y: number; w: number; h: number; text: string };

/** Place actuelle (points PDF, depuis le haut gauche) de chaque plat épuisé, pour le barrer sur la carte en ligne. */
export function soldOutBoxes(items: CardItem[], edits: CardEdits, layout: CardLayout, ids: string[]): SoldOutBox[] {
  if (!ids.length) return [];
  const want = new Set(ids);
  const ops = new Map(drawOps(items, edits, layout).texts.map((t) => [t.id, t]));
  return allItems(items, layout).flatMap((it) => {
    if (!want.has(it.id)) return [];
    const cur = current(it, edits, layout);
    if (!cur.text.trim()) return [];
    const op = ops.get(it.id);
    const x = op?.x ?? cur.x, y = op?.y ?? cur.y, size = op?.size ?? it.size, w = op?.width ?? it.w;
    return [{ id: it.id, page: it.page, x, y: y - size * 0.9, w: Math.max(w, size), h: size * 1.15, text: cur.text }];
  });
}

/**
 * Ma carte, mise en page modifiée (v0.294) : en plus des textes modifiés, une version de la carte peut déplacer des textes
 * (un plat retiré fait remonter ceux du dessous, un plat déplacé change de place) et en ajouter (un nouveau plat copie
 * la police, la taille et la couleur d'un plat de la même rubrique). Règles pures, partagées par l'aperçu et le PDF.
 *
 * Dessin : pour chaque texte modifié ou déplacé, une pastille de la couleur du fond masque l'ancien texte à sa place
 * d'origine ; puis chaque texte modifié, déplacé ou ajouté est écrit à sa place actuelle. Toutes les pastilles d'abord,
 * tous les textes ensuite (un texte qui remonte à la place d'un plat retiré n'est jamais masqué).
 */
import { z } from "zod";
import { printable, textWidth } from "@/lib/affichage/rules";
import { MAX_ITEM_TEXT, fittedSize, itemText, placement, standardFace, type CardEdits, type CardFont, type CardItem } from "./rules";

/** Un texte ajouté a un numéro à partir de 100000 (`p1-100000`), jamais confondu avec un texte lu dans le PDF. */
export const ADDED_FROM = 100_000;
export const MAX_ADDED = 200;
export const isAddedId = (id: string) => Number(id.split("-")[1]) >= ADDED_FROM;

/**
 * Éditeur libre (v0.335, Jonas 11/12/2026 : « zoomer, déplacer les textes, ajouter… tout pour modifier ma carte comme je
 * le souhaite ») : déplacement horizontal (`dx`), style d'un texte d'origine (`style` : taille, couleur, gras, italique)
 * et formes ajoutées (`shapes` : trait ou rectangle plein, par exemple pour cacher une zone de la carte).
 */
export type ItemStyle = { size?: number; color?: string; bold?: boolean; italic?: boolean };
export type CardShape = { id: string; page: number; kind: "trait" | "rect"; x: number; y: number; w: number; h: number; color: string };
export type CardLayout = { moves: Record<string, number>; added: CardItem[]; dx?: Record<string, number>; style?: Record<string, ItemStyle>; shapes?: CardShape[] };
export const emptyLayout = (): CardLayout => ({ moves: {}, added: [] });
export const MAX_SHAPES = 100;
export const SHAPE_FROM = 200_000;

const hex = /^#[0-9a-f]{6}$/;
const addedSchema = z.object({
  id: z.string().regex(/^p\d+-\d+$/).refine(isAddedId, "Texte ajouté invalide"), page: z.number().int().min(1).max(8),
  x: z.number().finite(), y: z.number().finite(), w: z.number().finite().min(0), size: z.number().finite().min(1).max(500),
  font: z.object({ serif: z.boolean(), bold: z.boolean(), italic: z.boolean(), ref: z.string().max(120).regex(/^[\x21-\x7e]+$/).optional() }),
  color: z.string().regex(hex), bg: z.string().regex(hex), text: z.string().max(MAX_ITEM_TEXT), align: z.enum(["right", "center"]).optional(), room: z.number().finite().min(0).optional(),
});
const idRe = /^p\d+-\d+$/;
const styleSchema = z.object({ size: z.number().finite().min(1).max(500).optional(), color: z.string().regex(hex).optional(), bold: z.boolean().optional(), italic: z.boolean().optional() });
const shapeSchema = z.object({
  id: z.string().regex(/^s\d+-\d+$/), page: z.number().int().min(1).max(8), kind: z.enum(["trait", "rect"]),
  x: z.number().finite().min(-3000).max(6000), y: z.number().finite().min(-3000).max(6000), w: z.number().finite().min(1).max(6000), h: z.number().finite().min(0.2).max(6000), color: z.string().regex(hex),
});
export const cardLayoutSchema = z.object({
  moves: z.record(z.string().regex(idRe), z.number().finite().min(-3000).max(3000)).refine((r) => Object.keys(r).length <= 3000, "Trop de déplacements"),
  added: z.array(addedSchema).max(MAX_ADDED, `${MAX_ADDED} textes ajoutés au plus`),
  dx: z.record(z.string().regex(idRe), z.number().finite().min(-3000).max(3000)).refine((r) => Object.keys(r).length <= 3000, "Trop de déplacements").optional(),
  style: z.record(z.string().regex(idRe), styleSchema).refine((r) => Object.keys(r).length <= 3000, "Trop de styles").optional(),
  shapes: z.array(shapeSchema).max(MAX_SHAPES, `${MAX_SHAPES} formes au plus`).optional(),
});

/** Relecture (jsonb) : une mise en page illisible est ignorée, jamais appliquée au hasard. */
export function parseLayout(v: unknown): CardLayout {
  const p = cardLayoutSchema.safeParse(v ?? {});
  if (!p.success) return emptyLayout();
  const { moves, added, dx, style, shapes } = p.data;
  return { moves, added, ...(dx && Object.keys(dx).length ? { dx } : {}), ...(style && Object.keys(style).length ? { style } : {}), ...(shapes?.length ? { shapes } : {}) };
}

/** Ne garde que les déplacements de textes qui existent (et non nuls), arrondis au centième de point. */
export function cleanLayout(items: CardItem[], layout: CardLayout): CardLayout {
  const added = layout.added.filter((a) => isAddedId(a.id));
  const ids = new Set([...items.map((i) => i.id), ...added.map((a) => a.id)]);
  const moves: Record<string, number> = {}, dx: Record<string, number> = {}, style: Record<string, ItemStyle> = {};
  for (const [id, dy] of Object.entries(layout.moves)) {
    const r = Math.round(dy * 100) / 100;
    if (ids.has(id) && r !== 0) moves[id] = r;
  }
  for (const [id, v] of Object.entries(layout.dx ?? {})) {
    const r = Math.round(v * 100) / 100;
    if (ids.has(id) && !isAddedId(id) && r !== 0) dx[id] = r;
  }
  for (const [id, st] of Object.entries(layout.style ?? {})) {
    if (!ids.has(id) || isAddedId(id)) continue;
    const c = Object.fromEntries(Object.entries(st).filter(([, v]) => v !== undefined)) as ItemStyle;
    if (Object.keys(c).length) style[id] = c;
  }
  const shapes = (layout.shapes ?? []).map((sh) => ({ ...sh, x: r2(sh.x), y: r2(sh.y), w: r2(sh.w), h: r2(sh.h) }));
  return { moves, added, ...(Object.keys(dx).length ? { dx } : {}), ...(Object.keys(style).length ? { style } : {}), ...(shapes.length ? { shapes } : {}) };
}
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Police d'un texte avec son style (gras, italique) appliqué. */
export function styledFont(it: CardItem, layout: CardLayout): CardFont {
  const st = layout.style?.[it.id];
  if (!st) return it.font;
  const bold = st.bold ?? it.font.bold, italic = st.italic ?? it.font.italic;
  if (bold === it.font.bold && italic === it.font.italic) return it.font;
  // Gras ou italique changé : la police d'origine (une seule graisse) ne convient plus, police standard la plus proche.
  return { serif: it.font.serif, bold, italic };
}

/** Tous les textes de la version : ceux du PDF puis les ajoutés. */
export const allItems = (items: CardItem[], layout: CardLayout) => [...items, ...layout.added];

/** Place actuelle d'un texte (déplacement appliqué) et texte affiché. */
export function current(it: CardItem, edits: CardEdits, layout: CardLayout): CardItem {
  const dy = layout.moves[it.id] ?? 0, dx = layout.dx?.[it.id] ?? 0;
  return { ...it, x: it.x + dx, y: it.y + dy, text: itemText(it, edits) };
}

export type DrawState = "edited" | "moved" | "added";
export type ShapeOp = CardShape;
export type MaskOp = { page: number; x: number; y: number; w: number; h: number; color: string };
export type TextOp = { id: string; page: number; x: number; y: number; size: number; font: CardFont; color: string; text: string; width: number; state: DrawState };

type Measure = (text: string, size: number, font: CardFont) => number;
const defaultMeasure: Measure = (t, size, f) => textWidth(t, size, standardFace(f));

/**
 * Ce qu'il faut dessiner par-dessus la page d'origine. `measure` : largeur d'un texte (métriques de l'aperçu par défaut,
 * celles de la police embarquée pour le PDF).
 */
export function drawOps(items: CardItem[], edits: CardEdits, layout: CardLayout, measure: Measure = defaultMeasure): { masks: MaskOp[]; shapes: ShapeOp[]; texts: TextOp[] } {
  const masks: MaskOp[] = [], texts: TextOp[] = [];
  for (const it of allItems(items, layout)) {
    const added = isAddedId(it.id);
    const dy = layout.moves[it.id] ?? 0, dx = added ? 0 : layout.dx?.[it.id] ?? 0;
    const st = added ? undefined : layout.style?.[it.id];
    const text = printable(itemText(it, edits)).replace(/\n/g, " ");
    const styled = !!st && Object.keys(st).length > 0;
    const edited = !added && (text !== it.text || styled);
    const moved = dx !== 0 || dy !== 0;
    if (!added && !edited && !moved) continue;
    const font = styledFont(it, layout);
    const size = added ? it.size : st?.size ?? fittedSize(it, text);
    const width = text ? measure(text, size, font) : 0;
    if (!added) {
      // Ancien texte masqué à sa place d'origine (et la place du nouveau texte s'il reste sur la même ligne).
      const { box } = moved ? placement(it, it.w) : placement(it, width);
      masks.push({ page: it.page, ...box, color: it.bg });
    }
    if (!text) continue;
    const { drawX } = placement({ ...it, x: it.x + dx, y: it.y + dy }, width);
    texts.push({ id: it.id, page: it.page, x: drawX, y: it.y + dy, size, font, color: st?.color ?? it.color, text, width, state: added ? "added" : edited ? "edited" : "moved" });
  }
  return { masks, shapes: [...(layout.shapes ?? [])], texts };
}

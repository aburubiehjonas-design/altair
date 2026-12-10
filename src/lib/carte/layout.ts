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

export type CardLayout = { moves: Record<string, number>; added: CardItem[] };
export const emptyLayout = (): CardLayout => ({ moves: {}, added: [] });

const hex = /^#[0-9a-f]{6}$/;
const addedSchema = z.object({
  id: z.string().regex(/^p\d+-\d+$/).refine(isAddedId, "Texte ajouté invalide"), page: z.number().int().min(1).max(8),
  x: z.number().finite(), y: z.number().finite(), w: z.number().finite().min(0), size: z.number().finite().min(1).max(500),
  font: z.object({ serif: z.boolean(), bold: z.boolean(), italic: z.boolean(), ref: z.string().max(120).regex(/^[\x21-\x7e]+$/).optional() }),
  color: z.string().regex(hex), bg: z.string().regex(hex), text: z.string().max(MAX_ITEM_TEXT), align: z.enum(["right", "center"]).optional(), room: z.number().finite().min(0).optional(),
});
export const cardLayoutSchema = z.object({
  moves: z.record(z.string().regex(/^p\d+-\d+$/), z.number().finite().min(-3000).max(3000)).refine((r) => Object.keys(r).length <= 3000, "Trop de déplacements"),
  added: z.array(addedSchema).max(MAX_ADDED, `${MAX_ADDED} textes ajoutés au plus`),
});

/** Relecture (jsonb) : une mise en page illisible est ignorée, jamais appliquée au hasard. */
export function parseLayout(v: unknown): CardLayout {
  const p = cardLayoutSchema.safeParse(v ?? {});
  return p.success ? { moves: p.data.moves, added: p.data.added } : emptyLayout();
}

/** Ne garde que les déplacements de textes qui existent (et non nuls), arrondis au centième de point. */
export function cleanLayout(items: CardItem[], layout: CardLayout): CardLayout {
  const added = layout.added.filter((a) => isAddedId(a.id));
  const ids = new Set([...items.map((i) => i.id), ...added.map((a) => a.id)]);
  const moves: Record<string, number> = {};
  for (const [id, dy] of Object.entries(layout.moves)) {
    const r = Math.round(dy * 100) / 100;
    if (ids.has(id) && r !== 0) moves[id] = r;
  }
  return { moves, added };
}

/** Tous les textes de la version : ceux du PDF puis les ajoutés. */
export const allItems = (items: CardItem[], layout: CardLayout) => [...items, ...layout.added];

/** Place actuelle d'un texte (déplacement appliqué) et texte affiché. */
export function current(it: CardItem, edits: CardEdits, layout: CardLayout): CardItem {
  const dy = layout.moves[it.id] ?? 0;
  return { ...it, y: it.y + dy, text: itemText(it, edits) };
}

export type DrawState = "edited" | "moved" | "added";
export type MaskOp = { page: number; x: number; y: number; w: number; h: number; color: string };
export type TextOp = { id: string; page: number; x: number; y: number; size: number; font: CardFont; color: string; text: string; width: number; state: DrawState };

type Measure = (text: string, size: number, font: CardFont) => number;
const defaultMeasure: Measure = (t, size, f) => textWidth(t, size, standardFace(f));

/**
 * Ce qu'il faut dessiner par-dessus la page d'origine. `measure` : largeur d'un texte (métriques de l'aperçu par défaut,
 * celles de la police embarquée pour le PDF).
 */
export function drawOps(items: CardItem[], edits: CardEdits, layout: CardLayout, measure: Measure = defaultMeasure): { masks: MaskOp[]; texts: TextOp[] } {
  const masks: MaskOp[] = [], texts: TextOp[] = [];
  for (const it of allItems(items, layout)) {
    const added = isAddedId(it.id);
    const dy = layout.moves[it.id] ?? 0;
    const text = printable(itemText(it, edits)).replace(/\n/g, " ");
    const edited = !added && text !== it.text;
    if (!added && !edited && !dy) continue;
    const size = added ? it.size : fittedSize(it, text);
    const width = text ? measure(text, size, it.font) : 0;
    if (!added) {
      // Ancien texte masqué à sa place d'origine (et la place du nouveau texte s'il reste sur la même ligne).
      const { box } = dy ? placement(it, it.w) : placement(it, width);
      masks.push({ page: it.page, ...box, color: it.bg });
    }
    if (!text) continue;
    const { drawX } = placement({ ...it, y: it.y + dy }, width);
    texts.push({ id: it.id, page: it.page, x: drawX, y: it.y + dy, size, font: it.font, color: it.color, text, width, state: added ? "added" : edited ? "edited" : "moved" });
  }
  return { masks, texts };
}

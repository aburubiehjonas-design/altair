import { DUREE_SAISIE_MS } from "@/lib/web/saisie-gardee";
import { PREFIXE_BROUILLON_XHS } from "@/lib/web/cle-saisie";
import { isKind, type XhsKind } from "./rules";

/**
 * Publication Xiaohongshu commencée (appli MARKETING, tour 14) : gardée dans l'onglet pendant 30 minutes. L'éditeur n'est pas
 * un formulaire classique, `KeepInput` ne le voit pas : texte, hashtags et photos étaient perdus en changeant d'onglet.
 */
export type XhsBrouillon = {
  kind: XhsKind;
  dishId: string;
  ownZh: string;
  menuId: string;
  event: { code: string; day: string; time: string };
  closure: { from: string; to: string };
  title: string;
  body: string;
  tags: string[];
  media: string[];
  day: string;
  time: string;
  /** Empreinte de la publication quand la personne a commencé à la modifier : un collègue a pu la réécrire depuis. */
  vue?: string;
};

export const cleBrouillon = (establishmentId: string, postId: string | null) =>
  `${PREFIXE_BROUILLON_XHS}${establishmentId}:${postId ?? "nouveau"}`;

const textes = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** Brouillon encore valable, sinon null (illisible, trop vieux, jour de publication passé). */
export function lireBrouillon(brut: string | null, now: number, today: string): XhsBrouillon | null {
  if (!brut) return null;
  try {
    const { at, b } = JSON.parse(brut) as { at: number; b: XhsBrouillon };
    if (!(now - at >= 0 && now - at < DUREE_SAISIE_MS) || !isKind(b.kind)) return null;
    const simples = [b.dishId, b.ownZh, b.menuId, b.title, b.body, b.day, b.time];
    const dates = [b.event.code, b.event.day, b.event.time, b.closure.from, b.closure.to];
    if (![...simples, ...dates].every((x) => typeof x === "string") || !textes(b.tags) || !textes(b.media)) return null;
    if (b.vue !== undefined && typeof b.vue !== "string") return null;
    return b.day && b.day < today ? null : b;
  } catch {
    return null;
  }
}

export const ecrireBrouillon = (b: XhsBrouillon, now: number) => JSON.stringify({ at: now, b });

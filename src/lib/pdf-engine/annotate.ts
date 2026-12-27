/**
 * ALTAÏR PDF, outil « Modifier » (v0.683) : règles pures des ajouts posés sur les pages (texte, surlignage, dessin,
 * forme, signature dessinée, masque blanc). Le navigateur envoie les ajouts en fractions de la page telle qu'elle est
 * affichée (0 à 1, origine en haut à gauche) ; le serveur les convertit en points PDF (zone visible, rotation comprise)
 * puis pdf-lib les dessine par-dessus le contenu, sans rien déplacer. Le document d'origine n'est jamais modifié.
 * Le contenu des ajouts est une donnée de l'utilisateur : jamais interprété, seulement dessiné.
 */
import { PdfEngineError } from "./exec";

/** Couleurs proposées (les seules acceptées). */
export const EDIT_COLORS: Record<"noir" | "bleu" | "rouge" | "vert" | "jaune", [number, number, number]> = {
  noir: [0.07, 0.09, 0.15],
  bleu: [0.05, 0.22, 0.45],
  rouge: [0.75, 0.15, 0.12],
  vert: [0.1, 0.45, 0.25],
  jaune: [1, 0.85, 0.1],
};
export type EditColor = keyof typeof EDIT_COLORS;

type Box = { x: number; y: number; w: number; h: number };
export type Edit =
  | { t: "texte"; p: number; x: number; y: number; s: number; c: EditColor; v: string }
  | ({ t: "surligner"; p: number; c: EditColor } & Box)
  | ({ t: "forme"; p: number; c: EditColor; e: number } & Box)
  | ({ t: "masquer"; p: number } & Box)
  | { t: "dessin"; p: number; c: EditColor; e: number; pts: [number, number][][] }
  /** Note à l'écran (annotation PDF standard). */
  | { t: "note"; p: number; x: number; y: number; c: EditColor; v: string }
  /** Image ajoutée : `i` = rang parmi les images envoyées avec le document. */
  | ({ t: "image"; p: number; i: number } & Box)
  /** Image du document (`k` = son rang sur la page) déplacée ou redimensionnée, remplacée (`i`) ou retirée (`d`). */
  | ({ t: "image-doc"; p: number; k: number; i?: number; d?: boolean } & Box)
  /** Champ de formulaire rempli (`n` = nom du champ ; case = état du cadre coché, « 1 » pour une case seule ; `q` = ce que montre la liste des ajouts). */
  | { t: "champ"; p: number; n: string; v: string; q?: string }
  /** Ligne déjà écrite dans le PDF, réécrite dans sa police (`f` = police, `o` = texte d'origine, `k` = couleur). */
  | ({ t: "remplacer"; p: number; v: string; o: string; f: string; s: number; k: string; a: "g" | "c" | "d" } & Box);

export const EDIT_LIMITS = { edits: 500, points: 20000, text: 500, json: 400_000 } as const;

const frac = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
const fracBox = (o: Record<string, unknown>) =>
  frac(o.x) && frac(o.y) && frac(o.w) && frac(o.h) && (o.w as number) > 0 && (o.h as number) > 0;
const color = (v: unknown): v is EditColor => typeof v === "string" && Object.hasOwn(EDIT_COLORS, v);
const num = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

/** Lit et vérifie les ajouts envoyés par le navigateur ; tout ce qui sort des règles est refusé. Règle pure. */
export function parseEdits(json: string, pages: number): Edit[] {
  if (!json || json.length > EDIT_LIMITS.json) throw new PdfEngineError("Ajouts illisibles ou trop nombreux.");
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new PdfEngineError("Ajouts illisibles : recommencez.");
  }
  if (!Array.isArray(raw) || raw.length === 0) throw new PdfEngineError("Ajoutez d'abord quelque chose sur une page.");
  if (raw.length > EDIT_LIMITS.edits) throw new PdfEngineError(`${EDIT_LIMITS.edits} ajouts au plus.`);
  let points = 0;
  const out: Edit[] = [];
  for (const item of raw) {
    const o = (item ?? {}) as Record<string, unknown>;
    const bad = () => new PdfEngineError("Un ajout est incomplet : recommencez-le.");
    if (!Number.isInteger(o.p) || (o.p as number) < 1 || (o.p as number) > pages) throw bad();
    const p = o.p as number;
    switch (o.t) {
      case "texte": {
        const v = typeof o.v === "string" ? o.v.replace(/\r\n?/g, "\n").slice(0, EDIT_LIMITS.text) : "";
        if (!v.trim() || !frac(o.x) || !frac(o.y) || !num(o.s, 4, 96) || !color(o.c)) throw bad();
        out.push({ t: "texte", p, x: o.x as number, y: o.y as number, s: o.s as number, c: o.c, v });
        break;
      }
      case "surligner":
      case "masquer":
      case "forme": {
        if (!fracBox(o)) throw bad();
        const box = { x: o.x as number, y: o.y as number, w: o.w as number, h: o.h as number };
        if (o.t === "masquer") out.push({ t: "masquer", p, ...box });
        else if (!color(o.c)) throw bad();
        else if (o.t === "surligner") out.push({ t: "surligner", p, c: o.c, ...box });
        else if (!num(o.e, 0.5, 12)) throw bad();
        else out.push({ t: "forme", p, c: o.c, e: o.e as number, ...box });
        break;
      }
      case "dessin": {
        if (!color(o.c) || !num(o.e, 0.5, 12) || !Array.isArray(o.pts) || !o.pts.length) throw bad();
        const strokes: [number, number][][] = [];
        for (const s of o.pts as unknown[]) {
          if (!Array.isArray(s) || !s.length) throw bad();
          const stroke: [number, number][] = [];
          for (const pt of s as unknown[]) {
            if (!Array.isArray(pt) || pt.length !== 2 || !frac(pt[0]) || !frac(pt[1])) throw bad();
            stroke.push([pt[0] as number, pt[1] as number]);
          }
          points += stroke.length;
          strokes.push(stroke);
        }
        if (points > EDIT_LIMITS.points) throw new PdfEngineError("Dessin trop détaillé : simplifiez-le.");
        out.push({ t: "dessin", p, c: o.c, e: o.e as number, pts: strokes });
        break;
      }
      case "note": {
        const v = typeof o.v === "string" ? o.v.replace(/\r\n?/g, "\n").slice(0, EDIT_LIMITS.text) : "";
        if (!v.trim() || !frac(o.x) || !frac(o.y) || !color(o.c)) throw bad();
        out.push({ t: "note", p, x: o.x as number, y: o.y as number, c: o.c, v });
        break;
      }
      case "image":
      case "image-doc": {
        const box = { x: o.x as number, y: o.y as number, w: o.w as number, h: o.h as number };
        const rank = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 10_000;
        if (o.t === "image") {
          if (!fracBox(o) || !rank(o.i)) throw bad();
          out.push({ t: "image", p, i: o.i, ...box });
          break;
        }
        // Une image du document peut dépasser de la page (fond à bords perdus) : son cadre n'est pas borné à 0-1.
        const near = (v: unknown) => num(v, -20, 20);
        if (!rank(o.k) || !near(o.x) || !near(o.y) || !num(o.w, 0.001, 40) || !num(o.h, 0.001, 40)) throw bad();
        if (o.i !== undefined && !rank(o.i)) throw bad();
        out.push({
          t: "image-doc",
          p,
          k: o.k,
          ...(o.i !== undefined ? { i: o.i as number } : {}),
          ...(o.d === true ? { d: true } : {}),
          ...box,
        });
        break;
      }
      case "champ": {
        if (typeof o.n !== "string" || !o.n || o.n.length > 1000 || typeof o.v !== "string") throw bad();
        out.push({ t: "champ", p, n: o.n, v: o.v.replace(/\r\n?/g, "\n").slice(0, 2000) });
        break;
      }
      case "remplacer": {
        const v = typeof o.v === "string" ? o.v.replace(/\s+/g, " ").trim().slice(0, EDIT_LIMITS.text) : null;
        const orig = typeof o.o === "string" ? o.o.slice(0, 2000) : "";
        const font = typeof o.f === "string" ? o.f.slice(0, 200) : "";
        if (v === null || !orig || !font || !fracBox(o) || !num(o.s, 2, 300)) throw bad();
        if (typeof o.k !== "string" || !/^#[0-9a-f]{6}$/i.test(o.k)) throw bad();
        const box = { x: o.x as number, y: o.y as number, w: o.w as number, h: o.h as number };
        const a = o.a === "c" || o.a === "d" ? o.a : "g";
        out.push({ t: "remplacer", p, v, o: orig, f: font, s: o.s as number, k: o.k.toLowerCase(), a, ...box });
        break;
      }
      default:
        throw bad();
    }
  }
  return out;
}

/**
 * Fraction de la page affichée (origine en haut à gauche, rotation de la page appliquée) vers un point PDF
 * (origine en bas à gauche de la page non tournée). `box` = zone visible (CropBox), `rot` = /Rotate (0, 90, 180, 270).
 * Règle pure.
 */
export function toPdfPoint(
  fx: number,
  fy: number,
  box: { x: number; y: number; width: number; height: number },
  rot: number,
): { x: number; y: number } {
  const r = ((rot % 360) + 360) % 360;
  const { x, y, width: w, height: h } = box;
  if (r === 90) return { x: x + fy * w, y: y + fx * h };
  if (r === 180) return { x: x + (1 - fx) * w, y: y + fy * h };
  if (r === 270) return { x: x + (1 - fy) * w, y: y + (1 - fx) * h };
  return { x: x + fx * w, y: y + (1 - fy) * h };
}

/** Taille affichée de la page en points (largeur, hauteur), rotation comprise. Règle pure. */
export function shownSize(box: { width: number; height: number }, rot: number): { w: number; h: number } {
  const r = ((rot % 360) + 360) % 360;
  return r === 90 || r === 270 ? { w: box.height, h: box.width } : { w: box.width, h: box.height };
}

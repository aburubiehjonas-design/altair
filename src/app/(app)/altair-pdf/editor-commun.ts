/** Ce que partagent les morceaux de l'éditeur PDF : outils, couleurs, polices et repères d'une ligne. */
import {
  Eraser,
  Highlighter,
  ImagePlus,
  ListChecks,
  MousePointer2,
  PenLine,
  Signature,
  Square,
  StickyNote,
  TextCursorInput,
  Type,
} from "lucide-react";
import type { Edit, EditColor } from "@/lib/pdf-engine/annotate";
import type { TextLine } from "@/lib/pdf-engine/text-edit";
import { type Movable } from "./editor-items";

export type Mode =
  | "corriger"
  | "choisir"
  | "texte"
  | "image"
  | "note"
  | "champ"
  | "surligner"
  | "dessin"
  | "forme"
  | "signer"
  | "masquer";
export const MODES: { mode: Mode; label: string; Icon: typeof Type }[] = [
  { mode: "corriger", label: "Modifier le texte", Icon: TextCursorInput },
  { mode: "choisir", label: "Déplacer", Icon: MousePointer2 },
  { mode: "champ", label: "Remplir", Icon: ListChecks },
  { mode: "texte", label: "Texte", Icon: Type },
  { mode: "image", label: "Image", Icon: ImagePlus },
  { mode: "signer", label: "Signer", Icon: Signature },
  { mode: "note", label: "Note", Icon: StickyNote },
  { mode: "surligner", label: "Surligner", Icon: Highlighter },
  { mode: "dessin", label: "Dessiner", Icon: PenLine },
  { mode: "forme", label: "Forme", Icon: Square },
  { mode: "masquer", label: "Masquer", Icon: Eraser },
];
/** Modes où le doigt trace sur la page ; dans les autres, il la fait défiler. */
export const DRAWS = new Set<Mode>(["surligner", "dessin", "forme", "masquer"]);
export const COLORED = new Set<Mode>(["texte", "note", "surligner", "dessin", "forme", "signer"]);
/** Mêmes couleurs que le serveur (EDIT_COLORS), en CSS. */
export const CSS: Record<EditColor, string> = {
  noir: "#121727",
  bleu: "#0d3873",
  rouge: "#bf261f",
  vert: "#1a7340",
  jaune: "#ffd91a",
};
export const HINT: Record<Mode, string> = {
  corriger:
    "Touchez une ligne du PDF pour la corriger : elle est réécrite à la même place, dans la police du document, sur le fond d'origine.",
  choisir:
    "Touchez un ajout ou une image du document : glissez pour déplacer, tirez le rond pour changer la taille, ou retirez.",
  champ: "Ce document est un formulaire : remplissez les cadres bleus.",
  image: "Choisissez une image (JPEG, PNG ou WebP) : elle se pose au milieu de la page, puis vous la placez.",
  note: "Touchez la page pour poser une note, visible en ouvrant le PDF.",
  texte: "Touchez la page pour écrire.",
  surligner: "Glissez sur la ligne à surligner.",
  dessin: "Dessinez sur la page.",
  forme: "Glissez pour tracer un cadre.",
  signer: "Signez dans le cadre, puis touchez la page pour la placer.",
  masquer: "Glissez pour couvrir d'un rectangle blanc (le texte reste dessous : « Caviarder » le supprime).",
};

export const editLabel = (e: Edit) =>
  ({
    texte: "Texte",
    surligner: "Surlignage",
    dessin: "Dessin",
    forme: "Cadre",
    masquer: "Masque",
    remplacer: "Texte corrigé",
    note: "Note",
    image: "Image",
    "image-doc": e.t === "image-doc" && e.d ? "Image retirée" : "Image modifiée",
    champ: "Champ",
  })[e.t] + `, page ${e.p}`;

export type Typed = Extract<Movable, { t: "texte" | "note" }>;
export const iconButton =
  "grid h-11 w-11 place-items-center rounded-btn hover:bg-surface-2 disabled:opacity-30 lg:h-10 lg:w-10";

/** Largeur d'une ligne en Helvetica, taille 1 (même police que le PDF enregistré). */
export function measure(line: string): number {
  const g = (measure.canvas ??= document.createElement("canvas")).getContext("2d");
  if (!g) return line.length * 0.55;
  g.font = "100px Helvetica, Arial, sans-serif";
  return g.measureText(line).width / 100;
}
measure.canvas = undefined as HTMLCanvasElement | undefined;

export const ZOOMS = [1, 1.5, 2, 3];

export const lineKey = (p: number, l: { x: number; y: number }) => `${p}:${l.x.toFixed(4)}:${l.y.toFixed(4)}`;

/** Famille CSS la plus proche pour l'aperçu (le PDF, lui, garde la vraie police). */
export function cssFont(name: string): string {
  const fam = name
    .replace(/^[A-Z]{6}\+/, "")
    .split("-")[0]!
    .replace(/([a-z])([A-Z])/g, "$1 $2");
  const serif =
    /serif|times|garamond|georgia|playfair|lora|baskerville|didot|bodoni|roman/i.test(name) && !/sans/i.test(name);
  return `"${fam}", ${serif ? "Georgia, 'Times New Roman', serif" : "Helvetica, Arial, sans-serif"}`;
}

/** Couleur du fond juste à gauche de la ligne, lue sur l'image de la page (aperçu seulement). */
export function sampleFill(img: HTMLImageElement, l: TextLine): string {
  try {
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g) return "#ffffff";
    g.drawImage(img, 0, 0);
    const x = Math.max(0, Math.floor(l.x * c.width) - 3);
    const y = Math.min(c.height - 1, Math.floor((l.y + l.h / 2) * c.height));
    const [r, gr, b] = g.getImageData(x, y, 1, 1).data;
    return `rgb(${r}, ${gr}, ${b})`;
  } catch {
    return "#ffffff";
  }
}

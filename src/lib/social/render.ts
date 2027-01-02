/**
 * Dessin côté serveur d'un visuel du Studio (même mise en page et même peinture que le navigateur), pour que les
 * publications préparées automatiquement aient leur image sans que personne n'ouvre ALTAIR.
 * Bibliothèque : @napi-rs/canvas (Skia, binaire précompilé, aucun service externe). Si elle ou les polices manquent
 * sur la machine, le rendu renvoie null et le navigateur reste le recours (K-208).
 */
import { existsSync } from "node:fs";
import { layoutVisual } from "@/lib/studio/mise-en-page";
import type { Brand, StudioFormat, StudioTemplate } from "@/lib/studio/rules";
import { parseContent } from "@/lib/studio/content-schema";
import { canvasMeasure, paint, type StudioImages } from "@/lib/studio/paint";
import { imageLooksWhole } from "@/lib/social/rules";
import { loadImageSafe } from "@/lib/images/safe-image";

type CanvasModule = typeof import("@napi-rs/canvas");
let mod: CanvasModule | null | undefined;

/** Gras et italique se déclarent, comme avec `@font-face` : sans eux, le dernier fichier d'une famille sert à tous ses textes. */
const face = (path: string) => ({
  weight: path.includes("Bold") ? "700" : "400",
  style: path.includes("Italic") ? ("italic" as const) : ("normal" as const),
});

/**
 * Polices libres présentes sur le serveur (paquets Debian fonts-liberation et fonts-dejavu-core), enregistrées sous les
 * noms demandés par les modèles du Studio : Liberation a les mêmes largeurs que Times et Arial/Helvetica.
 */
const FONT_FILES: { path: string; family: string[] }[] = [
  {
    path: "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
    family: ["Georgia", "Times New Roman", "Didot", "Bodoni 72", "Bodoni MT", "serif"],
  },
  {
    path: "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf",
    family: ["Georgia", "Times New Roman", "Didot", "Bodoni 72", "Bodoni MT", "serif"],
  },
  {
    path: "/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf",
    family: ["Georgia", "Times New Roman", "Didot", "Bodoni 72", "Bodoni MT", "serif"],
  },
  {
    path: "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    family: ["Helvetica Neue", "Helvetica", "Arial", "sans-serif"],
  },
  {
    path: "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    family: ["Helvetica Neue", "Helvetica", "Arial", "sans-serif"],
  },
  {
    path: "/usr/share/fonts/truetype/liberation/LiberationSans-Italic.ttf",
    family: ["Helvetica Neue", "Helvetica", "Arial", "sans-serif"],
  },
  { path: "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf", family: ["serif"] },
  { path: "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", family: ["sans-serif"] },
];

/** Module de dessin, polices enregistrées ; null si le serveur ne peut pas dessiner. */
export async function canvasModule(): Promise<CanvasModule | null> {
  if (mod !== undefined) return mod;
  try {
    const m = await import("@napi-rs/canvas");
    let fonts = 0;
    for (const f of FONT_FILES) {
      if (!existsSync(/* turbopackIgnore: true */ f.path)) continue;
      for (const name of f.family) if (m.GlobalFonts.registerFromPath(f.path, name, face(f.path))) fonts++;
    }
    // Sans aucune police, le texte ne s'afficherait pas : on préfère laisser le navigateur dessiner.
    mod = fonts > 0 || m.GlobalFonts.families.length > 0 ? m : null;
    if (!mod) console.warn("[réseaux sociaux] aucune police sur le serveur : images dessinées par le navigateur");
  } catch (e) {
    console.warn("[réseaux sociaux] dessin côté serveur indisponible", e instanceof Error ? e.message : e);
    mod = null;
  }
  return mod;
}

export type RenderInput = {
  template: StudioTemplate;
  format: StudioFormat;
  content: unknown;
  brand: Brand;
  photo: Buffer | null;
  logo: Buffer | null;
};

/** PNG du visuel à la taille exacte du format, ou null si le dessin côté serveur n'est pas disponible. */
export async function renderVisualPng(input: RenderInput): Promise<Buffer | null> {
  const m = await canvasModule();
  if (!m) return null;
  const load = async (b: Buffer | null) => {
    if (!b || !imageLooksWhole(b)) return null;
    try {
      return await loadImageSafe(b);
    } catch {
      return null;
    }
  };
  const [photo, logo] = await Promise.all([load(input.photo), load(input.logo)]);
  const probe = m.createCanvas(10, 10).getContext("2d") as unknown as CanvasRenderingContext2D;
  const content = parseContent(input.template, input.content);
  const layout = layoutVisual({
    content,
    format: input.format,
    brand: { ...input.brand, hasLogo: input.brand.hasLogo && !!logo },
    hasPhoto: !!photo,
    measure: canvasMeasure(probe),
  });
  const canvas = m.createCanvas(layout.width, layout.height);
  paint(canvas.getContext("2d") as unknown as CanvasRenderingContext2D, layout, {
    photo,
    logo,
  } as unknown as StudioImages);
  return canvas.encode("png");
}

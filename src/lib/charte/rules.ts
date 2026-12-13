/**
 * Charte graphique du restaurant (v0.383) : logo, couleurs et polices enregistrés une fois, appliqués partout
 * (affiches, formats réseaux et Google, carte). Fonctions pures, sans base de données.
 */
import { CUSTOM_FONTS } from "@/lib/affichage/fonts";
import { inkOn, isPosterFont, trimSize, type CustomSize, type PosterFont, type PosterFormat, type PosterStyle } from "@/lib/affichage/rules";
import { contrastRatio, type StudioFont } from "@/lib/studio/rules";

export type BrandKit = {
  configured: boolean;
  background: string; primary: string; text: string;
  posterFont: PosterFont; posterFontTitre: PosterFont | null;
  hasLogo: boolean;
};

/** Police d'affiche par défaut, déduite de l'ancienne police du Studio (classique, moderne, élégant). */
export function posterFontOf(studioFont: StudioFont | string, saved?: string | null): PosterFont {
  if (saved && isPosterFont(saved)) return saved;
  if (studioFont === "elegant" && "elegante" in CUSTOM_FONTS) return "elegante" as PosterFont;
  return studioFont === "moderne" ? "moderne" : "classique";
}

/**
 * Style d'affiche aux couleurs et polices de la charte. Le texte reste lisible : s'il est trop proche du fond
 * (contraste < 4,5 : 1), il passe en noir ou blanc ; un accent invisible sur le fond prend la couleur du texte.
 */
export function withBrand<S extends Pick<PosterStyle, "colors" | "font" | "fontTitre" | "logo">>(style: S, brand: BrandKit): S {
  const fond = brand.background;
  const texte = contrastRatio(fond, brand.text) >= 4.5 ? brand.text : inkOn(fond);
  const accent = contrastRatio(fond, brand.primary) >= 1.6 ? brand.primary : texte;
  const next: S = { ...style, colors: { fond, texte, accent }, font: brand.posterFont };
  if (brand.posterFontTitre && brand.posterFontTitre !== brand.posterFont) next.fontTitre = brand.posterFontTitre;
  else delete next.fontTitre;
  if (brand.hasLogo) next.logo = true;
  return next;
}

/** Le style suit-il déjà la charte ? (pour ne proposer « Ma charte » que si besoin). */
export function followsBrand(style: Pick<PosterStyle, "colors" | "font" | "fontTitre">, brand: BrandKit): boolean {
  const b = withBrand({ colors: style.colors, font: style.font, fontTitre: style.fontTitre, logo: undefined }, brand);
  return b.colors.fond === style.colors.fond && b.colors.texte === style.colors.texte && b.colors.accent === style.colors.accent
    && b.font === style.font && (b.fontTitre ?? null) === (style.fontTitre ?? null);
}

/* ──────────────── Un visuel, tous les formats ──────────────── */

export type Declinaison = { code: string; label: string; hint: string; format: PosterFormat; custom: CustomSize | null; png: { w: number; h: number } | null };

/** Formats produits d'un clic depuis une affiche : réseaux, Google, puis impression. */
export const DECLINAISONS: readonly Declinaison[] = [
  { code: "story", label: "Story", hint: "Instagram, Facebook", format: "libre", custom: { w: 1080, h: 1920, unit: "px" }, png: { w: 1080, h: 1920 } },
  { code: "carre", label: "Carré", hint: "Instagram", format: "libre", custom: { w: 1080, h: 1080, unit: "px" }, png: { w: 1080, h: 1080 } },
  { code: "portrait", label: "Portrait", hint: "Instagram", format: "libre", custom: { w: 1080, h: 1350, unit: "px" }, png: { w: 1080, h: 1350 } },
  { code: "facebook", label: "Facebook", hint: "Publication", format: "libre", custom: { w: 1200, h: 630, unit: "px" }, png: { w: 1200, h: 630 } },
  { code: "google", label: "Google", hint: "Actualité", format: "libre", custom: { w: 1200, h: 900, unit: "px" }, png: { w: 1200, h: 900 } },
  { code: "a4", label: "Affiche A4", hint: "Vitrine", format: "a4", custom: null, png: null },
  { code: "a6", label: "Chevalet A6", hint: "Tables", format: "a6", custom: null, png: null },
];
export const declinaison = (code: string) => DECLINAISONS.find((d) => d.code === code) ?? null;
/** Taille finie en millimètres (les pixels à 300 points par pouce, comme Affichage). */
export const declinaisonSize = (d: Declinaison) => trimSize(d.format, "portrait", d.custom);
/** Pixels de l'image PNG : au pixel près pour les réseaux, 150 points par pouce pour l'impression. */
export function declinaisonPixels(d: Declinaison): { w: number; h: number } {
  if (d.png) return d.png;
  const s = declinaisonSize(d), k = 150 / 25.4;
  return { w: Math.round(s.w * k), h: Math.round(s.h * k) };
}

/** Couleurs de la charte proposées en premier dans les pastilles (carte, affiches), sans doublon. */
export const brandSwatches = (brand: Pick<BrandKit, "background" | "primary" | "text">) => [...new Set([brand.primary, brand.text, brand.background].map((c) => c.toLowerCase()))];

/* ──────────────── Couleurs tirées du logo ──────────────── */

const hex2 = (n: number) => n.toString(16).padStart(2, "0");
const toHex = (r: number, g: number, b: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/**
 * Charte proposée d'après le logo (pixels RGBA) : la couleur la plus présente et la plus franche devient la couleur
 * principale ; un logo sombre donne un fond sombre, sinon fond ivoire ; le texte est la couleur sombre du logo si elle se
 * lit, sinon noir ou blanc. Les pixels transparents et presque blancs sont ignorés. Null : logo sans couleur exploitable.
 */
export function paletteFromLogo(data: Uint8ClampedArray | Uint8Array): { background: string; primary: string; text: string } | null {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 128) continue;
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    if (r > 235 && g > 235 && b > 235) continue;
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += r; e.g += g; e.b += b; buckets.set(key, e);
    total++;
  }
  if (!total) return null;
  const colors = [...buckets.values()].filter((e) => e.n >= total * 0.02).sort((a, b) => b.n - a.n)
    .map((e) => { const r = Math.round(e.r / e.n), g = Math.round(e.g / e.n), b = Math.round(e.b / e.n); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return { hex: toHex(r, g, b), n: e.n, sat: mx ? (mx - mn) / mx : 0, lum: (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 }; });
  if (!colors.length) return null;
  const dark = colors.find((c) => c.lum < 0.22);
  const darkMain = dark && dark.n >= total * 0.35;
  const background = darkMain ? dark.hex : "#fbf9f4";
  const vivid = colors.find((c) => c.hex !== background && c.sat > 0.35 && c.lum > 0.12 && c.lum < 0.85);
  const primary = (vivid ?? colors.find((c) => c.hex !== background) ?? colors[0]!).hex;
  const textCandidate = darkMain ? "#ffffff" : dark?.hex ?? "#1d1d1f";
  const text = contrastRatio(background, textCandidate) >= 4.5 ? textCandidate : inkOn(background);
  return { background, primary, text };
}

/** Textes d'exemple pour l'aperçu de la charte (jamais enregistrés). */
export const PREVIEW_FIELDS = { quand: "Vendredi · 21 h", titre: "Soirée jazz", sous_titre: "Concert live au bar", lignes: "", offre: "Entrée libre", pied: "" } as const;

/** Nom du fichier d'un format : « soiree-jazz-story.png ». */
export function declinaisonFileName(title: string, code: string, ext: "png" | "pdf" = "png"): string {
  const slug = title.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "visuel";
  return `${slug}-${code}.${ext}`;
}

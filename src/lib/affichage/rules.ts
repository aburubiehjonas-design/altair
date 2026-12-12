/**
 * Affichage (module Marketing, v0.266) : affiches à imprimer pour la vitrine, les tables et l'ardoise
 * (petit déjeuner, tea time, happy hour, soirée match, karaoké, brunch, formule, menu et plat du jour, Saint-Valentin…).
 *
 * Règles pures, sans base ni navigateur : modèles, formats d'impression, champs, et la mise en page en millimètres.
 * La même mise en page sert à l'aperçu (canvas du navigateur) et au PDF imprimeur (pdf-lib) : les largeurs de texte
 * sont mesurées avec les métriques des polices standard du PDF (Helvetica, Times), identiques des deux côtés, donc
 * ce que l'on voit à l'écran est ce qui sort à l'impression. Les textes s'ajustent seuls à la place disponible.
 */
import { z } from "zod";
import QRCode from "qrcode";
import { Encodings, Font, FontNames } from "@pdf-lib/standard-fonts";
import { CUSTOM_FONTS, FONT_CHARS, type CustomFontCode } from "./fonts";

/* ──────────────── Formats d'impression ──────────────── */

export const POSTER_FORMATS = [
  { code: "a6", label: "A6 (chevalet de table)", w: 105, h: 148 },
  { code: "a5", label: "A5 (flyer, présentoir)", w: 148, h: 210 },
  { code: "a4", label: "A4", w: 210, h: 297 },
  { code: "a3", label: "A3 (vitrine)", w: 297, h: 420 },
  { code: "a2", label: "A2", w: 420, h: 594 },
  { code: "40x60", label: "40 × 60 cm (affiche)", w: 400, h: 600 },
  { code: "50x70", label: "50 × 70 cm (affiche)", w: 500, h: 700 },
] as const;
/** « libre » : largeur × hauteur saisies (cm, mm ou pixels), voir `CustomSize` (v0.269). */
export type PosterFormat = (typeof POSTER_FORMATS)[number]["code"] | "libre";
export const isPosterFormat = (v: unknown): v is PosterFormat => v === "libre" || POSTER_FORMATS.some((f) => f.code === v);
export const posterFormat = (code: string) => POSTER_FORMATS.find((f) => f.code === code) ?? POSTER_FORMATS[2];
export const formatLabel = (code: string, custom?: CustomSize | null) => {
  if (code !== "libre" || !custom) return posterFormat(code).label;
  const social = socialFormat(custom);
  return social ? social.label : `${fmtNum(custom.w)} × ${fmtNum(custom.h)} ${custom.unit}`;
};

/**
 * Formats des réseaux (v0.275, demande du porteur) : tailles en pixels recommandées par Instagram, Facebook et Google
 * (fiche d'établissement, actualités). Enregistrés comme taille libre en pixels : l'image PNG sort au pixel près.
 */
export const SOCIAL_FORMATS = [
  { code: "insta_carre", label: "Instagram · publication carrée (1080 × 1080 px)", w: 1080, h: 1080 },
  { code: "insta_portrait", label: "Instagram · publication portrait (1080 × 1350 px)", w: 1080, h: 1350 },
  { code: "story", label: "Instagram et Facebook · story (1080 × 1920 px)", w: 1080, h: 1920 },
  { code: "facebook", label: "Facebook · publication (1200 × 630 px)", w: 1200, h: 630 },
  { code: "facebook_evenement", label: "Facebook · couverture d'événement (1920 × 1005 px)", w: 1920, h: 1005 },
  { code: "google", label: "Google · actualité de la fiche (1200 × 900 px)", w: 1200, h: 900 },
] as const;
export type SocialFormatCode = (typeof SOCIAL_FORMATS)[number]["code"];
export const socialByCode = (code: string) => SOCIAL_FORMATS.find((s) => s.code === code);
/** Format de réseau correspondant à une taille libre en pixels, s'il y en a un. */
export const socialFormat = (c: CustomSize | null | undefined) => (c && c.unit === "px" ? SOCIAL_FORMATS.find((s) => s.w === c.w && s.h === c.h) : undefined);

/* ──────────────── Taille libre ──────────────── */

export const SIZE_UNITS = ["cm", "mm", "px"] as const;
export type SizeUnit = (typeof SIZE_UNITS)[number];
/** Taille saisie telle quelle : « 1080 × 1350 px », « 30 × 80 cm ». */
export type CustomSize = { w: number; h: number; unit: SizeUnit };
/** Les pixels deviennent des millimètres à 300 points par pouce (qualité d'impression) ; l'image PNG sort au pixel près. */
export const PX_DPI = 300;
export const MIN_MM = 20;
export const MAX_MM = 2000;
const fmtNum = (n: number) => String(Math.round(n * 10) / 10).replace(".", ",");
export const toMm = (v: number, unit: SizeUnit) => (unit === "cm" ? v * 10 : unit === "px" ? (v / PX_DPI) * 25.4 : v);
export const customSizeSchema = z.object({
  w: z.coerce.number().positive("Largeur invalide"),
  h: z.coerce.number().positive("Hauteur invalide"),
  unit: z.enum(SIZE_UNITS),
}).refine((c) => [c.w, c.h].every((v) => { const mm = toMm(v, c.unit); return mm >= MIN_MM - 1e-9 && mm <= MAX_MM + 1e-9; }),
  { message: `Taille libre : entre ${MIN_MM / 10} cm et ${MAX_MM / 1000} m de côté (entre 237 et 23 622 pixels)` });
export function parseCustomSize(raw: unknown): CustomSize | null {
  if (raw === null || raw === undefined) return null;
  const v = customSizeSchema.parse(raw);
  return { w: Math.round(v.w * 10) / 10, h: Math.round(v.h * 10) / 10, unit: v.unit };
}

export const ORIENTATIONS = ["portrait", "paysage"] as const;
export type Orientation = (typeof ORIENTATIONS)[number];

/** Taille finie (après coupe) en millimètres. En taille libre, la largeur et la hauteur saisies (l'orientation n'intervient pas). */
export function trimSize(format: PosterFormat, orientation: Orientation, custom?: CustomSize | null): { w: number; h: number } {
  if (format === "libre") {
    if (!custom) return { w: 210, h: 297 };
    return { w: Math.round(toMm(custom.w, custom.unit) * 100) / 100, h: Math.round(toMm(custom.h, custom.unit) * 100) / 100 };
  }
  const f = posterFormat(format);
  return orientation === "paysage" ? { w: f.h, h: f.w } : { w: f.w, h: f.h };
}

/** Fond perdu proposé (mm) : 3 mm est la norme des imprimeurs, 5 mm pour les grands formats. */
export const BLEEDS = [0, 3, 5] as const;
export type Bleed = (typeof BLEEDS)[number];
export const isBleed = (v: unknown): v is Bleed => (BLEEDS as readonly number[]).includes(Number(v));
/** Distance entre le bord du fond perdu et le début des traits de coupe, longueur des traits (mm). */
export const MARK_OFFSET = 3;
export const MARK_LENGTH = 6;
/** Marge tournante autour du fond perdu quand les traits de coupe sont demandés (mm). */
export const SLUG = MARK_OFFSET + MARK_LENGTH + 1;

/** Planche à découper au bureau : petits formats posés plusieurs fois sur une feuille A4, sans fond perdu. */
export function sheetLayout(format: PosterFormat, orientation: Orientation, custom?: CustomSize | null): { cols: number; rows: number; sheet: { w: number; h: number } } | null {
  const t = trimSize(format, orientation, custom);
  for (const sheet of [{ w: 210, h: 297 }, { w: 297, h: 210 }]) {
    const cols = Math.floor((sheet.w + 0.01) / t.w), rows = Math.floor((sheet.h + 0.01) / t.h);
    if (cols * rows >= 2) return { cols, rows, sheet };
  }
  return null;
}

/* ──────────────── Polices (métriques PDF standard) ──────────────── */

const STANDARD_FONTS = {
  moderne: { label: "Moderne", regular: FontNames.Helvetica, bold: FontNames.HelveticaBold, css: "Helvetica, Arial, 'Liberation Sans', sans-serif" },
  classique: { label: "Classique", regular: FontNames.TimesRoman, bold: FontNames.TimesRomanBold, css: "'Times New Roman', Times, 'Liberation Serif', serif" },
} as const;
export type PosterFont = keyof typeof STANDARD_FONTS | CustomFontCode;
/**
 * Polices proposées : les deux polices standard du PDF, puis les polices gratuites (v0.275) intégrées au PDF et chargées
 * dans le navigateur pour l'aperçu (`altair-<code>`).
 */
export const POSTER_FONTS: Record<PosterFont, { label: string; css: string }> = {
  moderne: { label: STANDARD_FONTS.moderne.label, css: STANDARD_FONTS.moderne.css },
  classique: { label: STANDARD_FONTS.classique.label, css: STANDARD_FONTS.classique.css },
  ...(Object.fromEntries(Object.entries(CUSTOM_FONTS).map(([code, f]) => [code, { label: f.label, css: `'altair-${code}', ${f.fallback}` }])) as Record<CustomFontCode, { label: string; css: string }>),
};
/** Polices rangées pour la liste déroulante de l'éditeur (v0.313) : standard, avec empattement, sans, manuscrites. */
export const POSTER_FONT_GROUPS: { label: string; fonts: PosterFont[] }[] = [
  { label: "Standard", fonts: ["moderne", "classique"] },
  ...([["serif", "Avec empattement"], ["sans-serif", "Sans empattement"], ["cursive", "Manuscrites"]] as const).map(([fb, label]) => ({
    label,
    fonts: (Object.keys(CUSTOM_FONTS) as CustomFontCode[]).filter((c) => CUSTOM_FONTS[c].fallback === fb)
      .sort((a, b) => CUSTOM_FONTS[a].label.localeCompare(CUSTOM_FONTS[b].label, "fr")),
  })),
];
export const isPosterFont = (v: unknown): v is PosterFont => typeof v === "string" && v in POSTER_FONTS;
export type FontFace = { family: PosterFont; bold: boolean };
const isCustom = (f: PosterFont): f is CustomFontCode => f in CUSTOM_FONTS;
/** Fichier de la police gratuite (servi depuis `public/`), ou null pour une police standard du PDF. */
export function fontFile(face: FontFace): string | null {
  if (!isCustom(face.family)) return null;
  const f = CUSTOM_FONTS[face.family];
  return `/fonts/affichage/${(face.bold ? f.bold : f.regular).file}`;
}
/** Déclarations @font-face des polices gratuites (chargées par le navigateur seulement quand elles s'affichent). */
export const FONT_FACE_CSS = Object.entries(CUSTOM_FONTS).map(([code, f]) =>
  [`@font-face{font-family:'altair-${code}';src:url(/fonts/affichage/${f.regular.file}) format('truetype');font-weight:400;font-display:swap}`,
    f.realBold ? `@font-face{font-family:'altair-${code}';src:url(/fonts/affichage/${f.bold.file}) format('truetype');font-weight:700;font-display:swap}` : ""].join("")).join("");
/** Graisse CSS de l'aperçu : une police sans gras dessiné reste à 400 (pas de faux gras du navigateur, comme au PDF). */
export const cssWeight = (face: FontFace) => (face.bold && (!isCustom(face.family) || CUSTOM_FONTS[face.family].realBold) ? 700 : 400);

const CHAR_INDEX = new Map([...FONT_CHARS].map((c, i) => [c, i]));
const loaded = new Map<string, Font>();
function fontOf(f: { family: keyof typeof STANDARD_FONTS; bold: boolean }): Font {
  const name = f.bold ? STANDARD_FONTS[f.family].bold : STANDARD_FONTS[f.family].regular;
  let font = loaded.get(name);
  if (!font) { font = Font.load(name); loaded.set(name, font); }
  return font;
}

/**
 * Texte imprimable avec les polices standard du PDF (jeu WinAnsi : tout le français, €, œ, guillemets…).
 * Les caractères hors de ce jeu (émojis, étoiles) sont remplacés ou retirés, à l'aperçu comme au PDF.
 */
export function printable(s: string): string {
  let out = "";
  for (const ch of s.replace(/[★☆]/g, "*").replace(/[  ]/g, " ")) {
    const cp = ch.codePointAt(0)!;
    if (ch === "\n" || Encodings.WinAnsi.canEncodeUnicodeCodePoint(cp)) out += ch;
  }
  return out.replace(/[ \t]{2,}/g, " ");
}

/** Largeur d'un texte en mm pour une taille de police en mm. */
export function textWidth(text: string, size: number, face: FontFace): number {
  if (isCustom(face.family)) {
    const widths = (face.bold ? CUSTOM_FONTS[face.family].bold : CUSTOM_FONTS[face.family].regular).widths;
    let cw = 0;
    for (const ch of text) { const i = CHAR_INDEX.get(ch); if (i !== undefined) cw += widths[i] ?? 500; }
    return (cw / 1000) * size;
  }
  const font = fontOf(face as { family: keyof typeof STANDARD_FONTS; bold: boolean });
  let w = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (!Encodings.WinAnsi.canEncodeUnicodeCodePoint(cp)) continue;
    w += Number(font.getWidthOfGlyph(Encodings.WinAnsi.encodeUnicodeCodePoint(cp).name) ?? 500);
  }
  return (w / 1000) * size;
}

/** Coupe un texte en lignes d'au plus `maxW` mm (retours à la ligne saisis respectés). Un mot trop long reste seul sur sa ligne. */
export function wrap(text: string, size: number, face: FontFace, maxW: number): string[] {
  return wrapMeta(text, size, face, maxW).lines;
}

/** Comme `wrap`, avec pour chaque ligne `true` si elle termine un paragraphe (pour la justification : la dernière ligne ne s'étire pas). */
export function wrapMeta(text: string, size: number, face: FontFace, maxW: number): { lines: string[]; ends: boolean[] } {
  const lines: string[] = [], ends: boolean[] = [];
  for (const para of text.split("\n")) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(""); ends.push(true); continue; }
    let cur = words[0]!;
    for (const w of words.slice(1)) {
      const next = `${cur} ${w}`;
      if (textWidth(next, size, face) <= maxW) cur = next; else { lines.push(cur); ends.push(false); cur = w; }
    }
    lines.push(cur); ends.push(true);
  }
  return { lines, ends };
}

export const LINE_HEIGHT = 1.18;

/**
 * Plus grande taille (≤ `max`) pour que le texte tienne dans la boîte : largeur sans dépasser, hauteur, `maxLines`.
 * Recherche par dichotomie, au dixième de millimètre. Rend aussi les lignes coupées.
 */
export function fitText(text: string, face: FontFace, box: { w: number; h: number }, max: number, maxLines = 99): { size: number; lines: string[]; ends: boolean[] } {
  const min = Math.min(max, 1.2);
  const ok = (s: number) => {
    const lines = wrap(text, s, face, box.w);
    return lines.length <= maxLines && lines.length * s * LINE_HEIGHT <= box.h + 1e-6 && lines.every((l) => textWidth(l, s, face) <= box.w + 1e-6) ? lines : null;
  };
  if (ok(max)) return { size: max, ...wrapMeta(text, max, face, box.w) };
  let lo = min, hi = max;
  for (let i = 0; i < 18 && hi - lo > 0.05; i++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) lo = mid; else hi = mid;
  }
  const size = Math.floor(lo * 10) / 10;
  return { size, ...wrapMeta(text, size, face, box.w) };
}

/* ──────────────── Modèles ──────────────── */

export const POSTER_FIELDS = ["quand", "titre", "sous_titre", "lignes", "offre", "pied"] as const;
export type PosterField = (typeof POSTER_FIELDS)[number];
export const FIELD_LABELS: Record<PosterField, string> = {
  quand: "Date et heure", titre: "Titre", sous_titre: "Sous-titre", lignes: "Détail (une ligne par élément, « Nom | prix »)", offre: "Offre ou prix mis en avant", pied: "Bas de l'affiche",
};
export const FIELD_MAX: Record<PosterField, number> = { quand: 80, titre: 60, sous_titre: 120, lignes: 600, offre: 60, pied: 120 };

export type PosterColors = { fond: string; texte: string; accent: string };
export const PHOTO_MODES = ["cadre", "fond", "aucune"] as const;
export type PhotoMode = (typeof PHOTO_MODES)[number];

export interface PosterTemplate {
  code: string;
  label: string;
  /** Textes de départ ; [ENTRE CROCHETS] = à remplacer (jamais de prix ni de fait inventé). */
  defaults: Partial<Record<PosterField, string>>;
  colors: PosterColors;
  font: PosterFont;
  photo: PhotoMode;
  /** Heure proposée pour un événement daté. */
  hour?: string;
  /** Rangement dans la galerie (v0.379). */
  group: TemplateGroup;
  /** QR code posé d'office à la création (v0.379), s'il a une adresse. */
  qr?: QrTarget;
}

/** Rubriques de la galerie des modèles (v0.379). */
export const TEMPLATE_GROUPS = [
  { code: "evenements", label: "Événements" },
  { code: "menus", label: "Menus et formules" },
  { code: "pratique", label: "Infos pratiques" },
] as const;
export type TemplateGroup = (typeof TEMPLATE_GROUPS)[number]["code"];

const GROUP_OF: Record<string, TemplateGroup> = {
  petit_dejeuner: "menus", tea_time: "menus", formule_du_jour: "menus", menu_du_jour: "menus", plat_du_jour: "menus", a_emporter: "menus",
  fermeture: "pratique", horaires: "pratique", recrutement: "pratique", wifi: "pratique", avis: "pratique", allergenes: "pratique",
};
const T = (code: string, label: string, defaults: PosterTemplate["defaults"], colors: PosterColors, font: PosterFont, photo: PhotoMode, hour?: string, qr?: QrTarget): PosterTemplate =>
  ({ code, label, defaults, colors, font, photo, group: GROUP_OF[code] ?? "evenements", ...(hour ? { hour } : {}), ...(qr ? { qr } : {}) });

export const POSTER_TEMPLATES: readonly PosterTemplate[] = [
  T("soiree_match", "Soirée match", { titre: "SOIRÉE MATCH", sous_titre: "[Équipe A] – [Équipe B]", lignes: "Diffusion sur écran géant\nRéservation conseillée", offre: "[Votre offre, ex. pinte + planche]" }, { fond: "#0b2147", texte: "#ffffff", accent: "#c42f33" }, "moderne", "cadre", "21:00"),
  T("petit_dejeuner", "Petit déjeuner", { titre: "Petit déjeuner", sous_titre: "Servi tous les matins", lignes: "[Boisson chaude] | [prix]\n[Viennoiserie] | [prix]\n[Jus de fruits pressé] | [prix]", offre: "Formule [prix]" }, { fond: "#f6efe3", texte: "#2b2118", accent: "#c0583a" }, "classique", "cadre"),
  T("tea_time", "Tea time", { titre: "Tea time", sous_titre: "Chaque après-midi", lignes: "[Thé ou café] | [prix]\n[Pâtisserie du jour] | [prix]", offre: "[Formule et prix]" }, { fond: "#eef2ec", texte: "#22352a", accent: "#7a5c2e" }, "classique", "cadre"),
  T("happy_hour", "Happy hour", { titre: "HAPPY HOUR", sous_titre: "[Jours], de [heure] à [heure]", lignes: "[Boisson] | [prix]\n[Boisson] | [prix]\n[Planche à partager] | [prix]", offre: "[Votre offre]" }, { fond: "#2a1440", texte: "#ffffff", accent: "#f2c94c" }, "moderne", "aucune"),
  T("soiree_karaoke", "Soirée karaoké", { titre: "SOIRÉE KARAOKÉ", sous_titre: "Micro ouvert à tous", lignes: "Entrée libre\nRéservation conseillée", offre: "[Votre offre]" }, { fond: "#14213d", texte: "#ffffff", accent: "#ff5c8a" }, "moderne", "aucune", "21:00"),
  T("brunch", "Brunch", { titre: "Brunch", sous_titre: "Le [jour], de [heure] à [heure]", lignes: "[Salé]\n[Sucré]\n[Boisson chaude et jus]", offre: "[Prix] par personne" }, { fond: "#fbf4e6", texte: "#3b2a20", accent: "#c0583a" }, "classique", "cadre", "11:30"),
  T("formule_du_jour", "Formule du jour", { titre: "Formule du jour", lignes: "Entrée + plat ou plat + dessert | [prix]\nEntrée + plat + dessert | [prix]", pied: "Du lundi au vendredi, le midi" }, { fond: "#1f2a24", texte: "#fbf7ee", accent: "#d9a441" }, "classique", "aucune"),
  T("menu_du_jour", "Menu du jour", { titre: "Menu du jour", lignes: "Entrée : [nom]\nPlat : [nom]\nDessert : [nom]", offre: "[Prix de la formule]" }, { fond: "#f6efe3", texte: "#2b2118", accent: "#9c2f2f" }, "classique", "aucune"),
  T("plat_du_jour", "Plat du jour", { titre: "Plat du jour", sous_titre: "[Nom du plat]", lignes: "[Description courte]", offre: "[Prix]" }, { fond: "#111111", texte: "#f5f5f5", accent: "#c9a227" }, "classique", "cadre"),
  T("saint_valentin", "Saint-Valentin", { titre: "Saint-Valentin", sous_titre: "Dîner en amoureux", lignes: "[Entrée]\n[Plat]\n[Dessert]", offre: "[Prix] pour deux" }, { fond: "#5a0f1f", texte: "#fff4f2", accent: "#f2b8c6" }, "classique", "cadre", "19:30"),
  T("nouvel_an", "Réveillon", { titre: "Réveillon", sous_titre: "Menu de fête", lignes: "[Entrée]\n[Plat]\n[Dessert]", offre: "[Prix] par personne" }, { fond: "#0d0d0d", texte: "#f5efe0", accent: "#c9a227" }, "classique", "cadre", "20:00"),
  T("fermeture", "Fermeture exceptionnelle", { titre: "Fermeture exceptionnelle", sous_titre: "[Du … au …]", lignes: "Réouverture le [date]\nMerci de votre compréhension" }, { fond: "#ffffff", texte: "#13213f", accent: "#0c3974" }, "moderne", "aucune"),
  // v0.379 : affiches de tous les jours (Jonas : « ce que les restaurants ont vraiment besoin »).
  T("horaires", "Horaires d'ouverture", { titre: "Horaires d'ouverture", lignes: "Lundi | [horaires]\nMardi | [horaires]\nMercredi | [horaires]\nJeudi | [horaires]\nVendredi | [horaires]\nSamedi | [horaires]\nDimanche | [horaires]" }, { fond: "#ffffff", texte: "#13213f", accent: "#c42f33" }, "moderne", "aucune"),
  T("recrutement", "Nous recrutons", { titre: "Nous recrutons", sous_titre: "[Poste] · [CDI ou CDD]", lignes: "[Missions principales]\n[Jours et horaires]\nCandidature au comptoir ou par e-mail", offre: "[Contact]" }, { fond: "#13213f", texte: "#ffffff", accent: "#c42f33" }, "moderne", "aucune"),
  T("wifi", "Code Wi-Fi", { titre: "Wi-Fi gratuit", lignes: "Réseau | [nom du réseau]\nMot de passe | [mot de passe]", sous_titre: "Scannez le QR code pour vous connecter" }, { fond: "#f4f6fa", texte: "#13213f", accent: "#13213f" }, "moderne", "aucune", undefined, "wifi"),
  T("avis", "Laissez-nous un avis", { titre: "Votre avis compte", sous_titre: "Scannez le QR code et laissez-nous un mot sur Google", offre: "Merci !" }, { fond: "#13213f", texte: "#ffffff", accent: "#f2c14e" }, "classique", "aucune", undefined, "avis"),
  T("a_emporter", "Vente à emporter", { titre: "À emporter", sous_titre: "Notre carte, à emporter", lignes: "[Plat] | [prix]\n[Plat] | [prix]\n[Dessert] | [prix]", offre: "Commandez au [téléphone]" }, { fond: "#fbf4e6", texte: "#2b2118", accent: "#c42f33" }, "moderne", "cadre"),
  T("allergenes", "Allergènes", { titre: "Allergènes", sous_titre: "Informations sur les 14 allergènes majeurs", lignes: "La liste des allergènes de chaque plat\nest disponible auprès de notre équipe." }, { fond: "#ffffff", texte: "#13213f", accent: "#c42f33" }, "moderne", "aucune", undefined, "allergenes"),
  T("evenement", "Événement libre", { titre: "[Titre de l'événement]", sous_titre: "[Sous-titre]", lignes: "[Détail]" }, { fond: "#0b2147", texte: "#ffffff", accent: "#c42f33" }, "moderne", "cadre", "20:00"),
];
export const posterTemplate = (code: string) => POSTER_TEMPLATES.find((t) => t.code === code) ?? null;
export const isPosterTemplate = (v: unknown): v is string => typeof v === "string" && POSTER_TEMPLATES.some((t) => t.code === v);

/* ──────────────── Contenu enregistré ──────────────── */

/** Alignement des textes (v0.269 : à droite et justifié en plus). */
export const ALIGNS = ["centre", "gauche", "droite", "justifie"] as const;
export type Align = (typeof ALIGNS)[number];
export const ALIGN_LABELS: Record<Align, string> = { centre: "Centré", gauche: "À gauche", droite: "À droite", justifie: "Justifié" };

/** Type de restaurant (v0.270), réglé par Admin ALTAIR pour chaque établissement : il choisit quels fonds d'affiche chacun reçoit. */
export const RESTAURANT_STYLES = {
  gastronomique: "Gastronomique", bistronomique: "Bistronomique", brasserie: "Brasserie", bistrot: "Bistrot", cafe_bar: "Café, bar",
  pizzeria: "Pizzeria", fast_food: "Fast-food", salon_de_the: "Salon de thé, boulangerie", autre: "Autre",
} as const;
export type RestaurantStyle = keyof typeof RESTAURANT_STYLES;
export const isRestaurantStyle = (v: unknown): v is RestaurantStyle => typeof v === "string" && v in RESTAURANT_STYLES;

/* ──────────────── QR code et logo (v0.379) ──────────────── */

export const QR_TARGETS = ["avis", "allergenes", "instagram", "site", "wifi", "lien"] as const;
export type QrTarget = (typeof QR_TARGETS)[number];
/** Blocs déplaçables à la main sur l'aperçu (v0.270) : chaque texte et la photo. */
export const MOVABLE = ["quand", "titre", "sous_titre", "lignes", "offre", "pied", "photo", "qr", "logo"] as const;
export type Movable = (typeof MOVABLE)[number];
const shift = z.object({ x: z.coerce.number().min(-1).max(1), y: z.coerce.number().min(-1).max(1) });

const hex = z.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/, "Couleur invalide (ex. #0c3974)");
const scale = z.coerce.number().min(0.5, "Taille trop petite").max(1.6, "Taille trop grande");
export const posterFieldsSchema = z.object(Object.fromEntries(POSTER_FIELDS.map((f) => [f, z.string().max(FIELD_MAX[f], `${FIELD_LABELS[f]} : ${FIELD_MAX[f]} caractères au plus`).default("")])) as Record<PosterField, z.ZodDefault<z.ZodString>>);
export const posterStyleSchema = z.object({
  colors: z.object({ fond: hex, texte: hex, accent: hex }),
  font: z.string().refine(isPosterFont, "Police invalide"),
  /** Police du titre, si elle diffère de celle des autres textes (v0.275). */
  fontTitre: z.string().refine(isPosterFont, "Police invalide").optional(),
  photo: z.enum(PHOTO_MODES),
  /** Taille relative de chaque texte (1 = taille du modèle), réglée par l'utilisateur. */
  sizes: z.object(Object.fromEntries(POSTER_FIELDS.map((f) => [f, scale.default(1)])) as Record<PosterField, z.ZodDefault<typeof scale>>).default({} as never),
  align: z.enum(ALIGNS).default("centre"),
  /** Déplacement de chaque bloc, en fraction de la largeur et de la hauteur de l'affiche (suit les changements de format). */
  positions: z.object(Object.fromEntries(MOVABLE.map((m) => [m, shift.optional()])) as Record<Movable, z.ZodOptional<typeof shift>>).default({}),
  /** Voile de la couleur de fond posé sur un fond d'affiche, pour lire les textes (0 à 0,8). */
  voile: z.coerce.number().min(0).max(0.8).default(0.25),
  /** QR code en bas à droite (v0.379) : cible et adresse (le Wi-Fi se lit dans les textes). */
  qr: z.object({
    cible: z.enum(QR_TARGETS),
    url: z.string().trim().max(500, "Lien trop long (500 caractères au plus)").refine((v) => !v || /^https?:\/\/[^\s]+$/i.test(v), "Lien invalide : il doit commencer par https://").default(""),
  }).optional(),
  /** Logo du restaurant en bas à gauche (v0.379). */
  logo: z.boolean().optional(),
});
export type PosterFields = Record<PosterField, string>;
export type PosterStyle = {
  colors: PosterColors; font: PosterFont; fontTitre?: PosterFont; photo: PhotoMode; sizes: Record<PosterField, number>; align: Align;
  positions?: Partial<Record<Movable, { x: number; y: number }>>; voile?: number;
  qr?: { cible: QrTarget; url: string }; logo?: boolean;
};

export const QR_LABELS: Record<QrTarget, string> = {
  avis: "Avis Google", allergenes: "Page allergènes", instagram: "Instagram", site: "Site internet", wifi: "Wi-Fi (depuis les textes)", lien: "Autre lien",
};
/** Petite légende imprimée sous le QR code. */
export const QR_CAPTIONS: Record<QrTarget, string> = {
  avis: "Votre avis sur Google", allergenes: "Allergènes", instagram: "Suivez-nous", site: "Notre site", wifi: "Wi-Fi", lien: "Scannez-moi",
};
/** Liens connus de l'établissement, proposés pour le QR code. */
export type PosterLinks = Partial<Record<Exclude<QrTarget, "wifi" | "lien">, string>>;

const WIFI_ESC = (v: string) => v.replace(/([\\;,:"])/g, "\\$1");
/** Lit « Réseau | … » et « Mot de passe | … » dans le détail ; null tant que le nom du réseau manque ou reste entre crochets. */
export function wifiFromFields(fields: Pick<PosterFields, "lignes">): { ssid: string; password: string } | null {
  let ssid = "", password = "";
  for (const raw of fields.lignes.split("\n")) {
    const m = /^\s*(r[ée]seau|wi-?fi|ssid|nom du r[ée]seau|mot de passe|code|cl[ée])\s*[|:]\s*(.*)$/i.exec(raw);
    if (!m) continue;
    if (/^(mot de passe|code|cl)/i.test(m[1]!)) password = m[2]!.trim(); else ssid = m[2]!.trim();
  }
  if (!ssid || /\[.*\]/.test(ssid) || /\[.*\]/.test(password)) return null;
  return { ssid, password };
}
/** Texte du QR code : l'adresse choisie, ou la connexion Wi-Fi (format lu par les appareils photo des téléphones). */
export function posterQrText(fields: PosterFields, style: Pick<PosterStyle, "qr">): string | null {
  const q = style.qr;
  if (!q) return null;
  if (q.cible === "wifi") {
    const w = wifiFromFields(fields);
    return w ? (w.password ? `WIFI:T:WPA;S:${WIFI_ESC(w.ssid)};P:${WIFI_ESC(w.password)};;` : `WIFI:T:nopass;S:${WIFI_ESC(w.ssid)};;`) : null;
  }
  return q.url && /^https?:\/\//i.test(q.url) ? q.url : null;
}
const qrCache = new Map<string, { d: string; n: number }>();
/** Chemin du QR code en modules (1 module = 1), un rectangle par suite de modules noirs d'une ligne. */
export function qrModules(text: string): { d: string; n: number } {
  const hit = qrCache.get(text);
  if (hit) return hit;
  const q = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = q.modules.size;
  const parts: string[] = [];
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!q.modules.get(r, c)) { c++; continue; }
      const start = c;
      while (c < n && q.modules.get(r, c)) c++;
      parts.push(`M${start} ${r}h${c - start}v1h${start - c}z`);
    }
  }
  const out = { d: parts.join(""), n };
  if (qrCache.size > 50) qrCache.clear();
  qrCache.set(text, out);
  return out;
}

export function parseFields(raw: unknown): PosterFields {
  const v = posterFieldsSchema.parse(raw ?? {});
  return Object.fromEntries(POSTER_FIELDS.map((f) => [f, printable(String(v[f] ?? "")).replace(/\r/g, "").trim()])) as PosterFields;
}
export function parseStyle(raw: unknown): PosterStyle {
  const v = posterStyleSchema.parse(raw);
  const positions = Object.fromEntries(Object.entries(v.positions).filter(([, p]) => p && (p.x || p.y))) as PosterStyle["positions"];
  return { ...v, font: v.font as PosterFont, fontTitre: v.fontTitre && v.fontTitre !== v.font ? (v.fontTitre as PosterFont) : undefined, sizes: { ...defaultSizes(), ...v.sizes }, positions };
}
/** Police d'un texte : celle du titre pour le titre (si choisie), sinon celle de l'affiche. */
export const familyOf = (style: Pick<PosterStyle, "font" | "fontTitre">, field: PosterField): PosterFont => (field === "titre" && style.fontTitre ? style.fontTitre : style.font);
export const defaultSizes = (): Record<PosterField, number> => Object.fromEntries(POSTER_FIELDS.map((f) => [f, 1])) as Record<PosterField, number>;

const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
/** « Jeudi 10 décembre · 21 h » (date AAAA-MM-JJ, heure HH:MM facultative), sans fuseau : la date du calendrier. */
export function eventLabel(date: string, time?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const day = WEEKDAYS[d.getUTCDay()]!;
  const base = `${day[0]!.toUpperCase()}${day.slice(1)} ${d.getUTCDate() === 1 ? "1er" : d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  const t = time && /^(\d{2}):(\d{2})$/.exec(time);
  if (!t) return base;
  const hh = Number(t[1]), mm = t[2];
  return `${base} · ${hh} h${mm === "00" ? "" : ` ${mm}`}`;
}

/** Affiche de départ d'un modèle : textes du modèle, date de l'événement si donnée. */
export function initialPoster(template: PosterTemplate, opts: { date?: string | null; time?: string | null; footer?: string | null } = {}): { fields: PosterFields; style: PosterStyle } {
  const fields = Object.fromEntries(POSTER_FIELDS.map((f) => [f, template.defaults[f] ?? ""])) as PosterFields;
  if (opts.date) fields.quand = eventLabel(opts.date, opts.time ?? template.hour ?? null);
  if (!fields.pied && opts.footer) fields.pied = opts.footer;
  return { fields: parseFields(fields), style: { colors: { ...template.colors }, font: template.font, photo: template.photo, sizes: defaultSizes(), align: "centre", ...(template.qr === "wifi" ? { qr: { cible: "wifi" as const, url: "" } } : {}) } };
}

/** Repères « [à remplacer] » encore présents : l'affiche s'exporte quand même, mais on le signale. */
export function placeholdersLeft(fields: PosterFields): string[] {
  const out: string[] = [];
  for (const f of POSTER_FIELDS) for (const m of fields[f].matchAll(/\[[^\]]{1,60}\]/g)) out.push(m[0]);
  return [...new Set(out)];
}

/* ──────────────── Mise en page (mm, origine en haut à gauche de la zone finie) ──────────────── */

export type PosterOp =
  | { k: "rect"; x: number; y: number; w: number; h: number; fill: string; r?: number; opacity?: number; block?: Movable }
  | { k: "photo"; x: number; y: number; w: number; h: number; r?: number; block?: Movable }
  /** Fond d'affiche de la bibliothèque ALTAIR (v0.270), recadré pour couvrir toute la zone, fond perdu compris. */
  | { k: "background"; x: number; y: number; w: number; h: number }
  | { k: "line"; x1: number; y1: number; x2: number; y2: number; color: string; width: number; dash?: boolean; block?: Movable }
  | { k: "text"; x: number; y: number; text: string; size: number; face: FontFace; color: string; align: "left" | "center" | "right"; block?: Movable }
  /** QR code (v0.379) : `d` en modules, `n` modules de côté, dessiné en `size` mm de côté. */
  | { k: "qr"; x: number; y: number; size: number; d: string; n: number; color: string; block?: Movable }
  /** Logo du restaurant (v0.379), contenu dans la boîte sans déformation. */
  | { k: "logo"; x: number; y: number; w: number; h: number; block?: Movable };

/** Blocs de texte et leur part de la hauteur utile (avant redistribution des blocs vides). */
const BLOCKS: { field: PosterField; share: number; max: number; bold: boolean; lines: number }[] = [
  { field: "quand", share: 0.07, max: 0.05, bold: true, lines: 2 },
  { field: "titre", share: 0.24, max: 0.16, bold: true, lines: 3 },
  { field: "sous_titre", share: 0.1, max: 0.055, bold: false, lines: 3 },
  { field: "lignes", share: 0.24, max: 0.042, bold: false, lines: 12 },
  { field: "offre", share: 0.09, max: 0.05, bold: true, lines: 2 },
];

const mix = (a: string, b: string, t: number) => {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, "0")).join("")}`;
};
const lum = (h: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
/** Couleur du texte posé sur la pastille d'offre. */
export const inkOn = (bg: string) => (lum(bg) > 0.5 ? "#111111" : "#ffffff");

/**
 * Mise en page complète. `bleed` : le fond déborde de cette marge autour de la zone finie (coordonnées négatives).
 * `hasPhoto` : une photo est choisie (sinon le cadre photo est retiré, jamais de vide).
 */
export function layoutPoster(fields: PosterFields, style: PosterStyle, size: { w: number; h: number }, opts: { bleed: number; hasPhoto: boolean; hasBackground?: boolean; hasLogo?: boolean }): PosterOp[] {
  const { w: W, h: H } = size;
  const ops: PosterOp[] = [];
  const b = opts.bleed;
  const c = style.colors;
  const landscape = W > H * 1.05;
  // Avec un fond d'affiche, la photo de la médiathèque ne va qu'en cadre (le fond occupe déjà toute l'affiche).
  const photoMode: PhotoMode = !opts.hasPhoto ? "aucune" : opts.hasBackground && style.photo === "fond" ? "cadre" : style.photo;
  const ref = Math.min(W, H * (landscape ? 1.25 : 1)) / 210; // échelle : tailles du modèle pensées pour un A4 portrait
  const m = Math.max(6, Math.min(W, H) * 0.075);

  ops.push({ k: "rect", x: -b, y: -b, w: W + 2 * b, h: H + 2 * b, fill: c.fond });
  if (opts.hasBackground) {
    ops.push({ k: "background", x: -b, y: -b, w: W + 2 * b, h: H + 2 * b });
    const v = style.voile ?? 0.25;
    if (v > 0) ops.push({ k: "rect", x: -b, y: -b, w: W + 2 * b, h: H + 2 * b, fill: c.fond, opacity: v });
  } else if (photoMode === "fond") {
    ops.push({ k: "photo", x: -b, y: -b, w: W + 2 * b, h: H + 2 * b });
    ops.push({ k: "rect", x: -b, y: -b, w: W + 2 * b, h: H + 2 * b, fill: c.fond, opacity: 0.55 });
  }
  // Filet intérieur discret aux couleurs de l'accent.
  const inset = m * 0.45;
  ops.push({ k: "line", x1: inset, y1: inset, x2: W - inset, y2: inset, color: c.accent, width: 0.5 * ref });
  ops.push({ k: "line", x1: inset, y1: H - inset, x2: W - inset, y2: H - inset, color: c.accent, width: 0.5 * ref });

  // Zone du texte et, en paysage, colonne photo à droite.
  let area = { x: m, y: m, w: W - 2 * m, h: H - 2 * m };
  if (photoMode === "cadre" && landscape) {
    const pw = (W - 2 * m) * 0.42;
    ops.push({ k: "photo", x: W - m - pw, y: m, w: pw, h: H - 2 * m, r: 2 * ref, block: "photo" });
    area = { x: m, y: m, w: W - 3 * m - pw + m * 0.4, h: H - 2 * m };
  }

  // v0.379 : bandeau du bas avec le logo (à gauche) et le QR code (à droite) ; le pied se loge entre les deux.
  const qrText = posterQrText(fields, style);
  const showLogo = !!style.logo && !!opts.hasLogo;
  const bandOps: PosterOp[] = [];
  let band: { y: number; h: number; left: number; right: number } | null = null;
  if (qrText || showLogo) {
    // Sans détail ni photo (affiche « avis », « Wi-Fi »…), le QR code est la vedette : plus grand.
    const roomy = !fields.lignes && photoMode === "aucune" && !!qrText;
    const qs = Math.max(16, Math.min(90, Math.min(area.w, area.h) * (landscape ? 0.26 : roomy ? 0.34 : 0.2)));
    const capSize = qs * 0.1;
    const pad = qs * 0.06;
    const bh = qs + 2 * pad + (qrText ? capSize * 1.5 : 0);
    const by = area.y + area.h - bh;
    let left = area.x, right = area.x + area.w;
    if (qrText) {
      const q = qrModules(qrText);
      const bx = area.x + area.w - qs - 2 * pad;
      bandOps.push({ k: "rect", x: bx, y: by, w: qs + 2 * pad, h: qs + 2 * pad, fill: "#ffffff", r: pad, block: "qr" });
      bandOps.push({ k: "qr", x: bx + pad, y: by + pad, size: qs, d: q.d, n: q.n, color: "#111111", block: "qr" });
      bandOps.push({ k: "text", x: bx + qs / 2 + pad, y: by + qs + 2 * pad + capSize * 1.15, text: QR_CAPTIONS[style.qr!.cible], size: capSize, face: { family: style.font, bold: true }, color: c.texte, align: "center", block: "qr" });
      right = bx - m * 0.4;
    }
    if (showLogo) {
      const lh = qs * 0.75, lw = qs * 1.5;
      bandOps.push({ k: "logo", x: area.x, y: by + (qs + 2 * pad - lh) / 2, w: lw, h: lh, block: "logo" });
      left = area.x + lw + m * 0.4;
    }
    // Sans logo, le pied reste centré sur l'affiche : on garde la même marge des deux côtés.
    // Logo seul : le pied reste centré sur l'affiche (même marge des deux côtés).
    if (showLogo && !qrText) right = area.x + area.w - (left - area.x);
    band = { y: by, h: bh, left, right };
    area = { ...area, h: area.h - bh - m * 0.3 };
  }

  // Pied de page réservé en bas (ou dans le bandeau du logo et du QR code).
  const footSize = Math.min(5.2 * ref * style.sizes.pied, (band ? band.h * 0.45 : area.h * 0.05));
  const footW = band ? Math.max(10, band.right - band.left) : area.w;
  const foot = fields.pied ? fitText(fields.pied, { family: style.font, bold: false }, { w: footW, h: footSize * LINE_HEIGHT * (band ? 3 : 2) }, footSize, band ? 3 : 2) : null;
  const footH = foot ? foot.lines.length * foot.size * LINE_HEIGHT : 0;
  const body = { ...area, h: area.h - (foot && !band ? footH + m * 0.35 : 0) };

  const photoInColumn = photoMode === "cadre" && !landscape;
  const present = BLOCKS.filter((x) => fields[x.field]);
  const photoShare = photoInColumn ? 0.3 : 0;
  const total = present.reduce((s, x) => s + x.share, 0) + photoShare;
  const gapCount = present.length + (photoInColumn ? 1 : 0) + 1;
  const usable = body.h * 0.86;

  type Placed = { kind: "text"; field: PosterField; lines: string[]; ends: boolean[]; size: number; bold: boolean; h: number } | { kind: "photo"; h: number };
  const placed: Placed[] = [];
  for (const blk of BLOCKS) {
    if (blk.field === "lignes" && photoInColumn) placed.push({ kind: "photo", h: usable * (photoShare / total) });
    const text = fields[blk.field];
    if (!text) continue;
    const boxH = usable * (blk.share / total);
    const face = { family: familyOf(style, blk.field), bold: blk.bold };
    const max = blk.max * 210 * ref * style.sizes[blk.field];
    const boxW = blk.field === "offre" ? body.w * 0.8 : body.w;
    const t = blk.field === "lignes" ? { ...fitLines(text, face, { w: boxW, h: boxH }, max), ends: [] as boolean[] } : fitText(text, face, { w: boxW, h: boxH }, max, blk.lines);
    const h = t.lines.length * t.size * LINE_HEIGHT * (blk.field === "lignes" ? 1.25 : 1) + (blk.field === "offre" ? t.size * 0.9 : 0);
    placed.push({ kind: "text", field: blk.field, lines: t.lines, ends: t.ends.length ? t.ends : t.lines.map(() => true), size: t.size, bold: blk.bold, h });
  }
  if (photoInColumn && !placed.some((p) => p.kind === "photo")) placed.push({ kind: "photo", h: usable * (photoShare / total) });

  const used = placed.reduce((s, p) => s + p.h, 0);
  const gap = Math.max(0, (body.h - used) / gapCount);
  let y = body.y + gap;
  const a = style.align;
  const align: "left" | "center" | "right" = a === "centre" ? "center" : a === "droite" ? "right" : "left";
  const cx = align === "center" ? body.x + body.w / 2 : align === "right" ? body.x + body.w : body.x;
  /** Abscisse d'un bloc de largeur `w` selon l'alignement. */
  const blockX = (w: number) => (align === "center" ? body.x + (body.w - w) / 2 : align === "right" ? body.x + body.w - w : body.x);
  /** Une ligne de texte ; justifiée, elle s'étire sur toute la largeur (sauf la dernière d'un paragraphe ou un mot seul). */
  const line = (text: string, yy: number, size: number, face: FontFace, color: string, end: boolean) => {
    const words = text.split(" ").filter(Boolean);
    if (a === "justifie" && !end && words.length > 1) {
      const sum = words.reduce((s2, w) => s2 + textWidth(w, size, face), 0);
      const gapW = (body.w - sum) / (words.length - 1);
      if (gapW <= size * 2.2) {
        let x = body.x;
        for (const w of words) { ops.push({ k: "text", x, y: yy, text: w, size, face, color, align: "left" }); x += textWidth(w, size, face) + gapW; }
        return;
      }
    }
    ops.push({ k: "text", x: cx, y: yy, text, size, face, color, align });
  };
  for (const p of placed) {
    const first = ops.length;
    const tag = () => { for (let i = first; i < ops.length; i++) (ops[i] as { block?: Movable }).block = p.kind === "photo" ? "photo" : p.field; };
    if (p.kind === "photo") {
      const pw = Math.min(body.w, p.h * 1.45);
      ops.push({ k: "photo", x: blockX(pw), y, w: pw, h: p.h, r: 2 * ref });
      tag();
      y += p.h + gap;
      continue;
    }
    const face = { family: familyOf(style, p.field), bold: p.bold };
    const lh = p.size * LINE_HEIGHT;
    if (p.field === "offre") {
      const tw = Math.max(...p.lines.map((l) => textWidth(l, p.size, face)));
      const pad = p.size * 0.9;
      const bw = tw + 2 * pad, bh = p.h;
      const bx = blockX(bw);
      ops.push({ k: "rect", x: bx, y, w: bw, h: bh, fill: c.accent, r: bh * 0.18 });
      p.lines.forEach((l, i) => ops.push({ k: "text", x: bx + bw / 2, y: y + pad * 0.5 + i * lh + p.size * 0.86, text: l, size: p.size, face, color: inkOn(c.accent), align: "center" }));
    } else if (p.field === "lignes") {
      const step = lh * 1.25;
      // Une seule largeur pour toutes les lignes à prix : les prix s'alignent en colonne.
      const priced = p.lines.map(splitPrice).filter(([, pr]) => pr);
      const need = Math.max(0, ...priced.map(([n, pr]) => textWidth(n, p.size, face) + textWidth(pr!, p.size, { ...face, bold: true }) + p.size * 4));
      const span = Math.min(body.w, Math.max(need, body.w * 0.8));
      p.lines.forEach((l, i) => {
        const base = y + i * step + p.size * 0.86;
        const [name, price] = splitPrice(l);
        if (price) {
          const pw = textWidth(price, p.size, { ...face, bold: true });
          const nameW = textWidth(name, p.size, face);
          // Nom à gauche, prix à droite, pointillés entre les deux (carte de bistrot).
          const x0 = blockX(span);
          ops.push({ k: "text", x: x0, y: base, text: name, size: p.size, face, color: c.texte, align: "left" });
          ops.push({ k: "text", x: x0 + span, y: base, text: price, size: p.size, face: { ...face, bold: true }, color: c.texte, align: "right" });
          if (span - nameW - pw > p.size * 2) ops.push({ k: "line", x1: x0 + nameW + p.size * 0.6, y1: base, x2: x0 + span - pw - p.size * 0.6, y2: base, color: mix(c.texte, c.fond, 0.55), width: Math.max(0.2, p.size * 0.05), dash: true });
        } else {
          ops.push({ k: "text", x: cx, y: base, text: l, size: p.size, face, color: c.texte, align });
        }
      });
    } else {
      const color = p.field === "quand" ? c.accent : c.texte;
      p.lines.forEach((l, i) => line(l, y + i * lh + p.size * 0.86, p.size, face, color, p.ends[i] ?? true));
    }
    tag();
    y += p.h + gap;
  }
  if (foot && band) {
    const first = ops.length;
    const fx = (band.left + band.right) / 2;
    const fy = band.y + (band.h - footH) / 2;
    foot.lines.forEach((l, i) => ops.push({ k: "text", x: fx, y: fy + i * foot.size * LINE_HEIGHT + foot.size * 0.86, text: l, size: foot.size, face: { family: style.font, bold: false }, color: mix(c.texte, c.fond, 0.25), align: "center" }));
    for (let i = first; i < ops.length; i++) (ops[i] as { block?: Movable }).block = "pied";
  } else if (foot) {
    const first = ops.length;
    foot.lines.forEach((l, i) => line(l, area.y + area.h - footH + i * foot.size * LINE_HEIGHT + foot.size * 0.86, foot.size, { family: style.font, bold: false }, mix(c.texte, c.fond, 0.25), foot.ends[i] ?? true));
    for (let i = first; i < ops.length; i++) (ops[i] as { block?: Movable }).block = "pied";
  }
  ops.push(...bandOps);
  return moveBlocks(ops, style.positions ?? {}, { w: W, h: H });
}

/** Cadre (mm) de chaque bloc déplaçable, pour le déplacer à la souris et le garder dans l'affiche. */
export function blockBoxes(ops: PosterOp[]): Map<Movable, { x: number; y: number; w: number; h: number }> {
  const out = new Map<Movable, { x0: number; y0: number; x1: number; y1: number }>();
  const grow = (b: Movable, x0: number, y0: number, x1: number, y1: number) => {
    const r = out.get(b);
    out.set(b, r ? { x0: Math.min(r.x0, x0), y0: Math.min(r.y0, y0), x1: Math.max(r.x1, x1), y1: Math.max(r.y1, y1) } : { x0, y0, x1, y1 });
  };
  for (const o of ops) {
    if (o.k === "background" || !o.block) continue;
    if (o.k === "text") {
      const w = textWidth(o.text, o.size, o.face);
      const x0 = o.align === "center" ? o.x - w / 2 : o.align === "right" ? o.x - w : o.x;
      grow(o.block, x0, o.y - o.size * 0.86, x0 + w, o.y + o.size * 0.25);
    } else if (o.k === "line") grow(o.block, Math.min(o.x1, o.x2), Math.min(o.y1, o.y2), Math.max(o.x1, o.x2), Math.max(o.y1, o.y2));
    else if (o.k === "qr") grow(o.block, o.x, o.y, o.x + o.size, o.y + o.size);
    else grow(o.block, o.x, o.y, o.x + o.w, o.y + o.h);
  }
  return new Map([...out].map(([k, r]) => [k, { x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 }]));
}

/** Applique les déplacements faits à la main (fractions de l'affiche), sans jamais sortir un bloc de la zone finie. */
function moveBlocks(ops: PosterOp[], positions: Partial<Record<Movable, { x: number; y: number }>>, size: { w: number; h: number }): PosterOp[] {
  const moves = Object.entries(positions).filter(([, p]) => p && (p.x || p.y)) as [Movable, { x: number; y: number }][];
  if (!moves.length) return ops;
  const boxes = blockBoxes(ops);
  const d = new Map<Movable, { dx: number; dy: number }>();
  for (const [b, p] of moves) {
    const box = boxes.get(b);
    if (!box) continue;
    const dx = Math.min(Math.max(p.x * size.w, -box.x), size.w - box.x - box.w);
    const dy = Math.min(Math.max(p.y * size.h, -box.y), size.h - box.y - box.h);
    d.set(b, { dx, dy });
  }
  return ops.map((o) => {
    const m = o.k !== "background" && o.block ? d.get(o.block) : undefined;
    if (!m) return o;
    if (o.k === "line") return { ...o, x1: o.x1 + m.dx, x2: o.x2 + m.dx, y1: o.y1 + m.dy, y2: o.y2 + m.dy };
    return { ...o, x: o.x + m.dx, y: o.y + m.dy };
  });
}

/** « Croissant | 2,50 € » → [« Croissant », « 2,50 € »] ; sans barre verticale, pas de prix. */
export function splitPrice(line: string): [string, string | null] {
  const i = line.lastIndexOf("|");
  if (i < 0) return [line.trim(), null];
  const price = line.slice(i + 1).trim();
  return [line.slice(0, i).trim(), price || null];
}

/** Liste « une ligne par élément » : une seule taille pour toutes les lignes, chaque élément sur une ligne. */
function fitLines(text: string, face: FontFace, box: { w: number; h: number }, max: number): { size: number; lines: string[] } {
  const items = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const widthAt = (l: string, s: number) => { const [n, p] = splitPrice(l); return p ? textWidth(n, s, face) + textWidth(p, s, { ...face, bold: true }) + s * 2.5 : textWidth(l, s, face); };
  const fits = (s: number) => items.length * s * LINE_HEIGHT * 1.25 <= box.h + 1e-6 && items.every((l) => widthAt(l, s) <= box.w + 1e-6);
  let lo = Math.min(1.2, max), hi = max;
  if (fits(hi)) return { size: hi, lines: items };
  for (let i = 0; i < 18 && hi - lo > 0.05; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
  return { size: Math.floor(lo * 10) / 10, lines: items };
}

/** Résolution réelle d'une photo dans son cadre (points par pouce) : sous 150, l'impression sera floue. */
export function photoDpi(px: { w: number; h: number }, boxMm: { w: number; h: number }): number {
  const k = Math.max(boxMm.w / px.w, boxMm.h / px.h); // recadrage « couvrir »
  return Math.round(25.4 / k);
}
export const MIN_PRINT_DPI = 150;

/** Nom de fichier d'export : « affiche-soiree-match-a3.pdf ». */
export function posterFileName(title: string, format: PosterFormat, ext: "pdf" | "png", custom?: CustomSize | null): string {
  const slug = title.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "affiche";
  const size = format === "libre" && custom ? `${String(custom.w).replace(".", "-")}x${String(custom.h).replace(".", "-")}${custom.unit}` : format;
  return `affiche-${slug}-${size}.${ext}`;
}

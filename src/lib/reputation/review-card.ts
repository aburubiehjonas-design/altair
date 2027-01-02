/**
 * Carte d'avis à imprimer (v0.292, page « Lien et QR code d'avis ») : carte de visite, chevalet de table, autocollant ou
 * taille libre, avec le logo, le nom, une phrase, des étoiles et le QR code vers « Laisser un avis », et au verso les
 * infos de l'établissement.
 *
 * Règles pures, sans base ni navigateur : réglages, mise en page en millimètres (la même pour l'aperçu SVG et le PDF),
 * QR code dessiné en chemins vectoriels (net à toutes les tailles) et compréhension des messages du chat par des règles
 * (aucune IA payante, rien n'est envoyé hors d'ALTAIR).
 */
import QRCode from "qrcode";
import { LINE_HEIGHT, fitText, inkOn, printable, textWidth, type FontFace, type PosterFont } from "@/lib/typo/rules";
import { CUSTOM_FONTS } from "@/lib/typo/fonts";
import { connu } from "@/lib/format/dictionnaire";

/* ──────────────── Formats ──────────────── */

export const CARD_FORMATS = {
  carte: { label: "Carte de visite 85 × 55 mm", w: 85, h: 55 },
  chevalet: { label: "Chevalet de table A6", w: 105, h: 148 },
  autocollant: { label: "Autocollant 10 × 10 cm", w: 100, h: 100 },
  libre: { label: "Taille libre", w: 0, h: 0 },
} as const;
export type CardFormat = keyof typeof CARD_FORMATS;
export const CARD_MIN_MM = 40;
export const CARD_MAX_MM = 300;
/** QR code : 20 mm minimum conseillé pour qu'un téléphone le lise sans peine à 30 cm. */
export const QR_MIN_MM = 14;
export const QR_ADVISED_MM = 20;

export const INFO_FIELDS = ["adresse", "telephone", "horaires", "site", "reseau"] as const;
export type InfoField = (typeof INFO_FIELDS)[number];
export const INFO_LABELS: Record<InfoField, string> = {
  adresse: "Adresse",
  telephone: "Téléphone",
  horaires: "Horaires",
  site: "Site",
  reseau: "Instagram",
};

/** Accord de « retiré » avec l'information (audit Marketing 23/12, au lieu de « retiré(e) »). */
const REMOVED: Record<InfoField, string> = {
  adresse: "Adresse retirée",
  telephone: "Téléphone retiré",
  horaires: "Horaires retirés",
  site: "Site retiré",
  reseau: "Instagram retiré",
};

const ADDED: Record<InfoField, string> = {
  adresse: "Adresse ajoutée",
  telephone: "Téléphone ajouté",
  horaires: "Horaires ajoutés",
  site: "Site ajouté",
  reseau: "Instagram ajouté",
};

export interface ReviewCard {
  format: CardFormat;
  custom: { w: number; h: number } | null;
  colors: { fond: string; texte: string; accent: string; verso: string };
  font: string;
  titre: string;
  phrase: string;
  stars: boolean;
  logo: boolean;
  qrMm: number;
  verso: boolean;
  infos: Record<InfoField, string>;
}

export const DEFAULT_PHRASE = "Votre avis compte ! Scannez pour nous laisser un mot sur Google.";
/** QR code « équilibré » : il mène parfois ailleurs que chez Google, la carte ne le nomme donc pas. */
export const BALANCED_PHRASE = "Votre avis compte ! Scannez pour nous laisser un mot.";
export const DEFAULT_CARD_COLORS = { fond: "#0c3974", texte: "#ffffff", accent: "#e8b931", verso: "#ffffff" };

/** Valeurs de départ, tirées de l'établissement (nom, adresse) et de sa charte Studio si elle existe. */
export interface CardDefaults {
  name: string;
  adresse: string;
  brand?: { fond: string; texte: string; accent: string } | null;
  /** Fiche Référencement (téléphone, site, Instagram), si elle est remplie. */
  telephone?: string;
  site?: string;
  reseau?: string;
}

/** Téléphone lisible sur une carte : +33478000000 → 04 78 00 00 00 (les autres formats restent tels quels). */
export function frPhone(raw: string): string {
  const t = raw.replace(/[\s.-]/g, "");
  const m = t.match(/^(?:\+33|0033|0)([1-9]\d{8})$/);
  return m ? `0${m[1]}`.replace(/(\d{2})(?=\d)/g, "$1 ") : raw.trim();
}

export function defaultCard(d: CardDefaults): ReviewCard {
  return {
    format: "carte",
    custom: null,
    colors: d.brand
      ? { fond: d.brand.fond, texte: d.brand.texte, accent: d.brand.accent, verso: "#ffffff" }
      : { ...DEFAULT_CARD_COLORS },
    font: "elegante",
    titre: d.name.slice(0, 60),
    phrase: DEFAULT_PHRASE,
    stars: true,
    logo: true,
    qrMm: 26,
    verso: true,
    infos: {
      adresse: d.adresse.slice(0, 120),
      telephone: frPhone(d.telephone ?? "").slice(0, 40),
      horaires: "",
      site: (d.site ?? "")
        .replace(/^https?:\/\/(www\.)?/, "")
        // Marqueurs de suivi des liens posés sur Google : rien à faire sur une carte imprimée.
        .replace(/[?&](utm_|gclid|y_source).*$/, "")
        .replace(/\/$/, "")
        .slice(0, 80),
      reseau: (d.reseau ?? "").slice(0, 60),
    },
  };
}

/**
 * La carte `actuelle`, avec seulement ce qui change entre `avant` et `apres`. Sert à deux personnes sur la même carte (chacune
 * garde ses changements) et à « Annuler » (qui n'emporte pas les changements faits ensuite).
 */
export function reporterChangements(actuelle: ReviewCard, avant: ReviewCard, apres: ReviewCard): ReviewCard {
  const pareil = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const reporter = <T extends object>(now: T, from: T, to: T): T => {
    const out = { ...now };
    for (const k of Object.keys(to) as (keyof T)[]) if (!pareil(from[k], to[k])) out[k] = to[k];
    return out;
  };
  const out = reporter(actuelle, avant, apres);
  // La taille libre et son format vont ensemble.
  if (avant.format !== apres.format || !pareil(avant.custom, apres.custom)) {
    out.format = apres.format;
    out.custom = apres.custom;
  }
  out.colors = reporter(actuelle.colors, avant.colors, apres.colors);
  out.infos = reporter(actuelle.infos, avant.infos, apres.infos);
  return out;
}

/**
 * Ce qui s'enregistre : un nom, une adresse, un téléphone laissés comme sur la fiche ne sont pas figés. La carte suit donc
 * la fiche si le numéro change plus tard.
 */
export function carteAEnregistrer(c: ReviewCard, d: CardDefaults): Record<string, unknown> {
  const base = defaultCard(d);
  const { titre, infos, ...reste } = c;
  return {
    ...reste,
    ...(titre === base.titre ? {} : { titre }),
    infos: Object.fromEntries(INFO_FIELDS.filter((f) => infos[f] !== base.infos[f]).map((f) => [f, infos[f]])),
  };
}

export function cardSize(c: Pick<ReviewCard, "format" | "custom">): { w: number; h: number } {
  if (c.format === "libre") return c.custom ?? { w: 85, h: 55 };
  return { w: CARD_FORMATS[c.format].w, h: CARD_FORMATS[c.format].h };
}
const fmt = (n: number) => (Math.round(n * 10) / 10).toLocaleString("fr-FR");

/** Planche A4 (210 × 297, marges 10 mm) pour l'imprimante du bureau : nombre de cartes posées, ou null s'il en tient moins de deux. */
export function cardSheet(size: { w: number; h: number }): { cols: number; rows: number } | null {
  const cols = Math.floor(190 / size.w),
    rows = Math.floor(277 / size.h);
  return cols * rows >= 2 ? { cols, rows } : null;
}

/* ──────────────── Mise en page ──────────────── */

export type CardOp =
  | { k: "rect"; x: number; y: number; w: number; h: number; fill: string; r?: number }
  | { k: "line"; x1: number; y1: number; x2: number; y2: number; color: string; width: number }
  | {
      k: "text";
      x: number;
      y: number;
      text: string;
      size: number;
      face: FontFace;
      color: string;
      align: "left" | "center" | "right";
    }
  /** Chemin vectoriel (QR code, étoiles) : coordonnées du chemin multipliées par `scale`, puis décalées en (x, y). */
  | { k: "path"; x: number; y: number; scale: number; d: string; fill: string }
  | { k: "logo"; x: number; y: number; w: number; h: number };

export type CardSide = "recto" | "verso";
export const textOps = (ops: CardOp[]) => ops.filter((o): o is Extract<CardOp, { k: "text" }> => o.k === "text");

/** Chemin du QR code en unités de modules (1 module = 1), un rectangle par suite de modules noirs d'une même ligne. */
export function qrPath(url: string): { d: string; size: number } {
  const q = QRCode.create(url, { errorCorrectionLevel: "M" });
  const n = q.modules.size;
  const parts: string[] = [];
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!q.modules.get(r, c)) {
        c++;
        continue;
      }
      const start = c;
      while (c < n && q.modules.get(r, c)) c++;
      parts.push(`M${start} ${r}h${c - start}v1h${start - c}z`);
    }
  }
  return { d: parts.join(""), size: n };
}

/** Étoile à cinq branches dans un carré de 1 × 1. */
const STAR = (() => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5,
      r = i % 2 ? 0.2 : 0.5;
    pts.push(`${(0.5 + r * Math.cos(a)).toFixed(4)} ${(0.53 + r * Math.sin(a)).toFixed(4)}`);
  }
  return `M${pts.join("L")}Z`;
})();

const lum = (h: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};
/** Encre du verso : la couleur de fond du recto si elle se lit sur le verso, sinon noir ou blanc. */
export function versoInk(c: ReviewCard["colors"]): string {
  if (contrast(c.fond, c.verso) >= 4.5) return c.fond;
  if (contrast(c.texte, c.verso) >= 4.5) return c.texte;
  return inkOn(c.verso);
}

const SANS: FontFace = { family: "moderne", bold: false };

/** Informations du verso, dans l'ordre, sans les vides. */
export const versoLines = (c: ReviewCard) =>
  INFO_FIELDS.filter((f) => c.infos[f].trim()).map((f) => ({
    label: INFO_LABELS[f],
    value: printable(c.infos[f].trim()),
  }));
/** Le verso n'est imprimé que s'il a quelque chose à dire. */
export const hasVerso = (c: ReviewCard) => c.verso && versoLines(c).length > 0;

/**
 * Mise en page d'une face. `bleed` : le fond déborde de cette marge (coordonnées négatives). `qrUrl` absent : un cadre
 * « QR code » est dessiné à la place (le lien n'est pas encore renseigné). `hasLogo` : un logo est disponible.
 */
export function layoutCard(
  c: ReviewCard,
  side: CardSide,
  opts: { bleed: number; qrUrl: string | null; hasLogo: boolean },
): CardOp[] {
  const { w: W, h: H } = cardSize(c);
  const b = opts.bleed;
  const ops: CardOp[] = [];
  const title: FontFace = { family: c.font as PosterFont, bold: true };
  const m = Math.max(4, Math.min(W, H) * 0.09);

  if (side === "verso") {
    const ink = versoInk(c.colors);
    ops.push({ k: "rect", x: -b, y: -b, w: W + 2 * b, h: H + 2 * b, fill: c.colors.verso });
    const lines = versoLines(c);
    const t = fitText(printable(c.titre), title, { w: W - 2 * m, h: H * 0.2 }, Math.min(W, H) * 0.13, 1);
    if (t.lines[0])
      ops.push({
        k: "text",
        x: m,
        y: m + t.size * 0.82,
        text: t.lines[0],
        size: t.size,
        face: title,
        color: ink,
        align: "left",
      });
    // Libellés à gauche, valeurs à droite ; tailles réduites ensemble jusqu'à ce que tout tienne.
    const top = m + t.size * LINE_HEIGHT + Math.min(W, H) * 0.06,
      bottom = H - m - 2;
    let size = Math.min(W, H) * 0.062;
    const labelW = () => Math.max(...lines.map((l) => textWidth(l.label, size, SANS))) + size;
    const rows = () => lines.map((l) => ({ ...l, wrapped: wrapValue(l.value, size, W - 2 * m - labelW()) }));
    // Une adresse de site d'un seul tenant ne se coupe pas : elle sortait de la carte. La taille baisse aussi pour elle.
    const tooWide = () =>
      rows().some((r) => r.wrapped.some((l) => textWidth(l, size, SANS) > W - 2 * m - labelW() + 0.01));
    while (size > 1.6 && (rows().reduce((n, r) => n + r.wrapped.length, 0) * size * 1.45 > bottom - top || tooWide()))
      size -= 0.1;
    let y = top + size;
    const lw = labelW();
    for (const r of rows()) {
      ops.push({
        k: "text",
        x: m,
        y,
        text: r.label,
        size,
        face: SANS,
        color: mixInk(ink, c.colors.verso),
        align: "left",
      });
      for (const l of r.wrapped) {
        ops.push({ k: "text", x: m + lw, y, text: l, size, face: SANS, color: ink, align: "left" });
        y += size * 1.45;
      }
    }
    // Filet aux couleurs de la carte en bas.
    const yb = H - m * 0.7;
    ops.push({
      k: "line",
      x1: m,
      y1: yb,
      x2: m + (W - 2 * m) * 0.72,
      y2: yb,
      color: c.colors.fond === c.colors.verso ? c.colors.accent : c.colors.fond,
      width: 0.7,
    });
    ops.push({ k: "line", x1: m + (W - 2 * m) * 0.72, y1: yb, x2: W - m, y2: yb, color: c.colors.accent, width: 0.7 });
    return ops;
  }

  ops.push({ k: "rect", x: -b, y: -b, w: W + 2 * b, h: H + 2 * b, fill: c.colors.fond });
  const landscape = W >= H * 1.25;
  const qrMax = landscape ? Math.min(H - 2 * m, W * 0.45) : Math.min(W - 2 * m, H * 0.42);
  const qr = Math.max(QR_MIN_MM, Math.min(c.qrMm, qrMax));
  const pad = qr * 0.06;

  const drawQr = (x: number, y: number) => {
    ops.push({ k: "rect", x: x - pad, y: y - pad, w: qr + 2 * pad, h: qr + 2 * pad, fill: "#ffffff", r: pad });
    if (opts.qrUrl) {
      const q = qrPath(opts.qrUrl);
      ops.push({ k: "path", x, y, scale: qr / q.size, d: q.d, fill: darkFor(c.colors.fond) });
    } else {
      ops.push({
        k: "text",
        x: x + qr / 2,
        y: y + qr / 2 + qr * 0.04,
        text: "QR code",
        size: qr * 0.12,
        face: SANS,
        color: "#5b6475",
        align: "center",
      });
    }
  };
  const drawStars = (x: number, y: number, s: number, align: "left" | "center") => {
    const gap = s * 0.25,
      total = 5 * s + 4 * gap;
    const x0 = align === "center" ? x - total / 2 : x;
    for (let i = 0; i < 5; i++)
      ops.push({ k: "path", x: x0 + i * (s + gap), y, scale: s, d: STAR, fill: c.colors.accent });
  };

  if (landscape) {
    const qx = W - m - qr,
      qy = (H - qr) / 2;
    drawQr(qx, qy);
    const colW = qx - pad - m - m * 0.8;
    const logoS = opts.hasLogo && c.logo ? Math.min(H * 0.26, colW * 0.4) : 0;
    const starS = c.stars ? H * 0.06 : 0;
    const gap = H * 0.04;
    const titleMax = H * 0.13,
      phraseMax = H * 0.062;
    const t = fitText(printable(c.titre), title, { w: colW, h: titleMax * LINE_HEIGHT * 2 }, titleMax, 2);
    const p = c.phrase.trim()
      ? fitText(printable(c.phrase), SANS, { w: colW, h: phraseMax * LINE_HEIGHT * 3 }, phraseMax, 3)
      : null;
    const blocks = [
      logoS,
      t.lines.length * t.size * LINE_HEIGHT,
      p ? p.lines.length * p.size * LINE_HEIGHT : 0,
      starS,
    ].filter((v) => v > 0);
    const totalH = blocks.reduce((a, v) => a + v, 0) + gap * (blocks.length - 1);
    let y = Math.max(m, (H - totalH) / 2);
    if (logoS) {
      ops.push({ k: "logo", x: m, y, w: logoS, h: logoS });
      y += logoS + gap;
    }
    t.lines.forEach((l, i) =>
      ops.push({
        k: "text",
        x: m,
        y: y + t.size * 0.82 + i * t.size * LINE_HEIGHT,
        text: l,
        size: t.size,
        face: title,
        color: c.colors.texte,
        align: "left",
      }),
    );
    y += t.lines.length * t.size * LINE_HEIGHT + gap;
    if (p) {
      p.lines.forEach((l, i) =>
        ops.push({
          k: "text",
          x: m,
          y: y + p.size * 0.82 + i * p.size * LINE_HEIGHT,
          text: l,
          size: p.size,
          face: SANS,
          color: c.colors.texte,
          align: "left",
        }),
      );
      y += p.lines.length * p.size * LINE_HEIGHT + gap;
    }
    if (starS) drawStars(m, y, starS, "left");
    return ops;
  }

  // Portrait ou carré : tout est centré, de haut en bas.
  const cx = W / 2,
    colW = W - 2 * m;
  const logoS = opts.hasLogo && c.logo ? Math.min(W, H) * 0.18 : 0;
  const starS = c.stars ? Math.min(W, H) * 0.055 : 0;
  const gap = H * 0.03;
  const titleMax = Math.min(W, H) * 0.11,
    phraseMax = Math.min(W, H) * 0.052;
  const t = fitText(printable(c.titre), title, { w: colW, h: titleMax * LINE_HEIGHT * 2 }, titleMax, 2);
  const p = c.phrase.trim()
    ? fitText(printable(c.phrase), SANS, { w: colW, h: phraseMax * LINE_HEIGHT * 3 }, phraseMax, 3)
    : null;
  const blocks = [
    logoS,
    t.lines.length * t.size * LINE_HEIGHT,
    p ? p.lines.length * p.size * LINE_HEIGHT : 0,
    qr + 2 * pad,
    starS,
  ].filter((v) => v > 0);
  const totalH = blocks.reduce((a, v) => a + v, 0) + gap * (blocks.length - 1);
  let y = Math.max(m * 0.8, (H - totalH) / 2);
  if (logoS) {
    ops.push({ k: "logo", x: cx - logoS / 2, y, w: logoS, h: logoS });
    y += logoS + gap;
  }
  t.lines.forEach((l, i) =>
    ops.push({
      k: "text",
      x: cx,
      y: y + t.size * 0.82 + i * t.size * LINE_HEIGHT,
      text: l,
      size: t.size,
      face: title,
      color: c.colors.texte,
      align: "center",
    }),
  );
  y += t.lines.length * t.size * LINE_HEIGHT + gap;
  if (p) {
    p.lines.forEach((l, i) =>
      ops.push({
        k: "text",
        x: cx,
        y: y + p.size * 0.82 + i * p.size * LINE_HEIGHT,
        text: l,
        size: p.size,
        face: SANS,
        color: c.colors.texte,
        align: "center",
      }),
    );
    y += p.lines.length * p.size * LINE_HEIGHT + gap;
  }
  drawQr(cx - qr / 2, y + pad);
  y += qr + 2 * pad + gap;
  if (starS) drawStars(cx, y, starS, "center");
  return ops;
}

function cutWord(word: string, size: number, maxW: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const ch of word) {
    if (cur && textWidth(cur + ch, size, SANS) > maxW) {
      out.push(cur);
      cur = ch;
    } else cur += ch;
  }
  return cur ? [...out, cur] : out;
}
function wrapValue(text: string, size: number, maxW: number): string[] {
  // À la plus petite taille lisible, un mot encore plus large que la place se coupe (adresse de site très longue).
  const words = text
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((w) => (size <= 1.7 ? cutWord(w, size, maxW) : [w]));
  const out: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (!cur || textWidth(next, size, SANS) <= maxW) cur = next;
    else {
      out.push(cur);
      cur = w;
    }
  }
  if (cur) out.push(cur);
  return out.length ? out : [""];
}
const mixInk = (ink: string, bg: string) => {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(ink), p(bg)];
  return `#${x
    .map((v, i) =>
      Math.round(v + (y[i]! - v) * 0.35)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
};
/** Modules du QR : la couleur du fond si elle est assez foncée pour être lue sur blanc, sinon noir. */
const darkFor = (fond: string) => (lum(fond) < 0.3 ? fond : "#111111");

/* ──────────────── Chat : messages compris par des règles ──────────────── */

const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();

/** Couleurs reconnues (les plus longues d'abord : « bleu marine » avant « bleu »). */
export const COLOR_WORDS: [string, string][] = [
  ["bleu marine", "#0c3974"],
  // « Vert foncé » ne rend pas le vert moyen : une nuance dite est une nuance imprimée.
  ["bleu fonce", "#123a73"],
  ["bleu clair", "#a7cdec"],
  ["bleu petrole", "#0f4c5c"],
  ["petrole", "#0f4c5c"],
  ["vert menthe", "#a8dcc4"],
  ["menthe", "#a8dcc4"],
  ["vert emeraude", "#0f7a55"],
  ["emeraude", "#0f7a55"],
  ["saumon", "#f4a58a"],
  ["corail", "#ee6c5b"],
  ["terracotta", "#b9593b"],
  ["brique", "#a5452f"],
  ["moutarde", "#d6a01f"],
  ["ocre", "#c98a2b"],
  ["caramel", "#b3702d"],
  ["taupe", "#7d6f63"],
  ["sable", "#e3d3b3"],
  ["kaki", "#6f6b3f"],
  ["anthracite", "#2f343b"],
  ["lavande", "#b9a7dc"],
  ["lilas", "#c9b1e0"],
  ["fuchsia", "#c8237d"],
  ["prune", "#5a2348"],
  ["aubergine", "#3f1d3a"],
  ["bronze", "#8a6432"],
  ["cuivre", "#b36a3c"],
  ["bleu turquoise", "#1aa3a3"],
  ["bleu canard", "#0f5c66"],
  ["vert fonce", "#1f4a33"],
  ["vert clair", "#a9d5b5"],
  ["rouge fonce", "#8e1f24"],
  ["rose pale", "#f8dbe3"],
  ["rose clair", "#f8dbe3"],
  ["gris clair", "#d5d9df"],
  ["jaune pale", "#f9e9a9"],
  ["jaune clair", "#f9e9a9"],
  ["chocolat", "#4a2c1a"],
  ["marine", "#0c3974"],
  ["bleu nuit", "#0b2147"],
  ["bleu ciel", "#8fc3ea"],
  ["bleu roi", "#1f4fbf"],
  ["vert sapin", "#1f3d2b"],
  ["vert olive", "#6b7a3a"],
  ["rouge bordeaux", "#6d1a2a"],
  ["bordeaux", "#6d1a2a"],
  ["dore", "#e8b931"],
  ["doree", "#e8b931"],
  ["dorees", "#e8b931"],
  ["dores", "#e8b931"],
  ["or", "#e8b931"],
  ["noir", "#111111"],
  ["noire", "#111111"],
  ["blanc", "#ffffff"],
  ["blanche", "#ffffff"],
  ["creme", "#f6efe3"],
  ["ivoire", "#f4f0e6"],
  ["beige", "#e9dcc3"],
  ["gris fonce", "#3a3f47"],
  ["gris", "#8a929e"],
  ["rouge", "#c42f33"],
  ["rose", "#f2b8c6"],
  ["orange", "#e07a2e"],
  ["jaune", "#f2c94c"],
  ["vert", "#2e7d4f"],
  ["violet", "#5b2a86"],
  ["violette", "#5b2a86"],
  ["marron", "#6b4226"],
  ["bleu", "#1f5fa8"],
  ["turquoise", "#1aa3a3"],
  ["argent", "#c0c4cc"],
];
/** Même entre-deux, vers le noir ou le blanc : « plus foncé », « plus clair ». */
const nuance = (hex: string, vers: 0 | 255) =>
  `#${[1, 3, 5]
    .map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16);
      return Math.round(v + (vers - v) / 4)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;
/** Une couleur dite toute seule (« mets du rouge », « je préfère en vert ») est celle du fond ; « logo en bleu », non. */
const REMPLISSAGE =
  /\b(?:je|j|on|veux|voudrais|prefere|aimerais|mets?|mettre|passe|change|choisis|en|du|de|la|le|les|un|une|tout|toute|plutot|bien|svp|stp|merci|couleur|colore|colorie|s'il|vous|te|plait)\b/g;
const BASES = [
  "rose",
  "rouge",
  "jaune",
  "vert",
  "bleu",
  "gris",
  "marron",
  "violet",
  "orange",
  "beige",
  "noir",
  "blanc",
];
function couleurSeule(n: string): boolean {
  const w = COLOR_WORDS.find(([w]) => new RegExp(`(^|[^a-z])${w}(?:e|s|es)?([^a-z]|$)`).test(n));
  const reste = n.replace(/#[0-9a-f]{6}\b/, "").replace(REMPLISSAGE, " ");
  if (!w) return !reste.replace(/[^a-z]/g, "");
  // « Rose saumon », « vert kaki » : une couleur et sa nuance n'en font qu'une.
  const base = BASES.includes(w[0]) ? "" : `(?:(?:${BASES.join("|")}) )?`;
  return !reste.replace(new RegExp(`${base}${w[0]}(?:e|s|es)?`), "").replace(/[^a-z]/g, "");
}
function findColor(n: string): string | null {
  const h = n.match(/#([0-9a-f]{6})\b/);
  if (h) return `#${h[1]}`;
  // Accords compris : « étoiles vertes », « lettres bleues », « carte grise ».
  for (const [w, c] of COLOR_WORDS) if (new RegExp(`(^|[^a-z])${w}(?:e|s|es)?([^a-z]|$)`).test(n)) return c;
  return null;
}

const FONT_WORDS: [RegExp, PosterFont][] = [
  [/moderne|simple|sobre|sans[ -]serif/, "moderne"],
  [/elegant|chic|raffine|classe|serif/, "elegante"],
  [/classique|times/, "classique"],
  [/geometr|montserrat/, "geometrique"],
  [/condens|oswald/, "condensee"],
  [/bebas/, "affiche"],
  [/impact|anton/, "impact"],
  [/abril|fatface/, "chic"],
  [/retro|lobster/, "retro"],
  [/manuscrit|a la main|dancing/, "manuscrite"],
  [/decontract|pacifico/, "plage"],
  [/ardoise|craie|amatic/, "ardoise"],
];

const TARGETS: [RegExp, "stars" | "logo" | "verso" | "phrase" | InfoField][] = [
  [/etoile/, "stars"],
  [/logo/, "logo"],
  [/phrase|slogan/, "phrase"],
  [/adresse/, "adresse"],
  [/telephone|\btel\b|numero/, "telephone"],
  [/horaire/, "horaires"],
  [/site/, "site"],
  [/instagram|insta\b|reseau/, "reseau"],
  // En dernier : « enlève le téléphone du verso » ne retire que le téléphone, pas tout le verso.
  [/verso|dos\b/, "verso"],
];
const REMOVE =
  /\b(?:ne |n')(?!oublie).*\b(?:pas|plus)\b|\b(enleve|enlever|retire|retirer|supprime|supprimer|cache|cacher|efface|effacer|sans|plus de|pas de|vire)\b|\bpas d'/;
const ADD = /\b(ajoute|ajouter|affiche|afficher|remets|remettre|mets|mettre|avec|rajoute|montre)\b/;

/** Champs dont la valeur se donne après « : » (« téléphone : 01 43 … »). */
const SETTERS: [RegExp, "titre" | "phrase" | InfoField][] = [
  [/^(titre|nom)$/, "titre"],
  [/^(ecris|ecrire|phrase|texte|slogan|message)$/, "phrase"],
  [/^adresse$/, "adresse"],
  [/^(telephone|tel|numero( de telephone)?)$/, "telephone"],
  [/^horaires?$/, "horaires"],
  [/^site( web| internet)?$/, "site"],
  [/^(instagram|insta|reseau|reseaux)$/, "reseau"],
];
const SETTER_MAX: Record<"titre" | "phrase" | InfoField, number> = {
  titre: 60,
  phrase: 140,
  adresse: 120,
  telephone: 40,
  horaires: 120,
  site: 80,
  reseau: 60,
};

/**
 * « N'oublie pas de mettre l'adresse », « n'enlève pas l'adresse », « garde l'adresse », « il manque l'adresse » : on la veut.
 * Lu mot à mot, « n'… pas » retirait l'adresse (C04-492).
 */
function sansOubli(said: string): string {
  // « Laisse tomber les étoiles » les retire.
  const tomber = /^laisse[rz]? tomber /i.exec(said);
  if (tomber) return `enlève ${said.slice(tomber[0].length)}`;
  const oubli = said.match(
    /^(?:surtout |mais )?(?:n['’]\s?|ne )?oubli(?:e|es|ez|er) (?:surtout )?pas (?:de (?!la |l['’])|d['’]\s?)?/i,
  );
  const garde =
    oubli ??
    said.match(
      /^(?:surtout )?(?:(?:ne |n['’]\s?)(?:surtout )?(?:pas )?(?:enl[eè]ve|retire|supprime|cache|efface|vire)(?:r|z|s)? (?:surtout )?(?:pas |jamais )?|(?:garde|gardez|laisse|laissez|conserve)r? |il (?:ne )?manque (?:plus |encore |juste )?(?:que |qu['’]\s?)?|pense[rz]? (?:aussi )?(?:à |au (?=t|n|s|l|v)))/i,
    );
  if (!garde) return said;
  const rest = said.slice(garde[0].length);
  // Le verbe est déjà dans la suite (« n'oublie pas d'enlever le logo ») : elle se lit seule.
  if (REMOVE.test(norm(rest)) || ADD.test(norm(rest))) return rest;
  if (oubli) return `ajoute ${rest}`;
  return TARGETS.some(([re]) => re.test(norm(rest))) ? `ajoute ${rest}` : said;
}

/** Ce que la carte ne sait pas faire, ou qui se fait ailleurs sur la page : une vraie réponse, jamais un changement au hasard. */
const REPONSES: [RegExp, string][] = [
  // « Ne change pas l'adresse », « garde le fond noir » : « ne… pas » retirait l'adresse, et le fond passait au noir (C04-495).
  [
    /^(?:surtout )?(?:(?:ne |n')?(?:change|modifie|touche|bouge)[rsz]* (?:surtout )?(?:pas|plus|rien)\b(?! mal)|(?:garde|laisse|conserve)[rz]? (?:l[ea]s? |l'|tout|comme|mon |ma |mes |ce ))/,
    "D'accord, cela reste comme sur la carte.",
  ],
  [
    /^(?:non )?(?:annule|annuler|reviens|revenir|retour|remets comme avant|defais)\b/,
    "Touchez « Annuler » sous la réponse concernée. « Recommence » remet la carte de départ.",
  ],
  [
    /^(?:merci|ok|okay|d'accord|super|parfait|c'est (?:parfait|bon|super|beau|tres bien)|top|genial|bonjour|bonsoir|salut)\b[^a-z]*$/,
    "Avec plaisir. La carte est prête à télécharger quand elle vous convient.",
  ],
  [/^(?:imprime|imprimer|telecharge|telecharger)\b/, "Touchez « Télécharger pour imprimer (PDF) », sous la carte."],
  [
    /\b(?:wi-?fi|e-?mail|mail|facebook|tiktok|whatsapp|snapchat|tripadvisor)\b/,
    "La carte n'a pas de place à part pour cela. Mettez-le dans la phrase : « Écris : … ».",
  ],
  [
    /\b(?:cadre|bordure|contour|photo|image|coins?|arrondi\w*|ombre|degrade)\b/,
    "La carte n'a ni cadre, ni photo, ni coins arrondis. Couleurs, police, format et textes se changent.",
  ],
  [
    /\blogo\b.*\b(?:grand|gros|petit|centre|gauche|droite|haut|bas)\b|\b(?:agrandi\w*|grossi\w*|redui\w*|centre\w*|deplace\w*|bouge\w*)\b.*\blogo\b/,
    "La taille et la place du logo suivent le format de la carte. Un format plus grand l'agrandit.",
  ],
  [
    /\bqr\b.*\b(?:haut|bas|gauche|droite|centre)\b/,
    "La place du QR code suit le format de la carte. Sa taille se change.",
  ],
];

/** Message le plus long lu par la carte. */
const MESSAGE_MAX = 400;
/** Un texte trop long n'est jamais coupé : la carte serait imprimée avec une phrase sans fin. */
const tropLong = (n: number, max: number) =>
  `Trop long : ${n} caractères, ${max} au plus. Rien n'est changé, raccourcissez puis renvoyez.`;

/** Sans les deux-points : « téléphone 06 12 34 56 78 », « change le titre en … ». Seulement si la valeur est évidente. */
const SANS_POINTS: RegExp[] = [
  /^(?:(?:change|changer|remplace|remplacer|modifie|mets)\s+)?(?:(?:mon|notre|le)\s+)?(t[ée]l[ée]phone|tel|num[ée]ro(?: de t[ée]l[ée]phone)?)\s+(?:(?:c['’])?est\s+(?:le\s+)?|par\s+(?:le\s+)?|en\s+)?(\+?\d[\d\s.]{7,})$/i,
  /^([ée]cris|[ée]crire)\s+(?!:|(?:en|plus|moins)\s|(?:le|la|les|l['’]|mon|notre)\s*(?:nom|titre|phrase|texte|slogan|lettres?|adresse|t[ée]l|num|horaires?|site)\b)([\s\S]+)$/i,
  /^(?:(?:nos|mes|les)\s+)?(horaires?)\s+((?:\d|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|du\s|tous\s)[\s\S]*)$/i,
  /^(?:(?:mon|notre|le)\s+)?(site(?: web| internet)?)\s+(\S+\.\S+)$/i,
  /^(?:(?:mon|notre|l['’])\s*)?(instagram|insta)\s+(?:(?:c['’])?est\s+)?(@\S+|\w+[._\d][\w.]*)$/i,
  // « Adresse 3 rue du Port, 13000 Marseille » : toute l'adresse, virgule comprise, mais pas la consigne qui suivrait.
  /^(?:(?:mon|notre|la|l['’])\s*)?(adresse)\s+(?:(?:c['’])?est\s+(?:le\s+|au\s+)?)?(?![\s\S]*(?:\set\s|,\s*)(?:(?:le|la|les|un|en|sans|avec|mets|ajoute|enl[èe]ve|retire)\s|fond|texte|[ée]toiles?|logo|verso|qr\b|t[ée]l|site|horaires?|insta|police))(\d[\s\S]*[a-z]{3}[\s\S]*)$/i,
  // « Le nom est Chez Paul » : une majuscule, sinon « le nom est coupé » deviendrait le nom.
  /^(?:[Ll]e|[Nn]otre|[Mm]on)\s+(nom|titre)\s+(?:est|c['’]est)\s+(?=[«"“]?\s*[A-ZÀ-Þ])([\s\S]+)$/,
  /^(?:[Aa]joute|[Mm]ets|[Rr]ajoute|[Ii]mprime)\s+(?:la|une)\s+(phrase)\s+(?=[«"“]|[A-ZÀ-Þ])([\s\S]+)$/,
  /^(?:change|changer|remplace|remplacer|modifie|modifier|mets|mettre)\s+(?:le|la|l['’]|notre|mon)\s*(titre|nom|phrase|slogan|adresse)\s+(?:en|par)\s+(?!(?:plus|moins)\s)([\s\S]+)$/i,
];

export interface CardMessageResult {
  card: ReviewCard;
  replies: string[];
  understood: boolean;
}

export const CARD_EXAMPLES = [
  "Fond bleu marine",
  "Écris : Merci de votre visite !",
  "Téléphone : 01 23 45 67 89",
  "Enlève les étoiles",
  "QR plus grand",
  "Police plus élégante",
  "Format chevalet",
];

/**
 * Applique un message du chat. Plusieurs consignes peuvent être données d'un coup (« fond noir et étoiles dorées »).
 * Une consigne de texte (« écris : … ») prend tout ce qui suit les deux-points, sans couper sur « et ».
 */
export function applyCardMessage(card: ReviewCard, message: string, d: CardDefaults): CardMessageResult {
  const raw = message.trim();
  if (raw.length > MESSAGE_MAX) return { card, replies: [tropLong(raw.length, MESSAGE_MAX)], understood: false };
  let c: ReviewCard = structuredClone(card);
  const replies: string[] = [];
  let understood = false;
  const unknown: string[] = [];
  if (/^tradui(?:s|re|t)\b/.test(norm(raw))) return { card: c, replies: [ASK_TRANSLATION], understood: true };

  // Consigne de texte sur tout le message : « mot : valeur » (la valeur peut contenir « et » ou des virgules).
  // « Mets Merci à tous à la place de la phrase. »
  const uni = raw.replace(/\s+/g, " ");
  const fin = norm(uni).search(/ a la place de la phrase\b/);
  const debut = /^(?:mets|mettre|[ée]cris) /i.exec(uni)?.[0].length;
  const whole = trySetter(c, debut && fin > debut ? `phrase : ${uni.slice(debut, fin)}` : sansOubli(raw));
  if (whole) return { card: c, replies: [whole], understood: true };

  const clauses = deuxCouleurs(raw)
    // « 8,5 x 5,5 cm » : la virgule d'un nombre ne sépare pas deux consignes. « Texte blanc sur fond noir » en fait deux.
    .split(
      /\s+(?:et|mais)\s+|\s*(?:[;\n]|,(?!\d))\s*|\s+puis\s+|\s+sur\s+(?:un\s+)?(?=fond\b)|\s+(?=(?:sans|avec)\s+(?:le |la |les |un )?(?:logo|verso|[ée]toiles?)(?=\s|$))/i,
    )
    .map((s) => s.trim())
    .filter(Boolean);
  let verb = "";
  for (const said of clauses) {
    // « Retire l'adresse et le téléphone » : le verbe vaut pour les deux.
    const bare =
      /^(?:le |la |les |l'|nos |notre |mon |mes )?(?:logo|verso|adresse|telephone|numero|horaires?|site|instagram|insta|etoiles?|phrase)$/;
    const dit = sansOubli(said);
    const own = norm(dit);
    const v = own.match(REMOVE)?.[0] ?? own.match(ADD)?.[0];
    if (v) verb = v;
    const clause = !v && verb && bare.test(own) ? `${verb} ${dit}` : dit;
    const set = trySetter(c, clause);
    if (set) {
      replies.push(set);
      understood = true;
      continue;
    }
    const n = norm(clause);
    const before = JSON.stringify(c);
    const r = applyClause(c, n, clause, d);
    c = r.card;
    if (r.reply) {
      replies.push(r.reply);
      understood = true;
    } else if (JSON.stringify(c) === before) unknown.push(said);
  }
  // Jugé une fois toutes les consignes lues : « texte blanc et fond noir » se lit très bien.
  if (JSON.stringify(c.colors) !== JSON.stringify(card.colors) && contrast(c.colors.texte, c.colors.fond) < 2)
    replies.push("Attention : les textes du recto se lisent mal sur ce fond.");
  if (unknown.length)
    replies.push(
      `Je n'ai pas compris « ${unknown.join(" », « ")} ». Essayez par exemple : ${CARD_EXAMPLES.slice(0, 4)
        .map((e) => `« ${e} »`)
        .join(", ")}.`,
    );
  return { card: c, replies, understood };
}

/**
 * « Noir et or » : fond noir, textes dorés, alors que la seconde couleur remplaçait la première. « Fond noir texte doré » : deux
 * consignes sans « et » ni virgule, dont la première était perdue.
 */
function deuxCouleurs(raw: string): string {
  const pair = raw.match(/^(.+?)\s+(et|sur)\s+(.+?)[.!\s]*$/i);
  if (pair) {
    const [un, deux] = [norm(pair[1]!), norm(pair[3]!)];
    if (findColor(un) && findColor(deux) && couleurSeule(un) && couleurSeule(deux))
      return pair[2]!.toLowerCase() === "sur" ? `fond ${deux}, textes ${un}` : `fond ${un}, textes ${deux}`;
  }
  return raw.replace(/\s+(?=(?:textes?|[ée]critures?|lettres?|[ée]toiles?|fond)\s)/gi, (space, at: number) => {
    const avant = raw
      .slice(0, at)
      .split(/[,;\n]|\s+et\s+/)
      .at(-1)!;
    return findColor(norm(avant)) && !/\s(?:et|du|des|de|le|les|la|sur|un)$/i.test(avant) ? ", " : space;
  });
}

/** « Mets la phrase en anglais » : ALTAIR ne traduit pas, et n'imprime surtout pas le mot « anglais ». */
const LANGUES = /^(?:anglais|espagnol|italien|allemand|portugais|chinois|japonais|arabe|neerlandais|russe|francais)$/;
const ASK_TRANSLATION =
  "Je ne traduis pas : donnez la phrase dans la langue voulue, par exemple « Écris : Your feedback matters! ».";

/** « champ : valeur », le champ en 30 signes au plus. Coupe directe : une expression relisait les espaces en boucle. */
function champEtValeur(text: string): [string, string, string] | null {
  const deuxPoints = text.indexOf(":");
  const champ = text.slice(0, Math.max(0, deuxPoints)).trim();
  return champ && champ.length <= 30 ? [text, champ, text.slice(deuxPoints + 1).trimStart()] : null;
}

/** « téléphone : 01 23 … », « écris : … » : modifie la carte et rend la réponse, ou null si ce n'est pas une consigne de texte. */
function trySetter(c: ReviewCard, text: string): string | null {
  const libre = SANS_POINTS.map((re) => text.trim().match(re)).find(Boolean);
  // « Change le nom en doré » parle de la couleur, pas du nom.
  const colon =
    libre && !(/^(titre|nom|phrase)$/i.test(libre[1]!) && COLOR_WORDS.some(([w]) => norm(libre[2]!) === w))
      ? libre
      : champEtValeur(text);
  if (!colon) return null;
  // « Ajoute les horaires : 12 h – 14 h 30 et 19 h – 22 h 30 » : le verbe et l'article ne changent rien au champ.
  const key = norm(colon[1]!).replace(
    /^(?:(?:ajoute|ajouter|rajoute|affiche|afficher|mets|mettre|change|changer|remplace|remplacer)\s+)?(?:nouvelle |nouveau |nouveaux |le |la |les |l'|nos |notre |mon |mes )?(?=\S)/,
    "",
  );
  const hit = SETTERS.find(([re]) => re.test(key));
  if (!hit) return null;
  const field = hit[1];
  const translate = libre && field === "phrase" && LANGUES.test(norm(libre[2]!));
  if (translate) return ASK_TRANSLATION;
  let value = colon[2]!.trim();
  // « Écris "Merci !" en bas » : seulement ce qui est entre guillemets. « Écris Merci en doré » : la couleur n'est pas du texte.
  const cite = value.match(/^[«"“]([^»"”]+)[»"”]/);
  const teinte = libre && field === "phrase" ? value.match(/^(.*\S)\s+en\s+(.+?)[.\s]*$/i) : null;
  const couleur = teinte ? COLOR_WORDS.find(([w]) => w === norm(teinte[2]!))?.[1] : undefined;
  if (cite) value = cite[1]!.trim();
  else if (couleur) value = teinte![1]!;
  value = value.replace(/^[«"“]\s*|\s*[»"”]$/g, "");
  if (value.length > SETTER_MAX[field]) return tropLong(value.length, SETTER_MAX[field]);
  if (field === "titre") {
    c.titre = value;
    return value ? `Nom affiché : « ${value} ».` : "Nom retiré.";
  }
  if (field === "phrase") {
    c.phrase = value;
    if (couleur) {
      c.colors.texte = couleur;
      return `Phrase du recto remplacée. Textes du recto : ${colorName(couleur)}.`;
    }
    return value ? "Phrase du recto remplacée." : "Phrase retirée.";
  }
  c.infos[field] = value;
  if (value) c.verso = true;
  return value ? `${INFO_LABELS[field]} : ${value}.` : `${REMOVED[field]} du verso.`;
}

const TEXT_FULL =
  "Les textes prennent déjà toute la place possible ; agrandissez le format ou raccourcissez la phrase.";
/** Ce qui suit « ajoute le numéro… » est-il vraiment un numéro ? « de téléphone » ou « du restaurant » ne s'impriment pas. */
const PLAUSIBLE: Record<InfoField, RegExp> = {
  adresse: /^(?!(?:du|de|des|complète|en)\b)[\s\S]*\p{L}/iu,
  telephone: /(?:\d[\s.-]*){6}/,
  horaires: /\d|midi|soir|tous les|7j/i,
  site: /\S\.\S/,
  reseau: /^@?[\w.]+$|[/@]/,
};

type Clause = { card: ReviewCard; reply: string | null };

/** Taille de la carte. */
function applyFormat(c: ReviewCard, n: string): Clause | null {
  const dims = n.match(/(\d{1,3}(?:[.,]\d)?)\s*(?:mm|cm)?\s*(?:x|×|sur|par)\s*(\d{1,3}(?:[.,]\d)?)\s*(mm|cm)?/);
  if (dims && !/\bqr\b/.test(n)) {
    const [a, b] = [Number(dims[1]!.replace(",", ".")), Number(dims[2]!.replace(",", "."))];
    // « Format 10 x 15 » : des centimètres, une carte de 10 mm n'existe pas.
    const k = dims[3] === "cm" || (!dims[3] && Math.max(a, b) <= CARD_MAX_MM / 10) ? 10 : 1;
    const w = a * k,
      h = b * k;
    if (w < CARD_MIN_MM || h < CARD_MIN_MM || w > CARD_MAX_MM || h > CARD_MAX_MM)
      return { card: c, reply: `Taille possible : de ${CARD_MIN_MM} à ${CARD_MAX_MM} mm de côté.` };
    c.format = "libre";
    c.custom = { w, h };
    return { card: c, reply: `Format ${fmt(w)} × ${fmt(h)} mm.` };
  }
  if (/chevalet|a6/.test(n)) {
    c.format = "chevalet";
    return { card: c, reply: "Format chevalet de table A6 (105 × 148 mm)." };
  }
  if (/autocollant|sticker|vitrine|(?:format|carte) carree?\b/.test(n)) {
    c.format = "autocollant";
    return { card: c, reply: "Format autocollant 10 × 10 cm." };
  }
  const autre = /\ba5\b/.test(n) ? { w: 148, h: 210 } : /carte postale/.test(n) ? { w: 148, h: 105 } : null;
  if (autre) {
    c.format = "libre";
    c.custom = autre;
    return { card: c, reply: `Format ${autre.w} × ${autre.h} mm.` };
  }
  const sens = /paysage|horizontal/.test(n) ? "large" : /portrait|vertical/.test(n) ? "haut" : null;
  if (sens) {
    const { w, h } = cardSize(c);
    const [min, max] = [Math.min(w, h), Math.max(w, h)];
    if (min === max)
      return { card: c, reply: "Le format est carré : donnez la taille voulue, par exemple « 90 x 60 mm »." };
    if (w > h !== (sens === "large")) {
      c.format = "libre";
      c.custom = sens === "large" ? { w: max, h: min } : { w: min, h: max };
    }
    return {
      card: c,
      reply: sens === "large" ? `Format ${fmt(max)} × ${fmt(min)} mm.` : `Format ${fmt(min)} × ${fmt(max)} mm.`,
    };
  }
  if (
    /\b(?:carte|format)\b.*\b(?:grande?|petite?)\b|\b(?:grande?|petite?)\b.*\b(?:carte|format)\b|\b(?:agrandi|redui)\w*\b.*\bcarte\b/.test(
      n,
    ) &&
    !/petite carte/.test(n)
  )
    return {
      card: c,
      reply: "Dites la taille : « carte de visite », « chevalet », « autocollant », ou « 90 x 60 mm ».",
    };
  if (/carte de visite|format carte|petite carte/.test(n)) {
    c.format = "carte";
    return { card: c, reply: "Format carte de visite 85 × 55 mm." };
  }
  return null;
}

/** Taille du QR code. */
function applyQr(c: ReviewCard, n: string): Clause | null {
  if (/\bqr\b|qrcode|code qr/.test(n)) {
    const mm = n.match(/(\d{1,2}(?:[.,]\d)?)\s*(mm|cm)/);
    let next = c.qrMm;
    if (mm) next = Number(mm[1]!.replace(",", ".")) * (mm[2] === "cm" ? 10 : 1);
    else if (/plus grand|agrandi|grossi|plus gros|plus visible|trop petit/.test(n)) next = c.qrMm + 4;
    else if (/plus petit|reduis|reduire|diminue|moins grand|retreci|rapetiss|trop g(?:rand|ros)/.test(n))
      next = c.qrMm - 4;
    else return { card: c, reply: null };
    next = Math.max(QR_MIN_MM, Math.min(80, Math.round(next)));
    const fitMax = (() => {
      const { w, h } = cardSize(c);
      const m = Math.max(4, Math.min(w, h) * 0.09);
      return w >= h * 1.25 ? Math.min(h - 2 * m, w * 0.45) : Math.min(w - 2 * m, h * 0.42);
    })();
    c.qrMm = next;
    const shown = Math.round(Math.min(next, fitMax));
    const advice =
      shown < QR_ADVISED_MM ? ` Attention : sous ${QR_ADVISED_MM} mm, certains téléphones le lisent mal.` : "";
    const limit = next > fitMax + 0.5 ? ` (le plus grand possible sur ce format)` : "";
    return { card: c, reply: `QR code à ${shown} mm${limit}.${advice}` };
  }
  return null;
}

/** Police et taille des textes. */
function applyFont(c: ReviewCard, n: string): Clause | null {
  if (
    /police|ecriture|typo|caractere|\b(?:plus|style|look|carte)\b.*\b(?:moderne|elegant|chic|raffine|classique|retro|sobre|decontract)/.test(
      n,
    )
  ) {
    const f = FONT_WORDS.find(([re]) => re.test(n));
    if (f) {
      c.font = f[1];
      return { card: c, reply: `Police du nom : ${fontLabel(f[1])}.` };
    }
    if (/plus grand|plus gros/.test(n))
      return {
        card: c,
        reply: TEXT_FULL,
      };
    if (/police|typo/.test(n) && !findColor(n))
      return { card: c, reply: "Quelle police ? Moderne, élégante, classique, manuscrite, rétro ou ardoise." };
    // « Écriture blanche » : la couleur se lit ensuite.
    if (!findColor(n)) return { card: c, reply: null };
  }

  const BIGGER =
    /(?:texte|lettre|nom|titre|phrase)s?\b.*\b(?:plus (?:grand|gros)|en gros|trop petit)|\b(?:agrandi|grossi)\w*\b.*\b(?:texte|lettre|nom|titre|phrase)/;
  if (BIGGER.test(n)) return { card: c, reply: TEXT_FULL };
  return null;
}

/** Couleur du fond, des textes, des détails ou du verso. */
function applyColor(c: ReviewCard, n: string): Clause | null {
  const color = findColor(n);
  const plus = n.match(/\bplus (fonce|sombre|clair)/);
  if (!color && plus) {
    const k = /verso|dos\b/.test(n)
      ? "verso"
      : /texte|ecri|lettre|nom|titre/.test(n)
        ? "texte"
        : /etoile|detail/.test(n)
          ? "accent"
          : "fond";
    c.colors[k] = nuance(c.colors[k], plus[1] === "clair" ? 255 : 0);
    if (k === "fond" && contrast(c.colors.texte, c.colors.fond) < 2)
      c.colors.texte = lum(c.colors.fond) < 0.5 ? "#ffffff" : "#1f2633";
    const quoi = { verso: "Fond du verso", texte: "Textes du recto", accent: "Couleur des détails", fond: "Fond" }[k];
    return { card: c, reply: `${quoi} plus ${plus[1] === "clair" ? "clair" : "foncé"}${k === "texte" ? "s" : ""}.` };
  }
  if (color) {
    const set = (k: keyof ReviewCard["colors"], label: string) => {
      c.colors[k] = color;
      return { card: c, reply: `${label} : ${colorName(color)}.` };
    };
    if (/verso|dos\b/.test(n)) return set("verso", "Fond du verso");
    if (/etoile|accent|detail/.test(n)) {
      c.stars = /etoile/.test(n) ? true : c.stars;
      return set("accent", /etoile/.test(n) ? "Étoiles" : "Couleur des détails");
    }
    if (/texte|ecri[ts]|lettre|nom|titre|police/.test(n)) return set("texte", "Textes du recto");
    if (/fond|couleur|arriere|carte/.test(n) || couleurSeule(n)) {
      c.colors.fond = color;
      // Garder le texte lisible : blanc sur fond foncé, encre foncée sur fond clair.
      if (Math.abs(lum(c.colors.fond) - lum(c.colors.texte)) < 0.4 || contrast(c.colors.texte, c.colors.fond) < 2)
        c.colors.texte = lum(color) < 0.5 ? "#ffffff" : "#1f2633";
      return { card: c, reply: `Fond : ${colorName(color)}.` };
    }
  }
  return null;
}

/** Information du verso : « ajoute instagram @lesoleildor » donne la valeur après le mot. */
function addInfo(c: ReviewCard, target: InfoField, original: string, d: CardDefaults): Clause {
  const after = original
    .replace(
      /^.*?(adresse|num[ée]ro(?: de t[ée]l[ée]phone)?|t[ée]l[ée]phone|\btel\b|horaires?|site(?: web| internet)?|instagram|insta|r[ée]seaux?)\s*/i,
      "",
    )
    .replace(/\s*\b(?:au|sur le) (?:verso|dos)\s*$/i, "")
    .trim();
  // « Garde l'adresse » ne remplace pas celle qui est écrite ; sinon celle de la fiche, avec son numéro lisible.
  const fallback = c.infos[target] || defaultCard(d).infos[target];
  const value = after && !original.trim().startsWith(after) && PLAUSIBLE[target].test(after) ? after : fallback;
  if (value.length > SETTER_MAX[target]) return { card: c, reply: tropLong(value.length, SETTER_MAX[target]) };
  if (!value) return { card: c, reply: `Donnez la valeur, par exemple « ${INFO_LABELS[target].toLowerCase()} : … ».` };
  c.infos[target] = value;
  c.verso = true;
  return { card: c, reply: `${ADDED[target]} au verso : ${value}.` };
}

/** Ajouter ou retirer un élément. */
function applyElement(c: ReviewCard, n: string, original: string, d: CardDefaults, adding: boolean): Clause | null {
  const target = TARGETS.find(([re]) => re.test(n))?.[1];
  if (!target) return null;
  if (target === "stars") {
    c.stars = adding;
    return { card: c, reply: adding ? "Étoiles affichées." : "Étoiles retirées." };
  }
  if (target === "logo") {
    c.logo = adding;
    return {
      card: c,
      reply: adding ? "Logo affiché (ajoutez-le plus bas s'il n'est pas encore enregistré)." : "Logo retiré.",
    };
  }
  if (target === "verso") {
    c.verso = adding;
    return { card: c, reply: adding ? "Verso imprimé." : "Pas de verso : la carte s'imprime d'un seul côté." };
  }
  if (target === "phrase") {
    if (adding) {
      c.phrase = c.phrase || DEFAULT_PHRASE;
      return { card: c, reply: "Phrase remise." };
    }
    c.phrase = "";
    return { card: c, reply: "Phrase retirée." };
  }
  if (adding) return addInfo(c, target, original, d);
  c.infos[target] = "";
  return { card: c, reply: `${REMOVED[target]} du verso.` };
}

function applyClause(card: ReviewCard, n: string, original: string, d: CardDefaults): Clause {
  const c = card;
  const langue = /\ben (\w+)$/.exec(n)?.[1];
  const dit = REPONSES.find(([re]) => re.test(n))?.[1] ?? (langue && LANGUES.test(langue) ? ASK_TRANSLATION : null);
  if (dit) return { card: c, reply: dit };
  if (/reinitialis|par defaut|recommence|repars de zero/.test(n))
    return { card: defaultCard(d), reply: "Carte remise comme au départ." };
  if (/couleurs? (du logo|de (la|ma|notre) charte|de (la|ma) marque)/.test(n)) {
    if (!d.brand)
      return {
        card: c,
        reply: "Aucune charte enregistrée : dites par exemple « fond bleu marine ».",
      };
    c.colors = { ...c.colors, fond: d.brand.fond, texte: d.brand.texte, accent: d.brand.accent };
    return { card: c, reply: "Couleurs de votre charte appliquées." };
  }

  // « Recto seulement », « un seul côté » : pas de verso. « Recto verso » en veut un.
  if (/recto (?:seul|uniquement)|que le recto|seul cote/.test(n)) return applyElement(c, "verso", original, d, false)!;
  if (/^(?:en )?recto[ -]?verso$/.test(n)) return applyElement(c, "verso", original, d, true)!;
  const removing = REMOVE.test(n),
    adding = !removing && ADD.test(n);
  const done =
    applyFormat(c, n) ??
    applyQr(c, n) ??
    applyFont(c, n) ??
    (removing ? null : applyColor(c, n)) ??
    (removing || adding ? applyElement(c, n, original, d, adding) : null);
  return done ?? { card: c, reply: null };
}

const fontLabel = (f: PosterFont) =>
  connu(CUSTOM_FONTS, f) ? CUSTOM_FONTS[f].label : f === "moderne" ? "Moderne" : "Classique";
const COLOR_LABELS: Record<string, string> = {
  "#e8b931": "doré",
  "#f6efe3": "crème",
  "#0c3974": "bleu marine",
  "#6d1a2a": "bordeaux",
  "#3a3f47": "gris foncé",
  "#8fc3ea": "bleu ciel",
  "#1f3d2b": "vert sapin",
  "#123a73": "bleu foncé",
  "#1f4a33": "vert foncé",
  "#8e1f24": "rouge foncé",
  "#f8dbe3": "rose pâle",
  "#f9e9a9": "jaune pâle",
  "#0f4c5c": "bleu pétrole",
  "#0f7a55": "vert émeraude",
};
const colorName = (h: string) => COLOR_LABELS[h] ?? COLOR_WORDS.find(([, c]) => c === h)?.[0] ?? h;

export const cardFileName = (name: string, c: Pick<ReviewCard, "format" | "custom">, sheet: boolean) => {
  const slug =
    norm(name)
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "carte";
  return `carte-avis-${slug}-${c.format}${sheet ? "-planche" : ""}.pdf`;
};

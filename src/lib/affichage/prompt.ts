/**
 * Affichage, v0.269 : « décrivez votre affiche en une phrase ».
 *
 * Lecture par règles (aucune IA payante, rien n'est envoyé) : la phrase est lue à chaque frappe et l'affiche
 * se règle aussitôt (modèle, textes, date et heure, équipes, prix, couleurs, police, alignement, taille).
 * Ce module ne dessine pas d'image : la photo vient de la médiathèque. Ce qui n'est pas compris est laissé tel quel.
 */
import {
  ALIGN_LABELS, POSTER_FONTS, POSTER_FORMATS, eventLabel, formatLabel, initialPoster, inkOn, posterTemplate, printable,
  type Align, type CustomSize, type Orientation, type PhotoMode, type PosterColors, type PosterFields, type PosterFont, type PosterFormat, type PosterStyle,
} from "./rules";

export type PromptReading = {
  template: string | null;
  fields: Partial<PosterFields>;
  colors: Partial<PosterColors>;
  font?: PosterFont;
  align?: Align;
  photo?: PhotoMode;
  format?: PosterFormat;
  orientation?: Orientation;
  custom?: CustomSize;
  /** AAAA-MM-JJ */
  date?: string;
  /** HH:MM, et fin éventuelle (« de 18 h à 20 h »). */
  time?: string;
  until?: string;
  /** Période « du … au … » : écrite en sous-titre, la date ne sert qu'à ranger l'affiche. */
  period?: boolean;
  /** Ce qui a été compris, en clair (affiché sous la phrase). */
  understood: string[];
};

/** Minuscules sans accents, caractère par caractère : les positions restent celles du texte saisi. */
function fold(s: string): string {
  let out = "";
  for (const ch of s) {
    const f = ch.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    out += f.length === ch.length ? f : ch.toLowerCase().length === ch.length ? ch.toLowerCase() : ch;
  }
  return out;
}
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/* ── Modèle ── */
const TEMPLATE_WORDS: [string, RegExp][] = [
  ["saint_valentin", /\bsaint[- ]?valentin|\bst[- ]valentin|\bamoureux\b/],
  ["nouvel_an", /\breveillon|\bnouvel[- ]an|\bsaint[- ]sylvestre|\b31 decembre\b/],
  ["petit_dejeuner", /\bpetit[- ]?dej/],
  ["tea_time", /\btea[- ]?time|\bgouter\b/],
  ["happy_hour", /\bhappy[- ]?hours?\b|\bafterwork\b|\bapero\b/],
  ["soiree_karaoke", /\bkaraok/],
  ["brunch", /\bbrunch/],
  ["formule_du_jour", /\bformules? du (jour|midi)\b/],
  ["menu_du_jour", /\bmenu du jour\b/],
  ["plat_du_jour", /\bplat du jour\b/],
  // v0.379 : affiches de tous les jours.
  ["recrutement", /\brecrut|\bembauch|\boffre d.emploi\b/],
  ["wifi", /\bwi-?fi\b/],
  ["allergenes", /\ballergen/],
  ["avis", /\bavis (google|clients?)\b|\blaissez[- ]nous un avis\b|\bnotez[- ]nous\b/],
  ["a_emporter", /\ba emporter\b|\btake ?away\b|\bclick (and|&|et) collect\b|\bvente a emporter\b/],
  ["horaires", /\bhoraires? d.ouverture\b|\bnos horaires\b|\bheures d.ouverture\b/],
  ["fermeture", /\bfermetures?\b|\bferme(s|e|es)?\b(?! a)|\bconges\b/],
  ["soiree_match", /\bmatch\b|\bfoot(ball)?\b|\brugby\b|\bligue des champions\b|\bcoupe du monde\b|\bsix nations\b|\bligue 1\b|\bfinale\b|\b(contre|vs\.?)\b/],
];

/* ── Couleurs ── */
const COLORS: [string, string, string][] = [
  ["bleu marine", "#0b2147", "bleu marine"], ["bleu nuit", "#0b2147", "bleu nuit"], ["bleu ciel", "#7cb7e8", "bleu ciel"], ["rose vif", "#ff5c8a", "rose vif"],
  ["vert sapin", "#1f3a2c", "vert sapin"], ["vert olive", "#6b7a2f", "vert olive"], ["marine", "#0b2147", "bleu marine"],
  ["bleue", "#1f4e9c", "bleu"], ["bleu", "#1f4e9c", "bleu"], ["rouge", "#c42f33", "rouge"], ["bordeaux", "#5a0f1f", "bordeaux"],
  ["noire", "#111111", "noir"], ["noir", "#111111", "noir"], ["blanche", "#ffffff", "blanc"], ["blanc", "#ffffff", "blanc"],
  ["verte", "#1f6b3a", "vert"], ["vert", "#1f6b3a", "vert"], ["jaune", "#f2c94c", "jaune"], ["doree", "#c9a227", "doré"], ["dore", "#c9a227", "doré"], ["or", "#c9a227", "doré"],
  ["orange", "#e8772e", "orange"], ["rose", "#f2b8c6", "rose"], ["violette", "#5b2a86", "violet"], ["violet", "#5b2a86", "violet"], ["mauve", "#8e6bb0", "mauve"],
  ["beige", "#f6efe3", "beige"], ["creme", "#fbf4e6", "crème"], ["grise", "#6b7280", "gris"], ["gris", "#6b7280", "gris"], ["turquoise", "#1aa6a6", "turquoise"],
  ["marron", "#6b4423", "marron"], ["chocolat", "#3b2418", "chocolat"], ["argent", "#c0c0c0", "argent"], ["corail", "#ff7f61", "corail"], ["kaki", "#5c5b35", "kaki"],
];

/* ── Dates ── */
const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MONTHS: [RegExp, number][] = [
  [/^janv/, 1], [/^fev/, 2], [/^mars/, 3], [/^avr/, 4], [/^mai/, 5], [/^juin/, 6], [/^juil/, 7], [/^aou/, 8], [/^sept/, 9], [/^oct/, 10], [/^nov/, 11], [/^dec/, 12],
];
const NUMBERS: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, quinze: 15 };
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (today: string, n: number) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const hhmm = (h: number, m: number) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
const hourLabel = (t: string) => { const [h, m] = t.split(":"); return `${Number(h)} h${m === "00" ? "" : ` ${m}`}`; };

function readDate(f: string, today: string): string | null {
  if (/\b(aujourd'?hui|ce soir|ce midi|ce matin|cet apres-midi)\b/.test(f)) return today;
  if (/\bapres[- ]demain\b/.test(f)) return addDays(today, 2);
  if (/\bdemain\b/.test(f)) return addDays(today, 1);
  const inN = /\bdans (\d{1,2}|un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|quinze) (jours?|semaines?)\b/.exec(f);
  if (inN) { const n = NUMBERS[inN[1]!] ?? Number(inN[1]); return addDays(today, inN[2]!.startsWith("semaine") ? 7 * n : n); }
  const dm = /\b(\d{1,2})(?:er)? (janv\w*|fev\w*|mars|avr\w*|mai|juin|juil\w*|aout|sept\w*|oct\w*|nov\w*|dec\w*)\.?(?: (\d{4}))?\b/.exec(f);
  const slash = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(f);
  let day = 0, month = 0, year = 0;
  if (dm) { day = Number(dm[1]); month = MONTHS.find(([r]) => r.test(dm[2]!))?.[1] ?? 0; year = dm[3] ? Number(dm[3]) : 0; }
  else if (slash) { day = Number(slash[1]); month = Number(slash[2]); year = slash[3] ? Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3]) : 0; }
  if (day && month >= 1 && month <= 12) {
    const y0 = Number(today.slice(0, 4));
    let y = year || y0;
    const make = (yy: number) => { const d = new Date(Date.UTC(yy, month - 1, day)); return d.getUTCMonth() === month - 1 ? iso(d) : null; };
    let out = make(y);
    if (out && !year && out < today) { y += 1; out = make(y); }
    if (out) return out;
  }
  const wd = /\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b( prochain)?/.exec(f);
  if (wd && !/\b(tous les|chaque|du) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)/.test(f)) {
    const target = WEEKDAYS.indexOf(wd[1]!);
    const cur = new Date(`${today}T12:00:00Z`).getUTCDay();
    let n = (target - cur + 7) % 7;
    if (wd[2] && n === 0) n = 7;
    return addDays(today, n);
  }
  return null;
}

function readTimes(f: string): string[] {
  const out: string[] = [];
  const re = /\b([01]?\d|2[0-3])(?:\s?h\s?([0-5]\d)?|:([0-5]\d))(?![\w€])/g;
  for (const m of f.matchAll(re)) out.push(hhmm(Number(m[1]), Number(m[2] ?? m[3] ?? 0)));
  return out;
}

/** Phrase de récurrence (« tous les jours », « du lundi au vendredi », « chaque samedi »). */
function readRecurrence(original: string, f: string): string | null {
  const m = /\b(tous les (jours|soirs|matins|midis|week-ends?|(lun|mar|mercre|jeu|vendre|same|diman)\w*s?)|du (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) au (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)|chaque (jour|soir|matin|midi|week-end|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))\b/.exec(f);
  return m ? original.slice(m.index, m.index + m[0].length) : null;
}

/* ── Équipes ── */
const STOP = new Set(["match", "le", "la", "les", "l'", "du", "de", "des", "soiree", "ce", "cette", "entre", "a", "à", "pour", "et", "avec", "en", "diffusion", "retransmission", "sur", "au",
  "finale", "demi-finale", "quart", "ecran", "geant", "live", "direct", "demain", "apres-demain", "ce soir", "aujourd'hui", "dans", "affiche", "une", "un", ...WEEKDAYS]);
function teamName(tokens: string[]): string {
  return tokens.map((t) => (t === t.toLowerCase() && t.length <= 3 && /^[a-z]+$/.test(t) ? t.toUpperCase() : cap(t))).join(" ");
}
function readTeams(original: string): [string, string] | null {
  const toks = original.replace(/[«»"“”]/g, " ").split(/\s+/).filter(Boolean);
  const i = toks.findIndex((t, k) => k > 0 && k < toks.length - 1 && /^(contre|vs\.?|v\.?|[-–]|face)$/i.test(t));
  if (i < 0) return null;
  const clean = (t: string) => t.replace(/^[,.;:!?()]+|[,.;:!?()]+$/g, "");
  const okTok = (t: string) => { const c = fold(clean(t)); return c && !STOP.has(c) && !/\d/.test(c) && !COLORS.some(([n]) => n === c); };
  const before: string[] = [];
  for (let k = i - 1; k >= 0 && before.length < 3; k--) { if (!okTok(toks[k]!) || /[,.;:]$/.test(toks[k]!)) break; before.unshift(clean(toks[k]!)); }
  let j = i + 1;
  if (/^face$/i.test(toks[i]!) && /^(a|à)$/i.test(toks[j] ?? "")) j++;
  const after: string[] = [];
  for (let k = j; k < toks.length && after.length < 3; k++) { if (!okTok(toks[k]!)) break; after.push(clean(toks[k]!)); if (/[,.;:]$/.test(toks[k]!)) break; }
  return before.length && after.length ? [teamName(before), teamName(after)] : null;
}

/* ── Prix ── */
const PRICE = /(\d+(?:[.,]\d{1,2})?)\s?(?:€|euros?\b|eur\b)/g;
const fmtPrice = (n: string) => { const [i, d] = n.replace(".", ",").split(","); return `${i}${d ? `,${d.padEnd(2, "0")}` : ""} €`; };
const PRICE_SUFFIX = /^\s*(par personne|par pers\.?|pour deux|pour 2|le verre|la pinte|la part|le menu|au lieu de \d+(?:[.,]\d{1,2})?\s?(?:€|euros?))/i;
const PRICE_STOP = new Set(["avec", "et", "offre", "promo", "prix", "a", "à", "de", "a partir", ":", "=", ...STOP]);

/** Éléments à prix (« pinte à 5 € », « formule 15 euros par personne »). */
function readPrices(original: string, f: string): { label: string; name: string; price: string }[] {
  const out: { label: string; name: string; price: string }[] = [];
  let last = 0;
  for (const m of f.matchAll(PRICE)) {
    const start = m.index!, end = start + m[0].length;
    const head = original.slice(last, start);
    const words = head.split(/[\s]+/).filter(Boolean);
    const name: string[] = [];
    for (let k = words.length - 1; k >= 0 && name.length < 4; k--) {
      const w = words[k]!.replace(/[,;:.!?()]+$/, "");
      if (/[,;:.!?]$/.test(words[k]!) && k !== words.length - 1) break;
      const fw = fold(w);
      if (!w || /\d/.test(w) || readTimes(fw).length || PRICE_STOP.has(fw) && name.length === 0 && (fw === "a" || fw === "à" || fw === ":" || fw === "=" || fw === "de")) { if (name.length === 0 && /^(a|à|:|=|de)$/.test(fw)) continue; break; }
      if (STOP.has(fw) || fw === "offre" || fw === "promo" || fw === "prix") break;
      name.unshift(w);
    }
    const suffix = PRICE_SUFFIX.exec(original.slice(end));
    const price = fmtPrice(m[1]!) + (suffix ? ` ${suffix[1]!.toLowerCase().replace(/(\d+(?:[.,]\d{1,2})?)\s?(?:€|euros?)/, (_x, n: string) => fmtPrice(n))}` : "");
    const nm = cap(name.join(" "));
    out.push({ name: nm, price, label: nm ? `${nm} à ${price}` : cap(price) });
    last = end + (suffix ? suffix[0].length : 0);
  }
  return out;
}

/** Valeur après une étiquette « titre : … » jusqu'au prochain « ; », retour à la ligne ou étiquette. */
function labelled(original: string, f: string, labels: string): string | null {
  const m = new RegExp(`(?:^|[\\s;,\\n])(?:${labels})\\s*:\\s*`).exec(f);
  if (!m) return null;
  const start = m.index + m[0].length;
  const rest = original.slice(start);
  const stop = /;|\n|\s(?:titre|sous-titre|offre|bas|pied|lignes|au menu|au programme)\s*:/i.exec(rest);
  return rest.slice(0, stop ? stop.index : undefined).trim().replace(/[.,]$/, "") || null;
}

/** Lit la phrase. `today` : date du jour AAAA-MM-JJ (Paris). */
export function readPrompt(prompt: string, today: string): PromptReading {
  const original = printable(prompt).slice(0, 600);
  const f = fold(original);
  const r: PromptReading = { template: null, fields: {}, colors: {}, understood: [] };
  if (!f.trim()) return r;

  // Textes donnés explicitement.
  const title = labelled(original, f, "titre") ?? (/[«"“]([^»"”]{2,60})[»"”]/.exec(original)?.[1]?.trim() || null);
  const sub = labelled(original, f, "sous-titre|sous titre");
  const offer = labelled(original, f, "offre|promo");
  const foot = labelled(original, f, "bas|pied|bas de page|en bas");
  if (title) r.fields.titre = title;
  if (sub) r.fields.sous_titre = sub;
  if (foot) r.fields.pied = foot;

  const tpl = TEMPLATE_WORDS.find(([, re]) => re.test(f));
  if (tpl) { r.template = tpl[0]; r.understood.push(`Modèle : ${posterTemplate(tpl[0])!.label}`); }

  // Équipes (soirée match).
  const teams = readTeams(original);
  if (teams && (r.template === "soiree_match" || !r.template)) {
    r.template = "soiree_match";
    if (!r.understood.length) r.understood.push("Modèle : Soirée match");
    if (!sub) r.fields.sous_titre = `${teams[0]} – ${teams[1]}`;
    r.understood.push(`Affiche : ${teams[0]} – ${teams[1]}`);
  }

  // Période « du 24 au 26 décembre » : écrite telle quelle, la date de début range l'affiche.
  const period = /\bdu (\d{1,2})(?:er)?(?: (janv\w*|fev\w*|mars|avr\w*|mai|juin|juil\w*|aout|sept\w*|oct\w*|nov\w*|dec\w*))? au (\d{1,2})(?:er)? (janv\w*|fev\w*|mars|avr\w*|mai|juin|juil\w*|aout|sept\w*|oct\w*|nov\w*|dec\w*)\b/.exec(f);
  if (period && !sub) {
    r.fields.sous_titre = cap(original.slice(period.index, period.index + period[0].length));
    r.period = true;
    r.understood.push(`Période : ${original.slice(period.index, period.index + period[0].length)}`);
  }
  // Date et heure.
  const date = period ? readDate(`${period[1]} ${period[2] ?? period[4]}`, today) : readDate(f, today);
  const times = readTimes(f.replace(PRICE, " "));
  const range = /\bde ([01]?\d|2[0-3])\s?h\s?([0-5]\d)?\s?(?:a|-|–|jusqu'a)\s?([01]?\d|2[0-3])\s?h\s?([0-5]\d)?/.exec(f);
  if (date) r.date = date;
  if (times.length) r.time = times[0];
  if (range) { r.time = hhmm(Number(range[1]), Number(range[2] ?? 0)); r.until = hhmm(Number(range[3]), Number(range[4] ?? 0)); }
  const rec = readRecurrence(original, f);
  if (date && !period) r.understood.push(`Date : ${eventLabel(date, r.time ?? null)}${r.until ? ` à ${hourLabel(r.until)}` : ""}`);
  else if (r.time) r.understood.push(`Heure : ${hourLabel(r.time)}${r.until ? ` à ${hourLabel(r.until)}` : ""}`);
  if (!date && (rec || r.until) && !sub) {
    const hours = r.until ? `de ${hourLabel(r.time!)} à ${hourLabel(r.until)}` : r.time ? `à partir de ${hourLabel(r.time)}` : "";
    r.fields.sous_titre = cap([rec, hours].filter(Boolean).join(", "));
    if (rec) r.understood.push(`Quand : ${rec}`);
  }

  // Liste « au menu : a, b et c ».
  const list = labelled(original, f, "au menu|au programme|lignes|menu");
  const prices = readPrices(original, f);
  if (list) {
    r.fields.lignes = list.split(/,|\bet\b|\+|\n/).map((x) => cap(x.trim())).filter(Boolean).join("\n");
    r.understood.push(`Détail : ${r.fields.lignes.split("\n").length} ligne(s)`);
  } else if (prices.length >= 2) {
    r.fields.lignes = prices.map((p) => (p.name ? `${p.name} | ${p.price}` : p.price)).join("\n");
    r.understood.push(`Détail : ${prices.length} prix`);
  }
  if (offer) { r.fields.offre = offer; r.understood.push(`Offre : ${offer}`); }
  else if (prices.length === 1) { r.fields.offre = prices[0]!.label; r.understood.push(`Offre : ${prices[0]!.label}`); }

  // Couleurs : « fond X », « texte X », « accent X », sinon la première couleur pour le fond, la suivante pour l'accent.
  let rest = f;
  const named: { key: keyof PosterColors | null; hex: string; label: string; at: number }[] = [];
  for (const [name, hex, label] of COLORS) {
    const re = new RegExp(`(\\b(fond|arriere-plan|texte|ecriture|lettres|titres?|accent|touches?|details?|bandeau|cadre)\\s+(?:de\\s+couleur\\s+|en\\s+|tout\\s+|couleur\\s+)?)?\\b${name}s?\\b`, "g");
    for (const m of rest.matchAll(re)) {
      const word = m[2] ?? "";
      const key: keyof PosterColors | null = /fond|arriere/.test(word) ? "fond" : /texte|ecriture|lettres|titre/.test(word) ? "texte" : word ? "accent" : null;
      named.push({ key, hex, label, at: m.index! });
      rest = rest.slice(0, m.index!) + " ".repeat(m[0].length) + rest.slice(m.index! + m[0].length);
    }
  }
  named.sort((x, y) => x.at - y.at);
  for (const n of named) if (n.key && !r.colors[n.key]) r.colors[n.key] = n.hex;
  for (const n of named.filter((x) => !x.key)) {
    const slot = (["fond", "accent", "texte"] as const).find((k) => !r.colors[k]);
    if (slot) r.colors[slot] = n.hex;
  }
  if (named.length) r.understood.push(`Couleurs : ${[...new Set(named.map((n) => n.label))].join(", ")}`);

  // Police, alignement, photo.
  // « police manuscrite », « écriture ardoise »… : une des polices gratuites (v0.275), avant les mots d'ambiance.
  const namedFont = /\b(?:police|ecriture|typo\w*) (manuscrite|ardoise|craie|retro|condensee|affiche|impact|chic|elegante|geometrique|decontractee|romaine|nette|douce|carnet|calligraphie|calligraphiee|enseigne|ludique|grasse|technique|signature|feutre|bistrot|pinceau|arcade|western|gourmande|boudoir)\b/.exec(f)?.[1];
  const NAMED: Record<string, PosterFont> = { manuscrite: "manuscrite", ardoise: "ardoise", craie: "ardoise", retro: "retro", condensee: "condensee", affiche: "affiche", impact: "impact", chic: "chic", elegante: "elegante", geometrique: "geometrique", decontractee: "plage",
    // v0.313 : 20 polices de plus, appelées par leur nom.
    romaine: "romaine", nette: "nette", douce: "douce", carnet: "carnet", calligraphie: "calligraphie", calligraphiee: "calligraphie", enseigne: "enseigne", ludique: "ludique",
    grasse: "grasse", technique: "technique", signature: "signature", feutre: "feutre", bistrot: "bistrot", pinceau: "pinceau", arcade: "arcade", western: "western", gourmande: "gourmande", boudoir: "boudoir" };
  if (namedFont) r.font = NAMED[namedFont];
  else if (/\b(classique|elegant\w*|chic|raffine\w*|serif|bistrot|vintage|retro)\b/.test(f)) r.font = "classique";
  else if (/\b(moderne|sport\w*|simple|epure\w*|minimalis\w*)\b/.test(f)) r.font = "moderne";
  if (r.font) r.understood.push(`Police : ${POSTER_FONTS[r.font].label}`);
  if (/\bjustifi/.test(f)) r.align = "justifie";
  else if (/\b(a|aligne\w* a|cale\w* a) gauche\b/.test(f)) r.align = "gauche";
  else if (/\b(a|aligne\w* a|cale\w* a) droite\b/.test(f)) r.align = "droite";
  else if (/\bcentre(e|s|es)?\b|\bau centre\b/.test(f)) r.align = "centre";
  if (r.align) r.understood.push(`Texte : ${ALIGN_LABELS[r.align].toLowerCase()}`);
  if (/\b(sans|pas de) photo/.test(f)) r.photo = "aucune";
  else if (/\bphoto (en|de) fond\b|\bphoto en arriere-plan\b|\bphoto plein/.test(f)) r.photo = "fond";
  else if (/\bphoto (en|dans un) cadre\b|\bavec (une |ma |la )?photo\b/.test(f)) r.photo = "cadre";
  if (r.photo) r.understood.push(r.photo === "aucune" ? "Sans photo" : r.photo === "fond" ? "Photo en fond" : "Photo dans un cadre");

  // Format et taille.
  const size = /\b(\d+(?:[.,]\d+)?)\s?(?:x|×|\*|par)\s?(\d+(?:[.,]\d+)?)\s?(cm|mm|px|pixels?)?\b/.exec(f);
  const std = /\b(a[2-6])\b/.exec(f);
  if (/\bstor(y|ies)\b/.test(f)) r.custom = { w: 1080, h: 1920, unit: "px" };
  else if (/\binsta(gram)?\b/.test(f) && /\bcarree?s?\b/.test(f)) r.custom = { w: 1080, h: 1080, unit: "px" };
  else if (/\binsta(gram)?\b/.test(f)) r.custom = { w: 1080, h: 1350, unit: "px" };
  else if (/\bfacebook\b/.test(f) && /\b(couverture|evenement facebook)\b/.test(f)) r.custom = { w: 1920, h: 1005, unit: "px" };
  else if (/\bfacebook\b/.test(f)) r.custom = { w: 1200, h: 630, unit: "px" };
  else if (/\b(actualite|post|publication|fiche) google\b|\bgoogle (actualite|post|business)\b|\bpour google\b/.test(f)) r.custom = { w: 1200, h: 900, unit: "px" };
  else if (size) {
    const w = Number(size[1]!.replace(",", ".")), h = Number(size[2]!.replace(",", "."));
    const unit = size[3] ? (size[3].startsWith("p") ? "px" : (size[3] as "cm" | "mm")) : null;
    const stdCode = `${w}x${h}`, stdRev = `${h}x${w}`;
    const known = POSTER_FORMATS.find((x) => x.code === stdCode || x.code === stdRev);
    if (known && (!unit || unit === "cm")) { r.format = known.code; r.orientation = known.code === stdCode ? "portrait" : "paysage"; }
    else r.custom = { w, h, unit: unit ?? "cm" };
  } else if (std) r.format = std[1] as PosterFormat;
  if (r.custom) r.format = "libre";
  if (/\b(paysage|horizontal\w*|a l'italienne)\b/.test(f)) r.orientation = "paysage";
  else if (/\b(portrait|vertical\w*)\b/.test(f) && !r.orientation) r.orientation = "portrait";
  if (r.format) r.understood.push(`Format : ${formatLabel(r.format, r.custom)}${r.orientation && r.format !== "libre" ? `, ${r.orientation}` : ""}`);
  else if (r.orientation) r.understood.push(`Orientation : ${r.orientation}`);
  if (title) r.understood.push(`Titre : ${title}`);
  return r;
}

export type PosterDoc = {
  template: string;
  fields: PosterFields;
  style: PosterStyle;
  format: PosterFormat;
  orientation: Orientation;
  custom: CustomSize | null;
  eventDate: string | null;
};

/**
 * Applique la lecture sur l'affiche de départ `base` (celle d'avant la phrase, avec les retouches faites à la main).
 * Nouveau modèle : textes et couleurs du modèle, le bas de l'affiche et les tailles réglées sont gardés.
 */
export function applyPrompt(base: PosterDoc, r: PromptReading): PosterDoc {
  let { fields, style } = base;
  let template = base.template;
  const t = r.template && r.template !== base.template ? posterTemplate(r.template) : null;
  if (t) {
    const init = initialPoster(t, { footer: base.fields.pied || null });
    fields = { ...init.fields, pied: base.fields.pied || init.fields.pied };
    // v0.379 : le logo et le QR code choisis restent quand la phrase change de modèle.
    style = { ...init.style, sizes: base.style.sizes, align: base.style.align, ...(base.style.logo ? { logo: true } : {}), ...((init.style.qr ?? base.style.qr) ? { qr: init.style.qr ?? base.style.qr } : {}) };
    template = t.code;
  }
  fields = { ...fields };
  for (const [k, v] of Object.entries(r.fields) as [keyof PosterFields, string][]) if (v) fields[k] = printable(v);
  let eventDate = base.eventDate;
  const tpl = posterTemplate(template);
  if (r.date && r.period) eventDate = r.date;
  else if (r.date) {
    eventDate = r.date;
    fields.quand = eventLabel(r.date, r.time ?? tpl?.hour ?? null) + (r.until ? ` à ${hourLabel(r.until)}` : "");
  } else if (r.time && base.eventDate && !r.until) {
    fields.quand = eventLabel(base.eventDate, r.time);
  }
  const colors = { ...style.colors, ...r.colors };
  if (r.colors.fond && !r.colors.texte) colors.texte = inkOn(colors.fond) === "#111111" ? "#1b1b1b" : "#ffffff";
  style = { ...style, colors, ...(r.font ? { font: r.font } : {}), ...(r.align ? { align: r.align } : {}), ...(r.photo ? { photo: r.photo } : {}) };
  return {
    template, fields, style, eventDate,
    format: r.format ?? base.format,
    orientation: r.orientation ?? base.orientation,
    custom: r.format === "libre" ? r.custom ?? base.custom : r.format ? null : base.custom,
  };
}

/**
 * Calendrier marketing (v0.384) : un événement daté (match, Saint-Valentin, fête des mères…) prépare tout seul
 * l'affiche à imprimer, l'image Instagram et Facebook avec sa légende, l'actualité Google, et indique la carte à mettre.
 *
 * Règles pures, sans base : types d'événements, dates des moments de l'année, textes par modèle (aucune IA payante),
 * jour de préparation. Les textes ne reprennent que ce qui est saisi ou connu (nom du restaurant, date, offre) :
 * rien n'est inventé, une offre non saisie n'est pas annoncée.
 */
import { addDaysIso } from "@/lib/social/rules";
import { easterDay } from "@/lib/google-posts/rules";

export type EventKind = {
  code: string;
  label: string;
  /** Modèle d'affiche (src/lib/affichage/rules.ts). */
  poster: string;
  /** Heure proposée. */
  time?: string;
  /** Jours de préparation avant l'événement. */
  lead: number;
  /** Date du moment de l'année (absent : événement à date libre). */
  date?: (year: number) => string;
  /** Sous-titre de l'affiche quand rien n'est précisé. */
  subtitle?: string;
  /** Phrase d'accroche (Google et Instagram). */
  hook: string;
  emoji: string;
  tags: string[];
};

const pad = (n: number) => String(n).padStart(2, "0");
const isoWeekday = (d: string) => { const w = new Date(`${d}T12:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };
/** n-ième jour `wd` (ISO, 7 = dimanche) d'un mois ; n = -1 : le dernier. */
export function nthWeekdayOf(year: number, month: number, wd: number, n: number): string {
  const days: string[] = [];
  for (let i = 1; i <= 31; i++) {
    const d = `${year}-${pad(month)}-${pad(i)}`;
    if (new Date(`${d}T12:00:00Z`).getUTCMonth() === month - 1 && isoWeekday(d) === wd) days.push(d);
  }
  return n < 0 ? days[days.length - 1]! : days[n - 1]!;
}
/** Fête des mères (France) : dernier dimanche de mai, ou premier dimanche de juin si c'est la Pentecôte. */
export function mothersDay(year: number): string {
  const last = nthWeekdayOf(year, 5, 7, -1);
  return last === addDaysIso(easterDay(year), 49) ? nthWeekdayOf(year, 6, 7, 1) : last;
}

const K = (code: string, label: string, poster: string, lead: number, hook: string, emoji: string, tags: string[], more: Partial<EventKind> = {}): EventKind =>
  ({ code, label, poster, lead, hook, emoji, tags, ...more });

/** Moments de l'année, dans l'ordre du calendrier. */
export const YEAR_MOMENTS: readonly EventKind[] = [
  K("epiphanie", "Épiphanie", "evenement", 7, "La galette des rois est de retour", "👑", ["galettedesrois", "epiphanie"], { date: (y) => `${y}-01-06`, subtitle: "Galette des rois" }),
  K("chandeleur", "Chandeleur", "evenement", 7, "C'est la Chandeleur : place aux crêpes", "🥞", ["chandeleur", "crepes"], { date: (y) => `${y}-02-02`, subtitle: "Crêpes à volonté" }),
  K("saint_valentin", "Saint-Valentin", "saint_valentin", 14, "Un dîner en amoureux pour la Saint-Valentin", "❤️", ["saintvalentin", "diner", "amour"], { date: (y) => `${y}-02-14`, time: "19:30" }),
  K("fete_grands_meres", "Fête des grands-mères", "evenement", 10, "Fêtez votre grand-mère autour d'une bonne table", "🌷", ["fetedesgrandsmeres"], { date: (y) => nthWeekdayOf(y, 3, 7, 1), time: "12:00", subtitle: "Déjeuner en famille" }),
  K("paques", "Pâques", "evenement", 10, "Un repas en famille pour Pâques", "🐣", ["paques", "brunch"], { date: easterDay, time: "12:00", subtitle: "Menu de Pâques" }),
  K("fete_meres", "Fête des mères", "evenement", 14, "Faites plaisir à votre maman pour la fête des mères", "💐", ["fetedesmeres", "maman"], { date: mothersDay, time: "12:00", subtitle: "Menu fête des mères" }),
  K("fete_peres", "Fête des pères", "evenement", 14, "Un bon repas pour fêter les papas", "👔", ["fetedesperes", "papa"], { date: (y) => nthWeekdayOf(y, 6, 7, 3), time: "12:00", subtitle: "Menu fête des pères" }),
  K("fete_musique", "Fête de la musique", "evenement", 10, "Une soirée en musique pour la fête de la musique", "🎶", ["fetedelamusique", "musique"], { date: (y) => `${y}-06-21`, time: "19:00", subtitle: "Soirée musicale" }),
  K("quatorze_juillet", "14 Juillet", "evenement", 10, "Célébrez le 14 Juillet avec nous", "🎆", ["14juillet", "fetenationale"], { date: (y) => `${y}-07-14`, time: "19:00", subtitle: "Fête nationale" }),
  K("halloween", "Halloween", "evenement", 10, "Une soirée qui fait peur pour Halloween", "🎃", ["halloween"], { date: (y) => `${y}-10-31`, time: "20:00", subtitle: "Soirée Halloween" }),
  K("beaujolais", "Beaujolais nouveau", "evenement", 7, "Le beaujolais nouveau est arrivé", "🍷", ["beaujolaisnouveau", "vin"], { date: (y) => nthWeekdayOf(y, 11, 4, 3), time: "18:00", subtitle: "Dégustation" }),
  K("noel", "Noël", "evenement", 21, "Un repas de fête pour Noël", "🎄", ["noel", "menudefetes"], { date: (y) => `${y}-12-25`, time: "12:00", subtitle: "Menu de Noël" }),
  K("nouvel_an", "Réveillon du Nouvel An", "nouvel_an", 21, "Fêtez la nouvelle année avec nous", "🥂", ["reveillon", "nouvelan"], { date: (y) => `${y}-12-31`, time: "20:00" }),
];

/** Événements à date libre (choisie par l'équipe). */
export const FREE_KINDS: readonly EventKind[] = [
  K("match", "Match", "soiree_match", 3, "Venez vivre le match sur écran géant", "⚽", ["match", "football", "bar"], { time: "21:00" }),
  K("karaoke", "Karaoké", "soiree_karaoke", 5, "Soirée karaoké, micro ouvert à tous", "🎤", ["karaoke", "soiree"], { time: "21:00" }),
  K("brunch", "Brunch", "brunch", 5, "Le brunch revient", "🥐", ["brunch"], { time: "11:30" }),
  K("happy_hour", "Happy hour", "happy_hour", 3, "C'est l'happy hour", "🍹", ["happyhour", "afterwork"], { time: "18:00" }),
  K("soiree", "Soirée", "evenement", 7, "Une soirée à ne pas manquer", "✨", ["soiree"], { time: "20:00" }),
];

export const EVENT_KINDS: readonly EventKind[] = [...FREE_KINDS, ...YEAR_MOMENTS];
export const eventKind = (code: string) => EVENT_KINDS.find((k) => k.code === code) ?? null;
export const isEventKind = (v: unknown): v is string => typeof v === "string" && EVENT_KINDS.some((k) => k.code === v);

/** Moments de l'année entre `today` et `today + horizon` jours, par date. */
export function upcomingMoments(today: string, horizon = 90): { kind: EventKind; date: string }[] {
  const y = Number(today.slice(0, 4)), end = addDaysIso(today, horizon);
  const out: { kind: EventKind; date: string }[] = [];
  for (const yy of [y, y + 1]) for (const k of YEAR_MOMENTS) {
    const d = k.date!(yy);
    if (d >= today && d <= end) out.push({ kind: k, date: d });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Jour où ALTAIR prépare tout (affiches, actualité, légende). */
export const prepareDay = (date: string, lead: number) => addDaysIso(date, -Math.max(0, lead));
/** À préparer aujourd'hui : jour de préparation atteint, événement pas encore fini. */
export const isDue = (ev: { date: string; endDate?: string | null; lead: number }, today: string) =>
  today >= prepareDay(ev.date, ev.lead) && today <= (ev.endDate || ev.date);

const DAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
/** « samedi 14 février à 19 h 30 ». */
export function whenLabel(date: string, time?: string | null): string {
  const d = new Date(`${date}T12:00:00Z`);
  const day = d.getUTCDate();
  let s = `${DAYS[d.getUTCDay()]} ${day === 1 ? "1er" : day} ${MONTHS[d.getUTCMonth()]}`;
  const t = time && /^(\d{2}):(\d{2})$/.exec(time);
  if (t) s += ` à ${Number(t[1])} h${t[2] === "00" ? "" : ` ${t[2]}`}`;
  return s;
}

export type EventInput = { kind: string; title?: string | null; date: string; time?: string | null; detail?: string | null; offer?: string | null };
export type EventTexts = { title: string; googleTitle: string; google: string; caption: string };

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const sentence = (s: string) => { const c = clean(s); return !c ? "" : /[.!?…]$/.test(c) ? c : `${c}.`; };
const tag = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]/g, "").toLowerCase();

/** Textes de l'actualité Google et de la légende Instagram/Facebook. */
export function eventTexts(ev: EventInput, place: { name: string; city?: string | null }): EventTexts {
  const k = eventKind(ev.kind) ?? FREE_KINDS[FREE_KINDS.length - 1]!;
  const title = clean(ev.title) || k.label;
  const when = whenLabel(ev.date, ev.time);
  const name = clean(place.name) || "notre restaurant";
  const detail = sentence(ev.detail ?? ""), offer = sentence(ev.offer ?? "");
  const google = [`${k.hook} : rendez-vous chez ${name} le ${when}.`, detail, offer, "Réservez votre table."].filter(Boolean).join(" ");
  const tags = [...k.tags, "restaurant", ...(place.city ? [tag(place.city)] : []), tag(name)].filter((t, i, a) => t && a.indexOf(t) === i).slice(0, 10);
  const caption = [`${k.emoji} ${title}`, `${k.hook} !`, `📅 ${when[0]!.toUpperCase()}${when.slice(1)}`, detail, offer ? `👉 ${offer}` : "", `📍 ${name}${place.city ? `, ${clean(place.city)}` : ""}`, "Réservez vite !", "", tags.map((t) => `#${t}`).join(" ")]
    .filter((l, i) => l !== "" || i === 7).join("\n");
  return { title, googleTitle: title.slice(0, 58), google: google.slice(0, 1500), caption };
}

/**
 * Textes de l'affiche remplis depuis l'événement : sous-titre = précision saisie, offre = offre saisie ; les lignes encore
 * « [à remplacer] » sont retirées pour que l'affiche soit prête sans retouche.
 */
export function fillPosterFields(fields: Record<string, string>, ev: EventInput): Record<string, string> {
  const k = eventKind(ev.kind);
  const out: Record<string, string> = { ...fields };
  if (ev.title && clean(ev.title) && k?.poster === "evenement") out.titre = clean(ev.title);
  else if (k?.poster === "evenement" && /\[/.test(out.titre ?? "")) out.titre = k.label;
  if (clean(ev.detail)) out.sous_titre = clean(ev.detail);
  else if (k?.subtitle && /\[/.test(out.sous_titre ?? "")) out.sous_titre = k.subtitle;
  if (clean(ev.offer)) out.offre = clean(ev.offer);
  for (const f of Object.keys(out)) {
    out[f] = (out[f] ?? "").split("\n").filter((l) => !/\[[^\]]{1,60}\]/.test(l)).join("\n").trim();
  }
  return out;
}

/**
 * Flash (cahier des charges V2 §14-18) : règles pures, sans base.
 * Quatre Flash par journée et par établissement ; chaque champ dit d'où vient sa valeur (synchronisée, calculée,
 * saisie, en attente, non disponible). Une valeur absente reste « Donnée manquante », jamais 0 ; aucun chiffre n'est
 * inventé et les exemples des captures ne servent jamais de valeur.
 */
import { Money, toDecimal, type Figure } from "@/lib/finance";

export const FLASH_KINDS = ["lets_start", "avant_midi", "flash_16h", "fermeture"] as const;
export type FlashKind = (typeof FLASH_KINDS)[number];
export const isFlashKind = (v: unknown): v is FlashKind => typeof v === "string" && (FLASH_KINDS as readonly string[]).includes(v);

export interface FlashKindDef {
  code: FlashKind;
  label: string;
  /** Titre du message (en capitales, suivi du nom du restaurant). */
  title: string;
  emoji: string;
  defaultTime: string;
  /** Faux tant que le contenu n'est pas défini (fermeture : suite du cahier des charges attendue). */
  ready: boolean;
}

export const FLASH_DEFS: Record<FlashKind, FlashKindDef> = {
  lets_start: { code: "lets_start", label: "Let's Start", title: "LET'S START", emoji: "🚀", defaultTime: "08:00", ready: true },
  avant_midi: { code: "avant_midi", label: "Avant midi", title: "AVANT MIDI", emoji: "☀️", defaultTime: "12:00", ready: true },
  flash_16h: { code: "flash_16h", label: "Flash 16h", title: "FLASH 16H", emoji: "🕓", defaultTime: "16:00", ready: true },
  fermeture: { code: "fermeture", label: "Flash fermeture", title: "FLASH FERMETURE", emoji: "🌙", defaultTime: "23:30", ready: false },
};

/* ───────── Réglages ───────── */

export interface FlashSettings {
  times: Record<FlashKind, string>;
  /** Plage du CA « Avant midi » (heures d'horloge, début inclus, fin exclue). */
  morningFrom: string;
  morningTo: string;
  /** Plage du service du midi quand la caisse ne donne pas le service. */
  lunchFrom: string;
  lunchTo: string;
  /** Nom du service du midi dans la caisse (colonne « service »). */
  lunchService: string;
  /** Une réservation compte comme un groupe à partir de ce nombre de couverts. */
  groupMinCovers: number;
  /** Mot repéré dans la table, la catégorie ou le produit d'un ticket de groupe ; vide = CA groupes saisi à la main. */
  groupKeyword: string;
  goCityEnabled: boolean;
  /** Mot repéré dans le produit, la catégorie ou le mode de paiement des ventes Go City ; vide = saisie à la main. */
  goCityKeyword: string;
  /** Photo de la feuille de caisse proposée dans le Flash « Avant midi ». */
  cashSheetPhoto: boolean;
  /** Compléments facultatifs du Flash 16h (V2 §17). */
  show16hTarget: boolean;
  show16hN1: boolean;
}

export const DEFAULT_FLASH_SETTINGS: FlashSettings = {
  times: { lets_start: "08:00", avant_midi: "12:00", flash_16h: "16:00", fermeture: "23:30" },
  morningFrom: "07:00", morningTo: "12:00", lunchFrom: "11:00", lunchTo: "16:00", lunchService: "Midi",
  groupMinCovers: 10, groupKeyword: "", goCityEnabled: true, goCityKeyword: "go city", cashSheetPhoto: false,
  show16hTarget: false, show16hN1: false,
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const str = (v: unknown, max = 60) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);

/** Réglages lus en base, complétés par les valeurs par défaut ; toute valeur invalide est ignorée. */
export function readFlashSettings(raw: Record<string, unknown> | null | undefined): FlashSettings {
  const r = raw ?? {};
  const s: FlashSettings = { ...DEFAULT_FLASH_SETTINGS, times: { ...DEFAULT_FLASH_SETTINGS.times } };
  const times = (r.times ?? {}) as Record<string, unknown>;
  for (const k of FLASH_KINDS) { const t = str(times[k], 5); if (t && HHMM.test(t)) s.times[k] = t; }
  for (const k of ["morningFrom", "morningTo", "lunchFrom", "lunchTo"] as const) { const t = str(r[k], 5); if (t && HHMM.test(t)) s[k] = t; }
  const svc = str(r.lunchService, 40); if (svc) s.lunchService = svc;
  if (typeof r.groupMinCovers === "number" && Number.isInteger(r.groupMinCovers) && r.groupMinCovers >= 2 && r.groupMinCovers <= 500) s.groupMinCovers = r.groupMinCovers;
  const gk = str(r.groupKeyword, 40); if (gk !== undefined) s.groupKeyword = gk;
  const ck = str(r.goCityKeyword, 40); if (ck !== undefined) s.goCityKeyword = ck;
  for (const k of ["goCityEnabled", "cashSheetPhoto", "show16hTarget", "show16hN1"] as const) if (typeof r[k] === "boolean") s[k] = r[k];
  if (s.morningFrom >= s.morningTo) { s.morningFrom = DEFAULT_FLASH_SETTINGS.morningFrom; s.morningTo = DEFAULT_FLASH_SETTINGS.morningTo; }
  if (s.lunchFrom >= s.lunchTo) { s.lunchFrom = DEFAULT_FLASH_SETTINGS.lunchFrom; s.lunchTo = DEFAULT_FLASH_SETTINGS.lunchTo; }
  return s;
}

/* ───────── Champs ───────── */

/** Provenance d'une valeur, affichée à côté du champ (V2 §14). */
export type FieldOrigin = "sync" | "calc" | "manual" | "pending" | "unavailable";
export const ORIGIN_LABEL: Record<FieldOrigin, string> = {
  sync: "Synchronisée", calc: "Calculée", manual: "Saisie", pending: "En attente", unavailable: "Non disponible",
};

/** Saisie possible sur un champ : texte libre, montant en euros, nombre entier, pourcentage. */
export type ManualInput = "text" | "eur" | "count" | "percent";

export interface FlashField {
  key: string;
  label: string;
  emoji: string;
  origin: FieldOrigin;
  /** Valeur affichée (déjà mise en forme) ou null = « Donnée manquante ». */
  display: string | null;
  figure?: Figure;
  required: boolean;
  /** Motif quand la valeur manque. */
  hint?: string;
  /** Saisie de secours possible (valeur automatique absente) ou saisie normale (commentaire). */
  input?: ManualInput;
  /** Valeur saisie par le manager (brute). */
  manual?: string | null;
  /** Valeur proposée par ALTAIR que le manager peut reprendre (objectif MS du jour). */
  proposal?: string | null;
  /** Pour l'objectif MS du jour : modifier la proposition exige le droit budget. */
  restricted?: boolean;
}

export interface PhotoSlot { slot: string; label: string; required: boolean }

export const PHOTO_SLOTS: Record<FlashKind, (s: FlashSettings) => PhotoSlot[]> = {
  lets_start: () => [
    { slot: "feuille_match", label: "Feuille de match", required: true },
    { slot: "exterieur", label: "Présentation extérieure", required: true },
    { slot: "autre", label: "Autre photo", required: false },
  ],
  avant_midi: (s) => [
    { slot: "ardoise", label: "Ardoise des plats du jour", required: true },
    ...(s.cashSheetPhoto ? [{ slot: "feuille_caisse", label: "Feuille de caisse", required: false }] : []),
  ],
  flash_16h: () => [],
  fermeture: () => [],
};

/** Clés saisissables par Flash (tout le reste est refusé à l'enregistrement du brouillon). */
export const MANUAL_KEYS: Record<FlashKind, readonly string[]> = {
  lets_start: ["ms_day_target", "comment"],
  avant_midi: ["morning_ttc", "special_name", "special_price", "comment"],
  flash_16h: ["lunch_ttc", "lunch_covers", "lunch_tickets", "groups_ttc", "groups_pax", "go_city", "comment"],
  fermeture: [],
};

/** Contrôle et normalisation d'une saisie selon son type ; null = vide. Lève une erreur lisible si invalide. */
export function normalizeManual(input: ManualInput, raw: string | null | undefined, label: string): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (input === "text") return v.slice(0, 1000);
  const n = v.replace(/\s|€|%/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(n)) throw new FlashRuleError(`${label} : nombre attendu.`);
  if (input === "count") {
    if (!/^\d+$/.test(n) || n.length > 6) throw new FlashRuleError(`${label} : nombre entier attendu.`);
    return String(Number(n));
  }
  const d = toDecimal(n, label);
  if (input === "percent") {
    if (d.gt(100)) throw new FlashRuleError(`${label} : 100 % au maximum.`);
    return d.toDecimalPlaces(1).toFixed(1);
  }
  if (d.gt(10_000_000)) throw new FlashRuleError(`${label} : montant trop élevé.`);
  return Money.of(d.toFixed()).round().toFixed();
}

export class FlashRuleError extends Error {}

/* ───────── Mise en forme des messages ───────── */

export const MISSING = "Donnée manquante";
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

/** « vendredi 4 décembre » (jour civil, calcul en UTC : aucun effet des changements d'heure). */
export function flashDate(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate() === 1 ? "1er" : d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

const group = (i: string) => i.replace(/\B(?=(\d{3})+(?!\d))/g, " ");

/** Montant pour un message : « 6 658 € » sans centimes ronds, sinon « 47,17 € ». Calcul décimal exact. */
export function flashEur(amount: string): string {
  const fixed = Money.of(amount).round().toFixed();
  const neg = fixed.startsWith("-");
  const [i = "0", f = "00"] = (neg ? fixed.slice(1) : fixed).split(".");
  return `${neg ? "−" : ""}${group(i)}${f === "00" ? "" : `,${f}`} €`;
}

/** Valeur d'une Figure pour l'écran et le message. */
export function figureDisplay(f: Figure): string | null {
  if (f.value === null) return null;
  switch (f.unit) {
    case "EUR": case "EUR_per_cover": return flashEur(f.value);
    case "percent": return `${f.value.replace(".", ",")} %`;
    case "count": return group(f.value.split(".")[0] ?? "0");
    case "minutes": { const m = Number(f.value); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`; }
  }
}

/** Valeur d'une saisie pour l'écran et le message. */
export function manualDisplay(input: ManualInput, v: string | null | undefined): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (input === "eur") return flashEur(v);
  if (input === "percent") return `${v.replace(".", ",")} %`;
  if (input === "count") return group(v);
  return v;
}

const SEP = "━━━━━━━━━━━━━━";

export interface MessageInput {
  kind: FlashKind;
  establishmentName: string;
  day: string;
  managerName: string | null;
  fields: FlashField[];
  photos: { label: string; present: boolean }[];
}

const line = (f: FlashField | undefined, label = f?.label) => (f ? `${f.emoji} ${label} : ${f.display ?? MISSING}` : null);

/** Message prêt à copier dans WhatsApp, à partir des champs du Flash (jamais de valeur inventée). */
export function buildFlashMessage(m: MessageInput): string {
  const def = FLASH_DEFS[m.kind];
  const get = (k: string) => m.fields.find((f) => f.key === k);
  const head = [`${def.emoji} ${def.title} – ${m.establishmentName.toLocaleUpperCase("fr-FR")}`, "", `📆 Date : ${flashDate(m.day)}`, "", `👤 Manager : ${m.managerName ?? MISSING}`, "", SEP, ""];
  const body: string[] = [];
  const push = (...l: (string | null)[]) => { for (const x of l) if (x !== null) body.push(x, ""); };
  if (m.kind === "lets_start") {
    push(line(get("revenue_target_ttc")), line(get("ms_month_target")), line(get("ms_day_target")), line(get("weather")));
  } else if (m.kind === "avant_midi") {
    push(line(get("morning_ttc")));
    const special = get("special_name");
    if (special?.display) push(line(special), line(get("special_price")));
  } else if (m.kind === "flash_16h") {
    body.push("💰 LE MIDI", "", SEP, "");
    const groups = get("groups_ttc"), pax = get("groups_pax");
    push(line(get("lunch_ttc")), line(get("lunch_covers")), line(get("lunch_avg_ticket")), line(get("lunch_avg_cover")),
      groups ? `${groups.emoji} ${groups.label} : ${groups.display ?? MISSING}${pax?.display ? ` (${pax.display} pax)` : ""}` : null,
      line(get("go_city")), line(get("lunch_target")), line(get("lunch_target_pct")), line(get("lunch_n1")));
  }
  const comment = get("comment");
  if (comment?.display) push(`💬 Commentaire : ${comment.display}`);
  const photos = m.photos.filter((p) => p.present);
  const tail = photos.length ? [SEP, "", ...photos.flatMap((p) => [`📸 ${p.label}`, ""])] : [];
  return [...head, ...body, ...tail].join("\n").replace(/\n+$/, "");
}

/* ───────── Statut et progression ───────── */

export type FlashState = "a_venir" | "a_completer" | "pret_a_valider" | "valide" | "envoye" | "en_retard";
export const STATE_LABEL: Record<FlashState, string> = {
  a_venir: "À venir", a_completer: "À compléter", pret_a_valider: "Prêt à valider", valide: "Validé, prêt à partager", envoye: "Envoyé", en_retard: "En retard",
};
export const STATE_TONE: Record<FlashState, "neutral" | "info" | "warning" | "success" | "danger"> = {
  a_venir: "neutral", a_completer: "warning", pret_a_valider: "info", valide: "success", envoye: "success", en_retard: "danger",
};

/** Un champ obligatoire est rempli s'il a une valeur (automatique ou saisie). */
export const fieldDone = (f: FlashField) => f.display !== null;

export function progress(fields: FlashField[], photos: (PhotoSlot & { present: boolean })[]) {
  const req = [...fields.filter((f) => f.required).map((f) => ({ label: f.label, done: fieldDone(f) })), ...photos.filter((p) => p.required).map((p) => ({ label: `Photo : ${p.label}`, done: p.present }))];
  return { done: req.filter((r) => r.done).length, total: req.length, missing: req.filter((r) => !r.done).map((r) => r.label) };
}

/** Minutes depuis minuit d'une heure « HH:MM ». */
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Ouvert 60 min avant l'heure prévue ; en retard 30 min après. */
export const OPEN_BEFORE_MIN = 60;
export const LATE_AFTER_MIN = 30;

/**
 * État affiché d'un Flash. `nowDay` / `nowTime` : jour et heure de Paris. Une journée passée non validée est « En retard ».
 */
export function flashState(o: { status: "brouillon" | "valide" | "partage" | null; complete: boolean; day: string; time: string; nowDay: string; nowTime: string }): FlashState {
  if (o.status === "partage") return "envoye";
  if (o.status === "valide") return "valide";
  if (o.day > o.nowDay) return "a_venir";
  const late = o.day < o.nowDay || mins(o.nowTime) >= mins(o.time) + LATE_AFTER_MIN;
  if (o.complete) return "pret_a_valider";
  if (late) return "en_retard";
  if (o.day === o.nowDay && mins(o.nowTime) < mins(o.time) - OPEN_BEFORE_MIN && o.status === null) return "a_venir";
  return "a_completer";
}

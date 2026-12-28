/**
 * Réservations (lot 6, étape 2) : statuts, provenances, créneaux et conversions d'heure de Paris.
 * Fonctions pures, partagées par le service et les écrans.
 */
import { formatDiffere } from "@/lib/format/format-differe";
import { isoWeekday } from "@/lib/ops/rules";

export const RESERVATION_STATUSES = [
  { code: "en_attente", label: "À confirmer", tone: "warning" },
  { code: "confirmee", label: "Confirmée", tone: "accent" },
  { code: "arrivee", label: "Arrivée", tone: "success" },
  { code: "terminee", label: "Partie", tone: "neutral" },
  { code: "no_show", label: "Non venue", tone: "danger" },
  { code: "annulee", label: "Annulée", tone: "neutral" },
] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number]["code"];
export const statusLabel = (s: string) => RESERVATION_STATUSES.find((x) => x.code === s)?.label ?? s;
export const statusTone = (s: string) => RESERVATION_STATUSES.find((x) => x.code === s)?.tone ?? "neutral";
/** Statuts qui occupent des places et des tables. */
export const ACTIVE_STATUSES: readonly ReservationStatus[] = ["en_attente", "confirmee", "arrivee"];
export const isActive = (s: string) => (ACTIVE_STATUSES as readonly string[]).includes(s);
/** Statuts qui comptent dans les couverts du jour (une table partie a bien mangé). */
export const COUNTED_STATUSES: readonly ReservationStatus[] = ["en_attente", "confirmee", "arrivee", "terminee"];
export const isCounted = (s: string) => (COUNTED_STATUSES as readonly string[]).includes(s);

/** Passages de statut autorisés. */
const TRANSITIONS: Record<ReservationStatus, readonly ReservationStatus[]> = {
  en_attente: ["confirmee", "arrivee", "no_show", "annulee"],
  confirmee: ["en_attente", "arrivee", "no_show", "annulee"],
  arrivee: ["terminee", "confirmee"],
  terminee: ["arrivee"],
  no_show: ["confirmee", "arrivee"],
  annulee: ["confirmee"],
};
export const canTransition = (from: string, to: string) =>
  (TRANSITIONS[from as ReservationStatus] ?? []).includes(to as ReservationStatus);

export const RESERVATION_SOURCES = [
  { code: "telephone", label: "Téléphone" },
  { code: "sur_place", label: "Sur place" },
  { code: "email", label: "E-mail" },
  { code: "site", label: "Site internet" },
  { code: "reseaux", label: "Réseaux sociaux" },
  { code: "google", label: "Google" },
  { code: "thefork", label: "TheFork" },
  { code: "opentable", label: "OpenTable" },
  { code: "digichef", label: "Digichef" },
  { code: "autre", label: "Autre" },
] as const;
export type ReservationSource = (typeof RESERVATION_SOURCES)[number]["code"];
export const sourceLabel = (s: string) => RESERVATION_SOURCES.find((x) => x.code === s)?.label ?? s;

export const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const fromMinutes = (m: number) =>
  `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Créneaux d'arrivée d'un service, de la première à la dernière heure (incluses). Un service peut finir après minuit. */
export function serviceSlots(s: { firstTime: string; lastTime: string; slotMinutes: number }): string[] {
  const a = toMinutes(s.firstTime);
  let b = toMinutes(s.lastTime);
  if (b < a) b += 24 * 60;
  const out: string[] = [];
  for (let m = a; m <= b && out.length < 200; m += s.slotMinutes) out.push(fromMinutes(m));
  return out;
}

/** Créneau d'appartenance d'une heure d'arrivée (pour compter les couverts par créneau). */
export function slotOf(time: string, s: { firstTime: string; slotMinutes: number }): string {
  const a = toMinutes(s.firstTime);
  let t = toMinutes(time);
  if (t < a) t += 24 * 60;
  return fromMinutes(a + Math.floor((t - a) / s.slotMinutes) * s.slotMinutes);
}

/** L'heure tombe-t-elle dans le service (entre première et dernière heure d'arrivée) ? */
export function timeInService(time: string, s: { firstTime: string; lastTime: string }): boolean {
  const a = toMinutes(s.firstTime);
  let b = toMinutes(s.lastTime),
    t = toMinutes(time);
  if (b < a) {
    b += 1440;
    if (t < a) t += 1440;
  }
  return t >= a && t <= b;
}

export const serviceOpensOn = (s: { weekdays: number[]; active: boolean }, iso: string) =>
  s.active && s.weekdays.includes(isoWeekday(iso));

const DAY_SHORT = ["", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
const hourText = (t: string) =>
  `${Number(t.slice(0, 2))}\u00a0h${t.slice(3, 5) === "00" ? "" : `\u00a0${t.slice(3, 5)}`}`;

/** Quand un service prend des clients, en clair : « tous les jours, de 12 h à 14 h 15 ». */
export function serviceWhen(s: { weekdays: readonly number[]; firstTime: string; lastTime: string }): string {
  const d = [...new Set(s.weekdays)].sort((a, b) => a - b);
  const suite = d.length > 2 && d.at(-1)! - d[0]! === d.length - 1;
  const days =
    d.length === 7
      ? "tous les jours"
      : suite
        ? `du ${DAY_SHORT[d[0]!]} au ${DAY_SHORT[d.at(-1)!]}`
        : d.map((n) => DAY_SHORT[n]).join(" ");
  return `${days}, de ${hourText(s.firstTime)} à ${hourText(s.lastTime)}`;
}

/** Préparé une fois : créé à chaque appel, il l'était 252 fois pour ouvrir Marketing du jour (C10-143). */
const PARIS = formatDiffere("en-US", {
  timeZone: "Europe/Paris",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
/** Décalage de Paris par rapport à UTC (en minutes) à un instant donné. */
function parisOffset(at: Date): number {
  const parts = PARIS.formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return (
    (Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute")) - Math.floor(at.getTime() / 60000) * 60000) /
    60000
  );
}

/** Instant UTC d'une date et d'une heure de Paris (gère l'heure d'été). Une heure avant la première heure du service tombe le lendemain. */
export function parisInstant(day: string, time: string, nextDay = false): Date {
  const guess = new Date(`${day}T${time}:00Z`);
  if (nextDay) guess.setUTCDate(guess.getUTCDate() + 1);
  const first = new Date(guess.getTime() - parisOffset(guess) * 60000);
  return new Date(guess.getTime() - parisOffset(first) * 60000);
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/**
 * Jours montrés en entier dans une longue liste de réservations : les premiers, tant que l'ensemble tient dans `max` lignes
 * (toujours le premier), et le jour demandé (`wanted`). Les autres se replient en une ligne, à ouvrir d'un toucher.
 */
export function openDays(
  days: readonly { day: string; rows: readonly unknown[] }[],
  wanted: string | null,
  max = 40,
): Set<string> {
  const out = new Set<string>();
  let n = 0;
  for (const d of days) {
    n += d.rows.length;
    if (out.size > 0 && n > max) break;
    out.add(d.day);
  }
  if (wanted && days.some((d) => d.day === wanted)) out.add(wanted);
  return out;
}
/** Lundi de la semaine d'une date. */
export const mondayOf = (iso: string) => addDays(iso, 1 - isoWeekday(iso));

/** Téléphone normalisé : chiffres et « + » ; numéro français à 10 chiffres → +33. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let p = raw.replace(/[^\d+]/g, "");
  if (p.startsWith("00")) p = `+${p.slice(2)}`;
  if (/^0\d{9}$/.test(p)) p = `+33${p.slice(1)}`;
  // « +33 (0)6 12… » : le zéro entre parenthèses ne se compose pas.
  if (/^\+330[1-9]\d{8}$/.test(p)) p = `+33${p.slice(4)}`;
  return p.length >= 6 ? p : null;
}

type Horaires = { firstTime: string; lastTime: string };
/** Un service peut finir après minuit, jamais après 5 h : au-delà, les deux heures ont été inversées ou mal tapées (tour 160). */
export function serviceHoursProblem(s: Horaires): string | null {
  if (s.lastTime >= s.firstTime || s.lastTime <= "05:00") return null;
  const h = (v: string) => v.replace(":", " h ");
  return `La dernière arrivée (${h(s.lastTime)}) est avant la première (${h(s.firstTime)}) : vérifiez les deux heures.`;
}
/**
 * Page de réservation ouverte qui ne propose jamais rien, sans que le restaurant le voie (tour 164) : aucun service ouvert, ou
 * un nombre de personnes annoncé qu'aucun créneau ne peut prendre. `max` : la plus grande table possible.
 */
export function onlineDeadEnd(
  services: readonly { active: boolean; slotCapacity: number | null; serviceCapacity: number | null }[],
  maxCovers: number,
): { kind: "aucun_service" } | { kind: "trop_grand"; max: number } | null {
  const ouverts = services.filter((s) => s.active);
  if (!ouverts.length) return { kind: "aucun_service" };
  const places = ouverts.map((s) => Math.min(s.slotCapacity ?? Infinity, s.serviceCapacity ?? Infinity));
  const max = Math.max(...places);
  return max < maxCovers ? { kind: "trop_grand", max } : null;
}
/** Deux services ouverts le même jour aux mêmes heures : leurs places s'additionnent sur la page de réservation. */
export function servicesOverlap(a: Horaires & { weekdays: number[] }, b: Horaires & { weekdays: number[] }): boolean {
  const fin = (s: Horaires) => toMinutes(s.lastTime) + (s.lastTime < s.firstTime ? 1440 : 0);
  return (
    a.weekdays.some((d) => b.weekdays.includes(d)) &&
    toMinutes(a.firstTime) <= fin(b) &&
    toMinutes(b.firstTime) <= fin(a)
  );
}

/**
 * Ce qui empêcherait de rappeler ce numéro, ou null. Un chiffre oublié passait (« 06 12 34 56 7 ») : la réservation était
 * prise, et le restaurant ne pouvait plus joindre le client (tour 154).
 */
export function phoneProblem(raw: string): string | null {
  const p = normalizePhone(raw);
  if (!p) return "Numéro de téléphone mal écrit ou incomplet (ex. 06 12 34 56 78).";
  const n = p.replace(/\D/g, "").length;
  if (p.startsWith("+") ? n > 15 : n > 13) return "Écrivez un seul numéro de téléphone.";
  if (p.startsWith("+33") ? n !== 11 : p.startsWith("+") && n < 8)
    return "Numéro de téléphone incomplet : vérifiez les chiffres.";
  if (p.startsWith("0") || /^[1-9]\d{8}$/.test(p))
    return "Numéro de téléphone à vérifier : 10 chiffres en France (06 12 34 56 78), ou l'indicatif du pays pour un numéro étranger (+32…).";
  return null;
}
/** Affichage d'un numéro français : 06 12 34 56 78. */
export function formatPhone(p: string | null | undefined): string {
  if (!p) return "";
  if (/^\+33\d{9}$/.test(p)) return `0${p.slice(3)}`.replace(/(\d{2})(?=\d)/g, "$1 ");
  return p;
}

/** Tables proposées pour un nombre de couverts : la plus petite qui suffit d'abord, puis les plus grandes. */
export function suggestTables<T extends { id: string; seats: number | null }>(free: T[], covers: number): T[] {
  return [...free].filter((t) => (t.seats ?? 0) >= covers).sort((a, b) => (a.seats ?? 0) - (b.seats ?? 0));
}

export type TableFit = "table" | "assembler" | "aucune";
/**
 * Les tables du plan permettent-elles d'asseoir `covers` personnes de `start` à `end` ? Une table libre assez grande
 * (« table »), sinon assez de places libres en rapprochant des tables (« assembler »), sinon « aucune ».
 * null quand le plan de salle n'a pas de table : rien à dire. Indicatif : la capacité réglée reste la règle.
 */
export function tableFit(
  tables: { id: string; seats: number | null }[],
  busy: { tableId: string; startsAt: Date; endsAt: Date }[],
  start: Date,
  end: Date,
  covers: number,
): TableFit | null {
  if (!tables.length) return null;
  const taken = new Set(busy.filter((b) => b.startsAt < end && b.endsAt > start).map((b) => b.tableId));
  const free = tables.filter((t) => !taken.has(t.id));
  if (free.some((t) => (t.seats ?? 0) >= covers)) return "table";
  return free.reduce((a, t) => a + (t.seats ?? 0), 0) >= covers ? "assembler" : "aucune";
}

/**
 * Première personne de la liste d'attente à qui proposer une place libérée : même jour, heure libérée dans sa plage,
 * pas plus de couverts que ceux libérés. Ordre d'inscription (premier arrivé, premier servi).
 */
export function pickWaitlistMatch<
  T extends { status: string; day: string; timeFrom: string; timeTo: string; covers: number; createdAt: Date },
>(entries: readonly T[], freed: { day: string; time: string; covers: number }): T | null {
  const ok = entries.filter(
    (e) =>
      e.status === "en_attente" &&
      e.day === freed.day &&
      e.timeFrom <= freed.time &&
      freed.time <= e.timeTo &&
      e.covers <= freed.covers,
  );
  ok.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return ok[0] ?? null;
}

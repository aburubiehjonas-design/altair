/**
 * Visible partout (v0.398) : cohérence nom, adresse, téléphone, site et horaires (« NAP ») entre la fiche de référence
 * d'ALTAIR et chaque site où le restaurant apparaît. Règles pures, sans réseau.
 *
 * - Google : comparé tout seul (API Business Profile, fiche relue en direct).
 * - Autres sites : aucune API ouverte aux restaurants (Apple Business Connect réservée aux partenaires, Bing Places sans API
 *   de gestion, TheFork et Tripadvisor sans API propriétaire ; vérifié le 13/12/2026). La personne ouvre la fiche avec le lien
 *   et touche « Identique » ou coche ce qui diffère ; ALTAIR ne lit pas ces sites (pas d'aspiration).
 */
import { createHash } from "node:crypto";
import { DAYS, type Day, type WeekHours, emptyWeek } from "@/lib/google/fiche-edit";

export const NAP_FIELDS = ["name", "address", "phone", "website", "hours"] as const;
export type NapField = (typeof NAP_FIELDS)[number];
export const isNapField = (v: string): v is NapField => (NAP_FIELDS as readonly string[]).includes(v);

export interface NapRecord {
  name: string | null;
  address: string | null;
  phone: string | null;
  website: string | null;
  hours: WeekHours | null;
}

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("fr-FR")
    // « Cœur » et « Coeur », « Café & Co » et « Café et Co » : la même chose pour un client.
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/&/g, " et ");

export function normName(s: string | null | undefined): string {
  return (
    plain(s ?? "")
      .replace(/[’'`]/g, " ")
      // Toutes les écritures : « 老四川 » devenait un nom vide, donc identique à n'importe quel autre.
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
      // « Le St-Paul » et « Le Saint-Paul » : le même restaurant.
      .replace(/\bst(e?)\b/g, "saint$1")
  );
}

const ABBR: Record<string, string> = {
  bd: "boulevard",
  bld: "boulevard",
  blvd: "boulevard",
  av: "avenue",
  ave: "avenue",
  r: "rue",
  pl: "place",
  fg: "faubourg",
  fbg: "faubourg",
  st: "saint",
  ste: "sainte",
  qu: "quai",
  imp: "impasse",
  all: "allee",
  che: "chemin",
  chem: "chemin",
  rte: "route",
  sq: "square",
  crs: "cours",
  pass: "passage",
  dr: "docteur",
  gal: "general",
  mal: "marechal",
  pdt: "president",
};
/** Adresse comparable : sans accents ni ponctuation, abréviations développées (« bd » → boulevard), sans « France ». */
export function normAddress(s: string | null | undefined): string {
  return (
    plain(s ?? "")
      .replace(/[’'`]/g, " ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(" ")
      .filter((w) => w && w !== "france")
      .map((w) => ABBR[w] ?? w)
      .join(" ")
      // « 12 bis » et « 12bis ».
      .replace(/(\d) (bis|ter|quater)\b/g, "$1$2")
      // « N.-D. de Lorette ».
      .replace(/\bn d\b/g, "notre dame")
      // « 75001 Paris Cedex 01 » et « 75011 Paris 11e » : le code postal le dit déjà.
      .replace(/ cedex(?: \d{1,2})?$/, "")
      .replace(/\b(\d{5} (?:paris|lyon|marseille)) \d{1,2}(?:er|e|eme)?(?: arrondissement)?$/, "$1")
  );
}

/** Téléphone comparable : chiffres seuls, +33 / 0033 ramenés à 0. */
export function normPhone(s: string | null | undefined): string {
  // « +33 (0)1 40… » : le zéro entre parenthèses ne se compose pas.
  return (s ?? "").replace(/\D/g, "").replace(/^(?:00)?330?(\d{9})$/, "0$1");
}

/** Site comparable : sans http(s), www, barre finale ni paramètres de suivi. */
export function normWebsite(s: string | null | undefined): string {
  const v = (s ?? "").trim().toLocaleLowerCase("fr-FR");
  if (!v) return "";
  return v
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[?#].*$/, "")
    .replace(/\/index\.(?:html?|php)$/, "")
    .replace(/\/+$/, "");
}

/** Semaine comparable (plages triées) ; null = horaires inconnus. */
export function normHours(h: WeekHours | null): string {
  if (!h) return "";
  return DAYS.map(
    (d) =>
      `${d}:${[...h[d]]
        .sort((a, b) => a.open.localeCompare(b.open))
        .map((s) => `${s.open}-${s.close}`)
        .join(",")}`,
  ).join("|");
}
export const hasHours = (h: WeekHours | null) => !!h && DAYS.some((d) => h[d].length > 0);

/** Empreinte des horaires gardée avec chaque vérification. */
export const hoursHash = (h: WeekHours | null) => createHash("sha256").update(normHours(h)).digest("hex").slice(0, 32);

/** Horaires des services de réservation (jour 1 = lundi) → semaine Google. */
export function weekFromServices(hours: readonly { day: number; opens: string; closes: string }[]): WeekHours {
  const w = emptyWeek();
  for (const x of hours) {
    const d = DAYS[x.day - 1];
    if (d) w[d].push({ open: x.opens, close: x.closes });
  }
  for (const d of DAYS) w[d].sort((a, b) => a.open.localeCompare(b.open));
  return w;
}

/** Semaine Google → horaires par jour (jour 1 = lundi). */
export const hoursFromWeek = (w: WeekHours) =>
  DAYS.flatMap((d, i) => w[d].map((s) => ({ day: i + 1, opens: s.open, closes: s.close })));

/**
 * Horaires montrés aux clients : ceux de la fiche Google reliée, sinon ceux déduits des services de réservation (première
 * arrivée à dernière arrivée + durée d'une table : une estimation, qui ne remplace jamais les vrais horaires).
 */
export function shownHours(
  google: WeekHours | null | undefined,
  fromServices: readonly { day: number; opens: string; closes: string }[],
) {
  return google && hasHours(google) ? hoursFromWeek(google) : [...fromServices];
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/**
 * Jours où la fiche Google contredit les services de réservation : fermé d'un côté et ouvert de l'autre, ou une arrivée
 * possible en dehors des heures d'ouverture. Une fin de service estimée différente n'est pas une erreur.
 */
export function bookingConflicts(services: readonly BookingService[], google: WeekHours): Day[] {
  return DAYS.filter((d, i) => {
    const day = services.filter((s) => s.weekdays.includes(i + 1));
    if (!day.length || !google[d].length) return day.length > 0 !== google[d].length > 0;
    const open: { from: number; to: number }[] = [];
    for (const s of [...google[d]].sort((a, b) => a.open.localeCompare(b.open))) {
      const from = minutes(s.open),
        close = minutes(s.close),
        to = close <= from ? close + 1440 : close;
      const before = open[open.length - 1];
      // « 12:00-15:00 » puis « 15:00-23:00 » : ouvert sans coupure.
      if (before && from <= before.to) before.to = Math.max(before.to, to);
      else open.push({ from, to });
    }
    // Dernière arrivée après minuit (« 00:30 » pour une soirée jusqu'à 2 h) : elle appartient à la soirée commencée la veille.
    // Un service de 12 h à 22 h prend aussi des arrivées à 16 h : la fiche ne doit pas être fermée entre les deux.
    return day.some((s) => {
      const first = minutes(s.firstTime),
        end = minutes(s.lastTime),
        last = end < first ? end + 1440 : end;
      return !open.some((o) => first >= o.from && last <= o.to);
    });
  });
}

/**
 * Une journée comparable : « 12:00-15:00, 15:00-23:00 » et « 12:00-23:00 » disent la même chose aux clients, comme une
 * fermeture à « 23:59 » ou à « 00:00 » (C21-232).
 */
function sameDayKey(slots: WeekHours[Day]): string {
  const open: { from: number; to: number }[] = [];
  for (const s of [...slots].sort((x, y) => x.open.localeCompare(y.open))) {
    const from = minutes(s.open);
    const close = s.close === "23:59" ? 1440 : minutes(s.close);
    const to = close <= from ? close + 1440 : close;
    const before = open[open.length - 1];
    if (before && from <= before.to) before.to = Math.max(before.to, to);
    else open.push({ from, to });
  }
  return open.map((o) => `${o.from}-${o.to}`).join(",");
}

/** Jours où les horaires diffèrent. */
export function hoursDiff(a: WeekHours, b: WeekHours): Day[] {
  return DAYS.filter((d) => sameDayKey(a[d]) !== sameDayKey(b[d]));
}

export type FieldState = "identique" | "different" | "absent_site" | "absent_reference";
export interface FieldCompare {
  field: NapField;
  state: FieldState;
  reference: string | null;
  site: string | null;
  days?: Day[];
  /** Horaires comparés aux services de réservation, faute de vrais horaires d'ouverture connus (ou contredits par eux). */
  booking?: boolean;
}

export type BookingService = { weekdays: readonly number[]; firstTime: string; lastTime: string };

const FMT_DAY: Record<Day, string> = {
  MONDAY: "lun.",
  TUESDAY: "mar.",
  WEDNESDAY: "mer.",
  THURSDAY: "jeu.",
  FRIDAY: "ven.",
  SATURDAY: "sam.",
  SUNDAY: "dim.",
};
/** Horaires en une ligne courte (« lun. 12:00-14:30, 19:00-22:30 · mar. fermé »). */
export function hoursLine(h: WeekHours | null): string | null {
  if (!hasHours(h)) return null;
  return DAYS.map(
    (d) => `${FMT_DAY[d]} ${h![d].length ? h![d].map((s) => `${s.open}-${s.close}`).join(", ") : "fermé"}`,
  ).join(" · ");
}

/** Comparaison champ par champ de la fiche de référence avec la fiche lue sur un site (Google). */
export function compareNap(ref: NapRecord, site: NapRecord): FieldCompare[] {
  const cmp = (
    field: NapField,
    r: string | null,
    s: string | null,
    norm: (v: string | null) => string,
  ): FieldCompare => {
    const nr = norm(r),
      ns = norm(s);
    const state: FieldState =
      !nr && !ns ? "identique" : !ns ? "absent_site" : !nr ? "absent_reference" : nr === ns ? "identique" : "different";
    return { field, state, reference: r, site: s };
  };
  const out = [
    cmp("name", ref.name, site.name, normName),
    // Google rend « 12 rue X, 75001 Paris » : on compare l'adresse entière normalisée.
    cmp("address", ref.address, site.address, normAddress),
    cmp("phone", ref.phone, site.phone, normPhone),
    cmp("website", ref.website, site.website, normWebsite),
  ];
  const rh = hasHours(ref.hours),
    sh = hasHours(site.hours);
  const days = rh && sh ? hoursDiff(ref.hours!, site.hours!) : [];
  out.push({
    field: "hours",
    state:
      !rh && !sh
        ? "identique"
        : !sh
          ? "absent_site"
          : !rh
            ? "absent_reference"
            : days.length
              ? "different"
              : "identique",
    reference: hoursLine(ref.hours),
    site: hoursLine(site.hours),
    ...(days.length ? { days } : {}),
  });
  return out;
}

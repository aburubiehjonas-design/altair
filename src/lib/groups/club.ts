/**
 * Groupes apportés par le Club des restaurants (« Groupes du Club », planning en ligne du restaurant partenaire).
 *
 * Format pivot ALTAIR d'une réservation de groupe, indépendant de la façon dont elle est lue (compte du restaurant sur
 * le site du Club, fiche PDF déposée). Fonctions pures : validation, montants (jamais de flottant), différences entre deux
 * lectures et libellés. Les tarifs du Club sont confidentiels : aucune donnée réelle n'est versionnée (tests = exemples).
 */
import { z } from "zod";
import { Money, formatEUR, toDecimal } from "@/lib/finance";
import { isCalendarDay } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";

export const GROUP_SOURCE_LABEL = "Club des restaurants";

/** État chez le Club : option (non ferme), réservation ferme, annulée. */
export const GROUP_STATE_CODES = ["option", "confirmee", "annulee"] as const;
export type GroupState = (typeof GROUP_STATE_CODES)[number];
export const GROUP_SERVICE_CODES = ["dejeuner", "diner", "autre"] as const;
export type GroupService = (typeof GROUP_SERVICE_CODES)[number];

const amount = z
  .string()
  .regex(/^\d{1,9}(\.\d{1,4})?$/, "Montant illisible (ex. 150,50).")
  .nullable();
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure invalide");

export const clubGroupSchema = z.object({
  /** Référence stable chez le Club (jamais deux groupes ALTAIR pour une même référence). */
  externalRef: z.string().trim().min(1).max(120),
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide")
    .refine(isCalendarDay, "Date invalide"),
  time: hhmm,
  service: z.enum(GROUP_SERVICE_CODES),
  state: z.enum(GROUP_STATE_CODES),
  /** Fiche à valider chez le Club (bouton « OK » sous 48 h), signalée seulement : ALTAIR ne valide jamais à la place du restaurant. */
  toValidate: z.boolean().default(false),
  pax: z.number().int().min(0).max(2000),
  freePax: z.number().int().min(0).max(2000).default(0),
  childPax: z.number().int().min(0).max(2000).default(0),
  childFreePax: z.number().int().min(0).max(2000).default(0),
  agency: z.string().trim().max(200).default(""),
  groupName: z.string().trim().max(200).default(""),
  nationality: z.string().trim().max(80).nullable().default(null),
  menuTitle: z.string().trim().max(300).nullable().default(null),
  menu: z.string().trim().max(4000).nullable().default(null),
  /** Prix par personne TTC, prix enfant, part TVA 10 % et 20 % par personne, divers, total TTC (chaînes décimales). */
  pricePerPax: amount.default(null),
  childPrice: amount.default(null),
  vat10PerPax: amount.default(null),
  vat20PerPax: amount.default(null),
  divers10: amount.default(null),
  divers20: amount.default(null),
  totalTtc: amount.default(null),
  /** Arrivées échelonnées (« GRP 1 : 24 PAX, arrivée 11h45, départ 13h15 »). */
  arrivals: z
    .array(
      z.object({
        pax: z.number().int().min(0).max(2000).nullable(),
        arrival: hhmm.nullable(),
        departure: hhmm.nullable(),
      }),
    )
    .max(10)
    .default([]),
  info: z.string().trim().max(2000).nullable().default(null),
  billing: z.string().trim().max(300).nullable().default(null),
  /** Dernière mise à jour annoncée par le Club (« MAJ le 15/12/26 »). */
  sourceUpdatedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isCalendarDay, "Date invalide")
    .nullable()
    .default(null),
  /** Motif annoncé par le Club pour une modification (« AJOUT CAFÉ, MAJ TARIF »). */
  changeNote: z.string().trim().max(300).nullable().default(null),
});
export type ClubGroupInput = z.input<typeof clubGroupSchema>;
export type ClubGroup = z.output<typeof clubGroupSchema>;

/**
 * Montant lu chez le Club en chaîne décimale : « 1 428,00 € », « 1,428.00 € », « 34.00 € », « 999,00 ». null si illisible.
 * Le dernier séparateur suivi de 1 ou 2 chiffres est la virgule décimale ; les autres sont des séparateurs de milliers.
 */
export function parseClubAmount(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.replace(/[€\s  ]/g, "").replace(/EUR$/i, "");
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const m = /^(.*?)[.,](\d{1,2})$/.exec(s);
  const int = (m ? m[1]! : s).replace(/[.,]/g, "");
  if (!/^\d{1,9}$/.test(int)) return null;
  const frac = m ? m[2]!.padEnd(2, "0") : "00";
  return `${String(Number(int))}.${frac}`;
}

/** Date du Club : « 16-Dec-2026 », « 04-Fev-2027 », « 15/12/26 », « mercredi 16 décembre 2026 » → AAAA-MM-JJ. */
const MONTHS: Record<string, number> = {
  jan: 1,
  janv: 1,
  janvier: 1,
  fev: 2,
  feb: 2,
  fevr: 2,
  fevrier: 2,
  mar: 3,
  mars: 3,
  avr: 4,
  apr: 4,
  avril: 4,
  mai: 5,
  may: 5,
  jun: 6,
  juin: 6,
  jul: 7,
  juil: 7,
  juillet: 7,
  aou: 8,
  aug: 8,
  aout: 8,
  sep: 9,
  sept: 9,
  septembre: 9,
  oct: 10,
  octobre: 10,
  nov: 11,
  novembre: 11,
  dec: 12,
  decembre: 12,
};
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const iso = (y: number, m: number, d: number) => {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};
export function parseClubDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = fold(raw.trim());
  let m = /(\d{1,2})[-\s]([a-z]+)\.?[-\s](\d{4})/.exec(s);
  if (m && MONTHS[m[2]!]) return iso(Number(m[3]), MONTHS[m[2]!]!, Number(m[1]));
  m = /(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/.exec(s);
  if (m) {
    const y = Number(m[3]);
    return iso(y < 100 ? 2000 + y : y, Number(m[2]), Number(m[1]));
  }
  m = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

/** Heure du Club : « 11H45 », « 12h », « 19:00 » → « HH:MM ». */
export function parseClubTime(raw: string | null | undefined): string | null {
  const m = /(\d{1,2})\s*[hH:]\s*(\d{2})?/.exec(raw ?? "");
  if (!m) return null;
  const h = Number(m[1]),
    min = Number(m[2] ?? "0");
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** Service : « DEJEUNER » / « DINER » ; sinon déduit de l'heure (avant 16 h = déjeuner). */
export function parseClubService(raw: string | null | undefined, time: string | null): GroupService {
  const s = fold(raw ?? "");
  if (s.includes("dej")) return "dejeuner";
  if (s.includes("din") || s.includes("soir")) return "diner";
  if (time) return Number(time.slice(0, 2)) < 16 ? "dejeuner" : "diner";
  return "autre";
}

export const serviceLabel = (s: GroupService) => (s === "dejeuner" ? "midi" : s === "diner" ? "soir" : "");
export const stateLabel = (s: GroupState) => (s === "option" ? "Option" : s === "confirmee" ? "Réservé" : "Annulé");

/** Personnes payantes : total moins gratuités (jamais négatif). */
export const paidPax = (g: Pick<ClubGroup, "pax" | "freePax">) => Math.max(0, g.pax - g.freePax);

/**
 * Total TTC recalculé (payants × prix + enfants payants × prix enfant + divers), pour contrôler celui du Club.
 * null si le prix par personne manque : jamais de total inventé.
 */
export function computedTotal(
  g: Pick<
    ClubGroup,
    "pax" | "freePax" | "childPax" | "childFreePax" | "pricePerPax" | "childPrice" | "divers10" | "divers20"
  >,
): Money | null {
  if (g.pricePerPax === null) return null;
  let t = Money.of(g.pricePerPax).mul(paidPax(g));
  const kids = Math.max(0, g.childPax - g.childFreePax);
  if (kids && g.childPrice !== null) t = t.add(Money.of(g.childPrice).mul(kids));
  for (const d of [g.divers10, g.divers20]) if (d !== null) t = t.add(Money.of(d));
  return t.round();
}

/** Le total annoncé par le Club diffère-t-il du recalcul (au centime) ? null si l'un des deux manque. */
export function totalMismatch(g: ClubGroup): boolean | null {
  const c = computedTotal(g);
  if (!c || g.totalTtc === null) return null;
  return !c.equals(Money.of(g.totalTtc).round());
}

/**
 * Synthèse comptable recalculée depuis la fiche du Club : TTC à 10 % et à 20 % (part par personne × personnes facturées
 * + divers), HT et TVA. null si les parts de TVA manquent, ou s'il y a des enfants payants (répartition non donnée).
 */
export function vatSummary(
  g: Pick<
    ClubGroup,
    | "pax"
    | "freePax"
    | "childPax"
    | "childFreePax"
    | "childPrice"
    | "vat10PerPax"
    | "vat20PerPax"
    | "divers10"
    | "divers20"
  >,
): { ttc10: Money; ttc20: Money; ht: Money; vat: Money } | null {
  if (g.vat10PerPax === null && g.vat20PerPax === null) return null;
  if (g.childPax - g.childFreePax > 0 && g.childPrice !== null && !Money.of(g.childPrice).isZero()) return null;
  const n = paidPax(g);
  const part = (perPax: string | null, divers: string | null) => {
    let t = perPax === null ? Money.zero() : Money.of(perPax).mul(n);
    if (divers !== null) t = t.add(Money.of(divers));
    return t.round();
  };
  const ttc10 = part(g.vat10PerPax, g.divers10);
  const ttc20 = part(g.vat20PerPax, g.divers20);
  const ht = ttc10.div("1.1").add(ttc20.div("1.2")).round();
  return { ttc10, ttc20, ht, vat: ttc10.add(ttc20).sub(ht) };
}

/** Champs suivis d'une lecture à l'autre, avec leur libellé (historique des changements). */
export const TRACKED_FIELDS = [
  ["day", "Date"],
  ["time", "Heure"],
  ["service", "Service"],
  ["state", "État"],
  ["pax", "Personnes"],
  ["freePax", "Gratuités"],
  ["childPax", "Enfants"],
  ["menuTitle", "Formule"],
  ["menu", "Menu"],
  ["pricePerPax", "Prix par personne"],
  ["childPrice", "Prix enfant"],
  ["vat10PerPax", "Part TVA 10 % par personne"],
  ["vat20PerPax", "Part TVA 20 % par personne"],
  ["divers10", "Divers TVA 10 %"],
  ["divers20", "Divers TVA 20 %"],
  ["totalTtc", "Total TTC"],
  ["arrivals", "Arrivées"],
  ["info", "Infos"],
] as const satisfies readonly (readonly [keyof ClubGroup, string])[];

export interface FieldChange {
  field: string;
  label: string;
  before: string | null;
  after: string | null;
}

const MONEY_FIELDS: string[] = [
  "pricePerPax",
  "childPrice",
  "vat10PerPax",
  "vat20PerPax",
  "divers10",
  "divers20",
  "totalTtc",
];
const show = (k: keyof ClubGroup, v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  if (k === "arrivals")
    return (
      (v as ClubGroup["arrivals"])
        .map((a) => `${a.pax ?? "?"} pers. ${a.arrival ?? "?"}${a.departure ? `→${a.departure}` : ""}`)
        .join(" · ") || null
    );
  if (k === "state") return stateLabel(v as GroupState);
  if (k === "service") return serviceLabel(v as GroupService) || null;
  if (MONEY_FIELDS.includes(k)) return Money.of(v as string).toFixed();
  return String(v);
};

/** Différences entre l'ancienne et la nouvelle lecture d'un groupe (vide si rien n'a changé). Montants comparés en décimal. */
export function diffGroups(before: ClubGroup, after: ClubGroup): FieldChange[] {
  const out: FieldChange[] = [];
  for (const [k, label] of TRACKED_FIELDS) {
    const a = show(k, before[k]),
      b = show(k, after[k]);
    const same = MONEY_FIELDS.includes(k) && a !== null && b !== null ? toDecimal(a).equals(toDecimal(b)) : a === b;
    if (!same) out.push({ field: k, label, before: a, after: b });
  }
  return out;
}

/** Valeur de l'historique telle qu'on la lit : « 16 déc. 2026 », « 11 h 45 », « 1 428,00 € » (gardée en base au format brut). */
export function changeText(field: string, value: string | null): string {
  if (value === null) return "—";
  if (field === "day" && isCalendarDay(value)) return dayLabel(value, true);
  if (field === "time") return value.replace(":", " h ");
  if (field === "arrivals") return value.replace(/→/g, " à ").replace(/(\d{2}):(\d{2})/g, "$1 h $2");
  if (MONEY_FIELDS.includes(field) && /^\d+(\.\d+)?$/.test(value)) return formatEUR(Money.of(value));
  return value;
}

const dayLabel = (iso: string, year = false) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(year ? { year: "numeric" } : {}),
  }).format(new Date(`${iso}T12:00:00Z`));

/** Un mouvement lu chez le Club, à annoncer à l'équipe. */
export interface GroupEvent {
  id: string;
  kind: "creation" | "modification" | "annulation" | "reprise";
  group: Pick<ClubGroup, "day" | "time" | "pax" | "childPax" | "agency" | "groupName" | "state">;
  changes: readonly FieldChange[];
}
/** Ce qui change le travail de l'équipe ; un prix seul reste dans l'historique du groupe. */
const TEAM_FIELDS: readonly string[] = [
  "day",
  "time",
  "service",
  "state",
  "pax",
  "childPax",
  "menuTitle",
  "menu",
  "arrivals",
  "info",
];
const EVENT_WORDS: Record<GroupEvent["kind"], [string, string]> = {
  creation: ["Nouveau groupe", "Nouveau"],
  modification: ["Groupe modifié", "Modifié"],
  annulation: ["Groupe annulé", "Annulé"],
  reprise: ["Groupe remis", "Remis"],
};

/**
 * Alerte pour une lecture du Club (C04-250) : une seule, quel que soit le nombre de groupes. Un groupe passé, ou dont seul le
 * prix change, ne dérange personne. null = rien à annoncer.
 */
export function groupAlert(
  events: readonly GroupEvent[],
  today: string,
): { title: string; body: string; groupId: string | null } | null {
  const list = events
    .filter(
      (e) =>
        (e.group.day >= today || e.changes.some((c) => c.field === "day" && c.before !== null && c.before >= today)) &&
        !(e.kind === "creation" && e.group.state === "annulee") &&
        (e.kind !== "modification" || e.changes.some((c) => TEAM_FIELDS.includes(c.field))),
    )
    .sort((a, b) => a.group.day.localeCompare(b.group.day) || a.group.time.localeCompare(b.group.time));
  if (!list.length) return null;
  const people = (g: GroupEvent["group"]) => pluriel(g.pax + g.childPax, "personne");
  const name = (g: GroupEvent["group"]) => [g.agency, g.groupName].filter(Boolean).join(" · ") || "Agence non précisée";
  if (list.length > 1) {
    const lines = list
      .slice(0, 3)
      .map((e) => `${EVENT_WORDS[e.kind][1]} : ${dayLabel(e.group.day)}, ${people(e.group)}`);
    const more = list.length - lines.length;
    return {
      title: `${list.length} groupes du Club à regarder`,
      body: [...lines, ...(more ? [`et ${pluriel(more, "autre")}`] : [])].join(" ; "),
      groupId: null,
    };
  }
  const e = list[0]!;
  const what =
    e.kind === "annulation"
      ? "Il n'est plus compté au planning."
      : e.kind === "modification"
        ? `${e.changes
            .filter((c) => TEAM_FIELDS.includes(c.field))
            .map((c) =>
              ["menu", "info", "menuTitle", "arrivals"].includes(c.field)
                ? `${c.label} à relire`
                : `${c.label} : ${changeText(c.field, c.after)} au lieu de ${changeText(c.field, c.before)}`,
            )
            .join(" ; ")}.`
        : `À ${e.group.time.replace(":", " h ")}${e.group.state === "option" ? ", encore en option" : ""}.`;
  return {
    title: `${EVENT_WORDS[e.kind][0]} : ${dayLabel(e.group.day)}, ${people(e.group)}`,
    body: `${name(e.group)}. ${what}`,
    groupId: e.id,
  };
}

/** Ce que la lecture change pour ALTAIR. */
export type GroupPlan =
  | { kind: "create" }
  | { kind: "update"; changes: FieldChange[] }
  | { kind: "cancel" }
  | { kind: "restore"; changes: FieldChange[] }
  | { kind: "unchanged" };
export function planGroup(existing: ClubGroup | null, incoming: ClubGroup): GroupPlan {
  if (!existing) return { kind: "create" };
  if (incoming.state === "annulee" && existing.state !== "annulee") return { kind: "cancel" };
  const changes = diffGroups(existing, incoming);
  if (existing.state === "annulee" && incoming.state !== "annulee") return { kind: "restore", changes };
  return changes.length ? { kind: "update", changes } : { kind: "unchanged" };
}

/** Couverts de groupe d'un jour, par service, pour le planning (annulés exclus). */
export function coversByDay(
  groups: readonly Pick<ClubGroup, "day" | "service" | "pax" | "childPax" | "state">[],
): Map<string, { midi: number; soir: number; groups: number }> {
  const m = new Map<string, { midi: number; soir: number; groups: number }>();
  for (const g of groups) {
    if (g.state === "annulee") continue;
    const cur = m.get(g.day) ?? { midi: 0, soir: 0, groups: 0 };
    const n = g.pax + g.childPax;
    if (g.service === "diner") cur.soir += n;
    else cur.midi += n;
    cur.groups += 1;
    m.set(g.day, cur);
  }
  return m;
}

/**
 * Règles de planning (pures, testées) : durées, semaines, contrôles HCR.
 * Les heures sont manipulées en minutes entières ; les montants (coût estimé) en décimal.
 * Repères HCR (IDCC 1979, avenant n° 2 du 5 février 2007, art. 21) : 48 h maximum sur une semaine,
 * 11 h par jour en cuisine et 11 h 30 pour le reste du personnel, 11 h de repos consécutives entre deux journées,
 * deux jours de repos par semaine. Ce sont des alertes d'aide : la décision reste à l'employeur.
 */
import { publicHolidayOn } from "@/lib/forecast/calendar";
import type { RuleCode } from "@/lib/help/rules";
import { D } from "@/lib/finance";
import { DomainError } from "@/lib/errors";
import { memoize } from "@/lib/cache/memo";
import { paidMonthlyHours } from "./salary";
import { valeurDe } from "@/lib/format/dictionnaire";
import {
  elapsedSpanMinutes,
  isDstWeekendDay,
  parisOffsetMin,
  parisWall,
  parisWallEnd,
  span,
  toMinutes,
  workedMinutes,
} from "./heures-murales";

export { elapsedSpanMinutes, isDstWeekendDay, span, toMinutes, workedMinutes };

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Shift prédéfini avec ou sans coupure (v0.273) : heures travaillées des deux services, libellé « 10:00–14:30 / 18:30–23:00 ». */
export const templateMinutes = (t: {
  startTime: string;
  endTime: string;
  breakMinutes: number;
  resumeStart?: string | null;
  resumeEnd?: string | null;
}) =>
  workedMinutes(t) +
  (t.resumeStart && t.resumeEnd
    ? workedMinutes({ startTime: t.resumeStart, endTime: t.resumeEnd, breakMinutes: 0 })
    : 0);
export const templateHours = (t: {
  startTime: string;
  endTime: string;
  resumeStart?: string | null;
  resumeEnd?: string | null;
}) => `${t.startTime}–${t.endTime}${t.resumeStart && t.resumeEnd ? ` / ${t.resumeStart}–${t.resumeEnd}` : ""}`;
export const fmtHours = (min: number) => {
  const sign = min < 0 ? "−" : "";
  const m = Math.abs(min);
  return `${sign}${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, "0") : ""}`;
};

const dayMs = 86_400_000;
// Gardées en mémoire (audit vitesse du 23/12/2026) : une page Équipe les demandait des dizaines de milliers de fois.
const msOfDay = memoize((iso: string) => Date.parse(`${iso}T00:00:00Z`));
const dayOfMs = memoize((t: number) => new Date(t).toISOString().slice(0, 10));
export const addDays = (iso: string, n: number) => {
  const t = msOfDay(iso) + n * dayMs;
  // Date abîmée (lien modifié, envoi fabriqué) : refus lisible au lieu de « Invalid time value » (v0.883).
  if (!Number.isFinite(t)) throw new DomainError("Date incomplète : choisissez le jour, le mois et l'année.");
  return dayOfMs(t);
};
/** Lundi de la semaine de `iso`. */
export const mondayOf = memoize((iso: string): string => {
  const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return addDays(iso, -((dow + 6) % 7));
});
export const weekDates = (monday: string) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));
export const DAY_LABELS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"] as const;
export const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export const SHIFT_TAGS = ["Matin", "Midi", "Soir", "Fermeture", "Coupure", "Ouverture"] as const;

/** Palette des shifts : clé enregistrée en base, libellé, classes d'affichage (bordure, fond) et couleur d'impression. */
export const SHIFT_COLORS = [
  { key: "bleu", label: "Bleu", cls: "border-sky-500/60 bg-sky-500/15", hex: "#0ea5e9" },
  { key: "orange", label: "Orange", cls: "border-orange-500/60 bg-orange-500/15", hex: "#f97316" },
  { key: "vert", label: "Vert", cls: "border-emerald-500/60 bg-emerald-500/15", hex: "#10b981" },
  { key: "violet", label: "Violet", cls: "border-violet-500/60 bg-violet-500/15", hex: "#8b5cf6" },
  { key: "rose", label: "Rose", cls: "border-pink-500/60 bg-pink-500/15", hex: "#ec4899" },
  { key: "rouge", label: "Rouge", cls: "border-red-500/60 bg-red-500/15", hex: "#ef4444" },
  { key: "jaune", label: "Jaune", cls: "border-yellow-500/60 bg-yellow-500/20", hex: "#eab308" },
  { key: "gris", label: "Gris", cls: "border-zinc-500/60 bg-zinc-500/15", hex: "#71717a" },
] as const;
export type ShiftColor = (typeof SHIFT_COLORS)[number]["key"];
export const isShiftColor = (v: unknown): v is ShiftColor => SHIFT_COLORS.some((c) => c.key === v);

/** Couleur par défaut d'une équipe : cuisine en orange, salle et bar en bleu, les autres en violet. */
export function teamColor(team: string): ShiftColor {
  if (/cuisine|kitchen|plonge|commis|chef/i.test(team)) return "orange";
  if (/salle|service|bar|accueil|serveur/i.test(team)) return "bleu";
  return "violet";
}
/** Couleur affichée d'un shift : la sienne, sinon celle de son équipe. */
export const shiftColor = (s: { color?: string | null; team: string }) =>
  SHIFT_COLORS.find((c) => c.key === (isShiftColor(s.color) ? s.color : teamColor(s.team)))!;

export const ABSENCE_KINDS = [
  { code: "repos_hebdo", label: "Repos hebdomadaire", short: "Repos" },
  { code: "conge_paye", label: "Congé payé", short: "CP" },
  { code: "maladie", label: "Arrêt maladie", short: "Maladie" },
  { code: "evenement_familial", label: "Évènement familial", short: "Év. familial" },
  { code: "sans_solde", label: "Congé sans solde", short: "Sans solde" },
  { code: "indisponibilite", label: "Indisponibilité", short: "Indispo" },
  { code: "recuperation", label: "Repos compensateur", short: "Récup" },
  { code: "ferie", label: "Jour férié chômé", short: "Férié" },
  { code: "formation", label: "Formation", short: "Formation" },
  // v0.208 : liste complète proposée à la création d'une absence depuis le planning.
  { code: "absence_injustifiee", label: "Absence injustifiée", short: "Abs. injust." },
  { code: "absence_justifiee", label: "Absence justifiée", short: "Abs. just." },
  { code: "accident_trajet", label: "Accident de trajet", short: "Acc. trajet" },
  { code: "accident_travail", label: "Accident du travail", short: "AT" },
  { code: "chomage_partiel", label: "Chômage partiel", short: "Chôm. partiel" },
  { code: "conge_parental", label: "Congé parental", short: "C. parental" },
  { code: "conge_maternite", label: "Congé maternité", short: "Maternité" },
  { code: "conge_paternite", label: "Congé paternité", short: "Paternité" },
  { code: "conge_naissance", label: "Congé de naissance", short: "Naissance" },
  { code: "examen", label: "Examen", short: "Examen" },
  { code: "repos_comp_nuit", label: "Repos compensateur de nuit", short: "RC nuit" },
  { code: "recup_ferie", label: "Récupération jour férié", short: "Récup. férié" },
  { code: "visite_medicale", label: "Visite médicale", short: "Visite méd." },
  // v0.241 : repos posé pour ramener le compteur de la bande d'heures vers 0 (ne dispense pas des heures du contrat).
  { code: "recup_bande", label: "Récupération bande d'heures", short: "RB" },
  // v0.264 : codes complémentaires pour l'export comptable (règles de paie par code dans `absence-rules.ts`).
  { code: "maladie_pro", label: "Maladie professionnelle", short: "Mal. pro" },
  { code: "temps_partiel_therapeutique", label: "Temps partiel thérapeutique", short: "Mi-temps th." },
  { code: "conge_naissance_supp", label: "Congé supplémentaire de naissance", short: "Naiss. supp." },
  { code: "conge_adoption", label: "Congé d'adoption", short: "Adoption" },
  { code: "enfant_malade", label: "Congé enfant malade", short: "Enf. malade" },
  { code: "presence_parentale", label: "Congé de présence parentale", short: "Prés. parent." },
  { code: "proche_aidant", label: "Congé de proche aidant", short: "Proche aidant" },
  { code: "mise_a_pied", label: "Mise à pied", short: "Mise à pied" },
  { code: "greve", label: "Grève", short: "Grève" },
] as const;
/**
 * Absences d'une journée entière pendant lesquelles le salarié ne travaille pas : un service resté au planning ce jour-là
 * n'est plus attendu. N'y figurent pas le repos hebdomadaire et l'indisponibilité (préremplis, le responsable peut planifier
 * quand même), ni la formation, l'examen, la visite médicale et le temps partiel thérapeutique (compatibles avec un service).
 */
export const ABSENT_ALL_DAY_KINDS: ReadonlySet<string> = new Set(
  ABSENCE_KINDS.map((k) => k.code).filter(
    (c) =>
      ![
        "repos_hebdo",
        "indisponibilite",
        "formation",
        "examen",
        "visite_medicale",
        "temps_partiel_therapeutique",
      ].includes(c),
  ),
);
/**
 * Jours posés en une fois. 62 au plus, contre une année tapée de travers ; un an pour les motifs qui durent : un congé maternité
 * (16 semaines) ou un long arrêt se posait en plusieurs fois (C02-279).
 */
export const maxAbsenceDays = (kind: string): number =>
  [
    "maladie",
    "maladie_pro",
    "accident_travail",
    "accident_trajet",
    "conge_maternite",
    "conge_adoption",
    "conge_parental",
    "conge_naissance_supp",
    "presence_parentale",
    "proche_aidant",
    "sans_solde",
    "temps_partiel_therapeutique",
    "chomage_partiel",
  ].includes(kind)
    ? 366
    : 62;
/** Une demande acceptée remplace un repos hebdomadaire ou une indisponibilité, jamais une autre absence déjà posée (C02-074). */
export const blocksLeave = (existing: string, requested: string): boolean =>
  ![requested, "repos_hebdo", "indisponibilite"].includes(existing);
/** L'absence couvre tout le service : même règle que `expectedShift` (services/team/expected-shifts.ts). */
export const absenceCoversShift = (part: string, s: { startTime: string; endTime: string }): boolean =>
  part === "journee" ||
  (part === "matin"
    ? s.startTime < "14:00" && s.endTime <= "16:00" && s.endTime > s.startTime
    : part === "apres_midi" && s.startTime >= "14:00");
export const overlapsPart = (a: string, b: string): boolean => a === b || a === "journee" || b === "journee";
/** Absent toute la journée : d'un bloc, ou un matin et un après-midi de motifs différents (C02-278). */
export const absentAllDay = (parts: readonly string[]): boolean =>
  parts.includes("journee") || (parts.includes("matin") && parts.includes("apres_midi"));
/** Parties de la journée encore libres pour une absence `part`, une fois retirées celles déjà prises. */
export function freeParts<P extends "journee" | "matin" | "apres_midi">(
  part: P,
  taken: readonly string[],
): ("journee" | "matin" | "apres_midi")[] {
  if (!taken.length) return [part];
  const halves = part === "journee" ? (["matin", "apres_midi"] as const) : [part];
  return halves.filter((h) => !taken.some((x) => overlapsPart(x, h)));
}

/** « Arrêt maladie du 12/01 au 14/01, Jour férié chômé le 25/12 » : jours qui se suivent et même motif regroupés. */
export function postedAbsencesText(rows: readonly { date: string; kind: string; part: string }[]): string {
  const d = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  return absenceSpans(rows)
    .map(
      (g) =>
        `${absenceLabel(g.kind)} ${g.from === g.to ? `le ${d(g.from)}` : `du ${d(g.from)} au ${d(g.to)}`}${g.part === "matin" ? " (matin)" : g.part === "apres_midi" ? " (après-midi)" : ""}`,
    )
    .join(", ");
}

/** Absences posées jour par jour, regroupées quand les jours se suivent avec le même motif, de la plus ancienne à la dernière. */
export function absenceSpans(
  rows: readonly { date: string; kind: string; part: string }[],
): { kind: string; part: string; from: string; to: string }[] {
  const groups: { kind: string; part: string; from: string; to: string }[] = [];
  for (const r of [...rows].sort((a, b) => a.date.localeCompare(b.date))) {
    const g = groups.at(-1);
    if (g && g.kind === r.kind && g.part === r.part && addDays(g.to, 1) === r.date) g.to = r.date;
    else groups.push({ kind: r.kind, part: r.part, from: r.date, to: r.date });
  }
  return groups;
}

/**
 * Absences qui dispensent des heures du contrat dans le compteur (toutes sauf le repos hebdomadaire, l'indisponibilité et
 * l'absence injustifiée ; ni la récupération bande d'heures, v0.241). Payées ou non (sans solde, grève, mise à pied en font
 * partie) : la liste dit seulement que ces heures ne sont pas dues (audit RH RHP-22, v0.597, ancien nom PAID_ABSENCE_KINDS).
 */
export const CONTRACT_EXEMPT_ABSENCE_KINDS = new Set([
  "conge_paye",
  "maladie",
  "evenement_familial",
  "recuperation",
  "ferie",
  "formation",
  "sans_solde",
  "absence_justifiee",
  "accident_trajet",
  "accident_travail",
  "chomage_partiel",
  "conge_parental",
  "conge_maternite",
  "conge_paternite",
  "conge_naissance",
  "examen",
  "repos_comp_nuit",
  "recup_ferie",
  "visite_medicale",
  "maladie_pro",
  "temps_partiel_therapeutique",
  "conge_naissance_supp",
  "conge_adoption",
  "enfant_malade",
  "presence_parentale",
  "proche_aidant",
  "mise_a_pied",
  "greve",
  // Motif masqué (`absence-privacy.ts`) : jamais enregistré, compté comme une absence ordinaire.
  "absent",
]);
/** Absences les plus utilisées, en haut de la liste de choix. */
export const FREQUENT_ABSENCE_KINDS = ["maladie", "conge_paye", "recuperation", "repos_hebdo"] as const;
/** Repas pris sur place un jour travaillé (avantage en nature, v0.267) : repas du shift (saisis à la création ou à la validation), 0 si non venu. */
export function shiftMeals(shifts: { meals: number; noShow?: boolean | null }[]) {
  return shifts.reduce((n, s) => n + (s.noShow ? 0 : s.meals), 0);
}
export const absenceLabel = (k: string) =>
  k === "absent" ? "Absent" : (ABSENCE_KINDS.find((a) => a.code === k)?.label ?? k);
/** « absent » : absence vue sans le motif (collègue, ou membre qui ne gère pas les dossiers, `absence-privacy.ts`). */
export const absenceShort = (k: string) =>
  k === "absent" ? "Absent" : (ABSENCE_KINDS.find((a) => a.code === k)?.short ?? k);
export const ABSENCE_PARTS = [
  { code: "journee", label: "Toute la journée" },
  { code: "matin", label: "Matin" },
  { code: "apres_midi", label: "Après-midi" },
] as const;

export const HCR_WEEKLY_MAX_MIN = 48 * 60;
export const HCR_DAILY_REST_MIN = 11 * 60;
/**
 * Durée maximale par jour (convention collective HCR) : cuisiniers 11 h, veilleurs de nuit et réception 12 h,
 * administratif hors site 10 h, autres personnels 11 h 30. Audit ChatGPT JUR-13 (v0.563) : catégories détaillées.
 */
export const dailyMaxMinutes = (team: string) =>
  /veill|r[ée]ception/i.test(team)
    ? 12 * 60
    : /administrati|bureau|si[eè]ge|comptab/i.test(team)
      ? 10 * 60
      : /cuisine|kitchen|plonge/i.test(team)
        ? 11 * 60
        : 11 * 60 + 30;

export interface PlannedShift {
  id: string;
  employeeId: string | null;
  team: string;
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  /** Connu au planning : un total sur plusieurs restaurants le dit, il dépasse les heures de la ligne. */
  establishmentId?: string;
}
export interface PlannedAbsence {
  employeeId: string;
  date: string;
  kind: string;
  part: string;
}
/** `rule` : la bulle « ? » qui explique la règle en une phrase avec sa source (src/lib/help/rules.ts, AUTONOMIE-005). */
/** Un service est-il publié ? La semaine peut l'être pour une partie des équipes seulement (`null` : toutes). */
export const publishedForTeam = (
  week: { publishedAt: Date | null; publishedTeams: string[] | null } | null | undefined,
  team: string,
): boolean => !!week?.publishedAt && (!week.publishedTeams || week.publishedTeams.includes(team));

/**
 * Délai de prévenance (audit RH RHP-10, v0.597) : un horaire de salarié à temps partiel changé après la publication,
 * moins de 7 jours avant le jour concerné (3 jours avec accord, art. L3123-24 et L3123-31, à valider par le cabinet).
 * Rend le nombre de jours de prévenance laissés, ou null s'il n'y a rien à signaler. Non bloquant.
 */
export function shortNoticeDays(shiftDate: string, changedAt: Date, publishedAt: Date | null): number | null {
  if (!publishedAt || changedAt <= publishedAt) return null;
  const changedDay = changedAt.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const left = Math.round((Date.parse(`${shiftDate}T12:00:00Z`) - Date.parse(`${changedDay}T12:00:00Z`)) / 86_400_000);
  return left >= 0 && left < 7 ? left : null;
}

export interface ComplianceAlert {
  employeeId: string;
  date: string | null;
  level: "danger" | "warning";
  message: string;
  rule?: RuleCode;
}

/**
 * Journée d'un temps partiel (HCR, avenant n° 2 du 5 février 2007, art. 13.4 et 13.5 ; C02-273) : une seule coupure, de 5 h au
 * plus ; au-delà de 2 h, au moins 3 h de travail d'affilée de chaque côté, sauf autres contreparties d'un accord d'entreprise ;
 * et 2 h d'affilée au moins par jour. Lu le 27/12/2026 : fiche HCR de la DREETS Occitanie et texte de l'avenant (L'Hôtellerie
 * Restauration). Une avocate estime que seules les 2 h du Code du travail (L3123-30) restent valables : l'aide le dit.
 * `services` : triés, en minutes. Rend ce qui ne va pas, ou null.
 */
function partTimeSplit(services: readonly { start: number; end: number }[]): string | null {
  // Deux services qui s'enchaînent sans pause sont une seule période de travail.
  const parts: { start: number; end: number }[] = [];
  for (const x of services) {
    const last = parts.at(-1);
    if (last && x.start <= last.end) last.end = Math.max(last.end, x.end);
    else parts.push({ start: x.start, end: x.end });
  }
  if (!parts.length) return null;
  if (parts.length > 2) return `${parts.length - 1} coupures ; une seule par jour`;
  const gap = parts.length === 2 ? parts[1]!.start - parts[0]!.end : 0;
  if (gap > 5 * 60) return `coupure de ${fmtHours(gap)} ; 5 h au plus`;
  const lengths = parts.map((x) => x.end - x.start);
  if (gap > 2 * 60 && Math.min(...lengths) < 3 * 60)
    return `coupure de ${fmtHours(gap)} ; au-delà de 2 h, au moins 3 h de travail avant et après`;
  return Math.max(...lengths) < 2 * 60 ? "moins de 2 h de travail d'affilée dans la journée" : null;
}

/** La semaine d'un salarié, telle que chaque contrôle la lit. */
interface SemaineControlee {
  employeeId: string;
  team: string;
  monday: string;
  absences: PlannedAbsence[];
  opts: WeekCheckOptions;
  /** Règles d'un mineur le lundi, puis un jour donné. */
  minor: ReturnType<typeof minorRules>;
  minorOn: (day: string) => ReturnType<typeof minorRules>;
  days: string[];
  intern: boolean;
  hourLimits: boolean;
  employed: boolean;
  nextMonday: string;
  mine: PlannedShift[];
  /** Services comptés, dans l'ordre ; minutes depuis le lundi. */
  own: ServicePose[];
  inWeek: ServicePose[];
  total: number;
  restMinutes: (from: number, to: number) => number;
  planned: string;
}
interface ServicePose {
  s: PlannedShift;
  start: number;
  end: number;
}

/** 48 h par semaine, et la durée d'une journée selon le métier ou l'âge. */
function dureesMax({
  employeeId,
  team,
  minorOn,
  days,
  hourLimits,
  inWeek,
  total,
  planned,
}: SemaineControlee): ComplianceAlert[] {
  const out: ComplianceAlert[] = [];
  if (hourLimits && total > HCR_WEEKLY_MAX_MIN)
    out.push({
      employeeId,
      date: null,
      level: "danger",
      message: `${planned} : 48 h maximum par semaine`,
      rule: "semaine_max",
    });
  for (const d of days) {
    const young = minorOn(d);
    const max = young ? young.dailyMax : dailyMaxMinutes(team);
    const m = inWeek.filter((x) => x.s.date === d).reduce((n, x) => n + workedMinutes(x.s), 0);
    if (hourLimits && m > max)
      out.push({
        employeeId,
        date: d,
        level: "danger",
        message: `${fmtHours(m)} le ${shortDate(d)} : ${fmtHours(max)} maximum par jour${young ? ` pour un mineur (${young.ref})` : ""}`,
        ...(young ? {} : { rule: "jour_max" as const }),
      });
  }
  return out;
}

/** Services qui se chevauchent, et repos entre deux journées de travail. */
function reposQuotidien({
  employeeId,
  minorOn,
  days,
  employed,
  nextMonday,
  own,
  opts,
  restMinutes,
}: SemaineControlee): ComplianceAlert[] {
  const out: ComplianceAlert[] = [];
  const lieux = (a: PlannedShift, b: PlannedShift) => {
    const [x, y] = [a, b].map((s) => (s.establishmentId ? opts.places?.get(s.establishmentId) : undefined));
    return x && y && x !== y ? ` (${x}, puis ${y})` : "";
  };
  for (let i = 1; i < own.length; i++) {
    const prev = own[i - 1]!,
      cur = own[i]!;
    // Lundi suivant : seul le repos après le dernier shift de cette semaine se vérifie ici (C02-026).
    const after = cur.s.date === nextMonday && days.includes(prev.s.date);
    if (!days.includes(cur.s.date) && !after) continue;
    if (cur.start < prev.end) {
      out.push({
        employeeId,
        date: cur.s.date,
        level: "danger",
        message: `Deux shifts se chevauchent le ${shortDate(cur.s.date)}${lieux(prev.s, cur.s)}`,
      });
      continue;
    }
    // Repos quotidien : entre deux journées de travail (pas entre les deux services d'une coupure).
    const young = minorOn(cur.s.date);
    const rest = young ? young.dailyRest : HCR_DAILY_REST_MIN;
    if (employed && cur.s.date !== prev.s.date && restMinutes(prev.end, cur.start) < rest)
      out.push({
        employeeId,
        date: cur.s.date,
        level: "danger",
        message: `Repos de ${fmtHours(restMinutes(prev.end, cur.start))} avant le ${shortDate(cur.s.date)}${lieux(prev.s, cur.s)} : ${rest / 60} h minimum${young ? ` pour un mineur (C. trav. L3164-1)` : ""}`,
        ...(young ? {} : { rule: "repos_quotidien" as const }),
      });
  }
  return out;
}

/** Repos hebdomadaire : 35 h d'affilée et deux jours. */
function reposHebdo({ employeeId, minor, employed, inWeek, restMinutes }: SemaineControlee): ComplianceAlert[] {
  const out: ComplianceAlert[] = [];
  // Audit ChatGPT JUR-04 (v0.565) : repos hebdomadaire CONTINU de 35 h (24 h + 11 h de repos quotidien, C. trav.
  // L3132-2), mesuré sur les horaires et pas seulement en jours sans shift. La semaine est supposée se répéter (l'écart
  // entre le dernier shift et le premier de la semaine suivante est pris sur cette semaine), pour ne rien inventer.
  if (inWeek.length && !minor && employed) {
    const iv = inWeek.map((x) => [x.start, x.end] as const);
    const gaps = iv.slice(1).map(([a], i) => restMinutes(iv[i]![1], a));
    gaps.push(restMinutes(Math.max(...iv.map(([, b]) => b)), iv[0]![0] + 7 * 1440));
    const longest = Math.max(...gaps);
    if (longest < 35 * 60)
      out.push({
        employeeId,
        date: null,
        level: "warning",
        message: `Plus long repos de la semaine : ${fmtHours(Math.max(0, longest))} d'affilée ; 35 h minimum (24 h + 11 h, C. trav. L3132-2)`,
        rule: "repos_hebdo",
      });
  }
  if (inWeek.length && employed) {
    const worked = new Set(inWeek.map((x) => x.s.date));
    if (7 - worked.size < 2)
      out.push({
        employeeId,
        date: null,
        level: "warning",
        message: `${7 - worked.size} jour de repos dans la semaine : 2 prévus par la convention HCR`,
        rule: "repos_hebdo",
      });
  }
  return out;
}

/** Coupures d'un temps partiel. */
function coupuresTempsPartiel({
  employeeId,
  opts,
  days,
  intern,
  hourLimits,
  inWeek,
}: SemaineControlee): ComplianceAlert[] {
  const out: ComplianceAlert[] = [];
  if (opts.partTime && hourLimits && !intern)
    for (const d of days) {
      const why = partTimeSplit(inWeek.filter((x) => x.s.date === d));
      if (why)
        out.push({
          employeeId,
          date: d,
          level: "warning",
          message: `Temps partiel le ${shortDate(d)} : ${why}`,
          rule: "temps_partiel",
        });
    }
  return out;
}

/** Services hors des disponibilités déclarées. */
function horsDisponibilites({ employeeId, monday, opts, days, inWeek }: SemaineControlee): ComplianceAlert[] {
  const out: ComplianceAlert[] = [];
  // Audit 60 métiers A-15 (v0.559) : disponibilités déclarées (par le salarié ou sa fiche), simple rappel, jamais bloquant.
  for (const av of opts.availability ?? []) {
    const d = days[av.weekday - 1];
    if (!d || av.status === "disponible") continue;
    const day = inWeek.filter((x) => x.s.date === d);
    if (!day.length) continue;
    if (av.status === "indisponible")
      out.push({
        employeeId,
        date: d,
        level: "warning",
        message: `Shift le ${shortDate(d)} : jour déclaré indisponible${av.note ? ` (${av.note})` : ""}`,
      });
    else if (av.fromTime && av.toTime) {
      const a = toMinutes(av.fromTime);
      let b = toMinutes(av.toTime);
      if (b <= a) b += 1440;
      const base = (Date.parse(`${d}T00:00:00Z`) - Date.parse(`${monday}T00:00:00Z`)) / 60_000;
      if (day.some((x) => x.start - base < a || x.end - base > b))
        out.push({
          employeeId,
          date: d,
          level: "warning",
          message: `Shift le ${shortDate(d)} hors du créneau déclaré (${av.fromTime}–${av.toTime})`,
        });
    }
  }
  return out;
}

/** Heures au-delà du contrat : stage, puis temps partiel. */
function heuresAuContrat({
  employeeId,
  opts,
  intern,
  hourLimits,
  total,
  planned,
}: SemaineControlee): ComplianceAlert[] {
  const out: ComplianceAlert[] = [];
  // Audit RH v0.631 (P1-1) : temps partiel, heures complémentaires au-delà du dixième (permises jusqu'au tiers en HCR,
  // avenant n° 2 art. 13.4, dans la limite écrite au contrat, L3123-6 ; C02-274), et jamais jusqu'à la durée légale (L3123-9). Alerte seulement : le porteur planifie librement.
  const cm = opts.contractMinutes ?? null;
  // Stage : la durée de la convention, 35 h au plus ; pas d'heures supplémentaires sans contrat de travail (C02-258).
  const internMax = Math.min(cm || 35 * 60, 35 * 60);
  if (intern && total > internMax && total <= HCR_WEEKLY_MAX_MIN)
    out.push({
      employeeId,
      date: null,
      level: "warning",
      message: `${planned} pour un stage de ${fmtHours(internMax)} : un stagiaire ne fait pas d'heures supplémentaires`,
    });
  if (hourLimits && !intern && cm !== null && cm > 0 && cm < 35 * 60 && total > cm) {
    const extra = total - cm;
    if (total >= 35 * 60)
      out.push({
        employeeId,
        date: null,
        level: "danger",
        message: `${planned} pour un temps partiel de ${fmtHours(cm)} : un temps partiel ne peut pas atteindre 35 h (L3123-9)`,
        rule: "heures_complementaires",
      });
    else if (extra * 3 > cm)
      out.push({
        employeeId,
        date: null,
        level: "danger",
        message: `${fmtHours(extra)} complémentaires pour ${fmtHours(cm)} au contrat : plus du tiers, au-delà de toute limite (L3123-28)`,
        rule: "heures_complementaires",
      });
    else if (extra * 10 > cm)
      out.push({
        employeeId,
        date: null,
        level: "warning",
        message: `${fmtHours(extra)} complémentaires pour ${fmtHours(cm)} au contrat : plus du dixième, payées 25 % de plus et seulement si le contrat le prévoit`,
        rule: "heures_complementaires",
      });
  }
  return out;
}

/** Titre de travail expiré ou inconnu le jour du service. */
function titreDeTravail({ employeeId, opts, inWeek }: SemaineControlee): ComplianceAlert[] {
  const out: ComplianceAlert[] = [];
  // Audit RH v0.631 (P1-2) : titre de travail expiré ou inconnu le jour du shift (L8251-1).
  if (opts.workPermitExpiry !== undefined && opts.workPermitExpiry !== null) {
    const exp = opts.workPermitExpiry;
    const first = inWeek.find((x) => !exp || x.s.date > exp);
    if (first)
      out.push({
        employeeId,
        date: first.s.date,
        level: "danger",
        // Sans la date (donnée réservée aux rôles « sensibles », ADR-095) : la fiche la montre à qui peut la voir.
        message: exp
          ? `Titre de travail plus valable le ${shortDate(first.s.date)} : pas de travail possible sans titre valide (L8251-1)`
          : "Titre de travail pas encore reçu : vérifiez-le avant de le faire travailler (L8251-1)",
        rule: "titre_travail",
      });
  }
  return out;
}

/** Amplitude de la journée. */
function amplitudes({ employeeId, minorOn, days, employed, inWeek }: SemaineControlee): ComplianceAlert[] {
  const out: ComplianceAlert[] = [];
  // Audit RH v0.631 : amplitude (début du premier service → fin du dernier) au-delà de 13 h dans la journée ; moins avant
  // 18 ans, dont le repos est plus long (C02-267).
  for (const d of days) {
    const day = inWeek.filter((x) => x.s.date === d);
    if (day.length < 2 || !employed) continue;
    const amp = Math.max(...day.map((x) => x.end)) - Math.min(...day.map((x) => x.start));
    const young = minorOn(d);
    const rest = young?.dailyRest ?? HCR_DAILY_REST_MIN;
    if (amp > dayAmplitudeMax(rest))
      out.push({
        employeeId,
        date: d,
        level: "warning",
        message: `Amplitude de ${fmtHours(amp)} le ${shortDate(d)} : ${dayAmplitudeMax(rest) / 60} h au plus pour garder ${rest / 60} h de repos${young ? " (mineur, C. trav. L3164-1)" : ""}`,
        ...(young ? {} : { rule: "amplitude" as const }),
      });
  }
  return out;
}

/** Services posés un jour d'absence. */
function malgreAbsence({ employeeId, absences, days, mine }: SemaineControlee): ComplianceAlert[] {
  const out: ComplianceAlert[] = [];
  // Audit RH v0.631 : absence d'une demi-journée et shift le même jour, à vérifier (pas de chevauchement connu des heures).
  const ownAbsences = absences.filter((x) => x.employeeId === employeeId && days.includes(x.date));
  const allDay = new Set(days.filter((d) => absentAllDay(ownAbsences.filter((x) => x.date === d).map((x) => x.part))));
  for (const a of ownAbsences.filter((x) => !allDay.has(x.date)))
    if (mine.some((x) => x.date === a.date))
      out.push({
        employeeId,
        date: a.date,
        level: "warning",
        message: `Shift le ${shortDate(a.date)} et ${absenceLabel(a.kind).toLowerCase()} (${a.part === "matin" ? "matin" : "après-midi"}) : vérifiez que les horaires ne se recouvrent pas`,
      });
  for (const a of ownAbsences.filter((x) => allDay.has(x.date))) {
    if (mine.some((x) => x.date === a.date))
      out.push({
        employeeId,
        date: a.date,
        level: "danger",
        message: `Shift planifié le ${shortDate(a.date)} malgré : ${absenceLabel(a.kind)}`,
      });
  }
  return out;
}

/**
 * Contrôles d'une semaine pour un salarié. `shifts` peut inclure la veille (dimanche précédent) et le lundi suivant pour le repos de 11 h.
 */
export function checkEmployeeWeek(
  employeeId: string,
  team: string,
  monday: string,
  shifts: PlannedShift[],
  absences: PlannedAbsence[],
  opts: WeekCheckOptions = {},
): ComplianceAlert[] {
  // L'âge se lit le jour du service : à partir de son anniversaire, les règles changent en pleine semaine (C02-149).
  /** Durée et repos de la semaine entière : l'âge du lundi, le plus protecteur. */
  const minor = minorRules(opts.birthDate, monday);
  // Majeur le lundi, il le reste : son âge n'est pas recalculé à chaque service (vitesse, C10-140).
  const minorOn = (day: string) => minor && minorRules(opts.birthDate, day);
  const days = weekDates(monday);
  // Un dirigeant non salarié n'a ni durée maximale ni repos imposés ; un cadre au forfait en jours garde ses repos, sans
  // limite d'heures (L3121-62). Ils recevaient les alertes d'un salarié aux heures (C02-211).
  const intern = opts.regime === "stage",
    hourLimits = intern || (opts.regime ?? "heures") === "heures",
    employed = opts.regime !== "dirigeant";
  const nextMonday = addDays(monday, 7);
  const mine = shifts.filter((s) => s.employeeId === employeeId);
  const weekStart = Date.parse(`${monday}T00:00:00Z`);
  const own = mine
    .filter((s) => !opts.idle?.has(s.id))
    .map((s) => {
      const sp = span(s);
      const base = (Date.parse(`${s.date}T00:00:00Z`) - weekStart) / 60_000;
      return { s, start: base + sp.start, end: base + sp.end };
    })
    .sort((a, b) => a.start - b.start);
  const inWeek = own.filter((x) => days.includes(x.s.date));
  const total = inWeek.reduce((n, x) => n + workedMinutes(x.s), 0);
  // Changement d'heure du dimanche : un repos qui le traverse dure une heure de moins fin mars, une de plus fin octobre,
  // comme à la fin de mois. Compté à la montre, 11 h fin mars passaient pour bonnes, et valaient 10 h (C02-298).
  const spring = days[6]!.slice(5, 7) === "03";
  const change = isDstWeekendDay(days[6]!) ? 6 * 1440 + (spring ? 120 : 180) : null;
  const restMinutes = (from: number, to: number) =>
    to - from + (change !== null && from <= change && to > change ? (spring ? -60 : 60) : 0);
  const planned = `${fmtHours(total)} planifiées${new Set(inWeek.map((x) => x.s.establishmentId)).size > 1 ? " (tous restaurants compris)" : ""}`;
  const semaine: SemaineControlee = {
    employeeId,
    team,
    monday,
    absences,
    opts,
    minor,
    minorOn,
    days,
    intern,
    hourLimits,
    employed,
    nextMonday,
    mine,
    own,
    inWeek,
    total,
    restMinutes,
    planned,
  };
  const out = [
    ...dureesMax(semaine),
    ...reposQuotidien(semaine),
    ...reposHebdo(semaine),
    ...coupuresTempsPartiel(semaine),
    ...horsDisponibilites(semaine),
    ...heuresAuContrat(semaine),
    ...titreDeTravail(semaine),
    ...amplitudes(semaine),
    ...malgreAbsence(semaine),
  ];
  if (employed)
    out.push(
      ...legalChecks(
        employeeId,
        inWeek.map((x) => x.s),
        total,
        days,
        minor,
        minorOn,
        hourLimits ? (opts.previousWeeksMinutes ?? null) : null,
      ),
    );
  return out;
}

/* ── Contrôles légaux complémentaires (RH-001, v0.411) ─────────────────────
 * Alertes d'aide seulement, jamais de blocage (règle du porteur : il planifie librement).
 * Sources vérifiées le 13/12/2026 : service-public.gouv.fr F2216 (jeunes de moins de 18 ans), code.travail.gouv.fr
 * (L3121-16 pause, R3163-2 nuit des mineurs en HCR, L3133-6 1er mai), convention HCR (avenant n° 19 art. 4 : 46 h
 * en moyenne sur 12 semaines ; art. 12 : nuit de 22 h à 7 h, travailleur de nuit, 44 h en moyenne sur 12 semaines). */

export interface WeekCheckOptions {
  /**
   * Services laissés au planning d'un salarié absent (C02-057) : signalés « malgré l'absence », mais ce ne sont pas des
   * heures de travail. Ils n'entrent ni dans les durées maximales, ni dans les repos.
   */
  idle?: ReadonlySet<string>;
  /** Nom des autres restaurants où il est prévu (tour 244) : une alerte à cheval sur deux lieux les nomme. */
  places?: ReadonlyMap<string, string>;
  /** Dirigeant non salarié ou forfait en jours : pas les mêmes limites (C02-211) ; absent = salarié aux heures. */
  regime?: "heures" | "jours" | "dirigeant" | "stage";
  /** Date de naissance du salarié (fiche) : contrôles des moins de 18 ans. */
  birthDate?: string | null;
  /** Minutes planifiées des 11 semaines précédentes (moyenne sur 12 semaines) ; null = non chargé. */
  previousWeeksMinutes?: number[] | null;
  /** Contrat à temps partiel (moins de 35 h par semaine) : contrôle des coupures (A-13). */
  partTime?: boolean;
  /** Durée hebdomadaire du contrat en minutes (audit RH v0.631) : plafond des heures complémentaires d'un temps partiel. */
  contractMinutes?: number | null;
  /**
   * Titre de travail (audit RH v0.631) : null = pas de titre demandé (Français, UE…) ; sinon la date de fin de validité
   * la plus lointaine, ou "" si un titre est attendu mais aucune date n'est connue.
   */
  workPermitExpiry?: string | null;
  /** Disponibilités déclarées, lundi = 1 (A-15) : rappel quand un shift tombe sur un jour indisponible ou hors créneau. */
  availability?: {
    weekday: number;
    status: string;
    fromTime: string | null;
    toTime: string | null;
    note?: string | null;
  }[];
}
interface MinorRules {
  label: string;
  dailyMax: number;
  weeklyMax: number;
  dailyRest: number;
  nightStart: number;
  nightEnd: number;
  ref: string;
}
const MINOR_16_17: MinorRules = {
  label: "16-17 ans",
  dailyMax: 8 * 60,
  weeklyMax: 35 * 60,
  dailyRest: 12 * 60,
  nightStart: 22 * 60,
  nightEnd: 6 * 60,
  ref: "C. trav. L3162-1",
};
const MINOR_UNDER_16: MinorRules = {
  label: "moins de 16 ans",
  dailyMax: 7 * 60,
  weeklyMax: 35 * 60,
  dailyRest: 14 * 60,
  nightStart: 20 * 60,
  nightEnd: 6 * 60,
  ref: "C. trav. L3162-1",
};
/** Pause : 20 min dès que 6 h sont atteintes (L3121-16, audit ChatGPT PEO-06) ; 30 min au-delà de 4 h 30 pour un mineur (L3162-3). */
export const PAUSE_AFTER_MIN = 6 * 60,
  PAUSE_MIN = 20,
  MINOR_PAUSE_AFTER_MIN = 4 * 60 + 30,
  MINOR_PAUSE_MIN = 30;
/** Nuit HCR 22 h – 7 h ; travailleur de nuit = au moins 3 h de nuit, au moins 2 fois dans la semaine. */
export const HCR_NIGHT_START = 22 * 60,
  HCR_NIGHT_END = 7 * 60;
/** Moyenne HCR sur 12 semaines consécutives. */
export const HCR_12_WEEKS_AVG_MIN = 46 * 60,
  HCR_NIGHT_12_WEEKS_AVG_MIN = 44 * 60;

/** Âge révolu à une date (dates ISO). */
export function ageOn(birthDate: string, iso: string): number {
  const [by, bm, bd] = birthDate.slice(0, 10).split("-").map(Number) as [number, number, number];
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number) as [number, number, number];
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

/** Règles d'un salarié de moins de 18 ans ce jour-là ; null pour un majeur ou sans date de naissance. */
export function minorRules(birthDate: string | null | undefined, day: string): MinorRules | null {
  const age = birthDate ? ageOn(birthDate, day) : 18;
  return age >= 18 ? null : age < 16 ? MINOR_UNDER_16 : MINOR_16_17;
}

/**
 * Deux jours de repos de suite d'un mineur (L3164-2), du lundi au dimanche. Un restaurant fermé le dimanche et le lundi donne deux
 * jours qui se suivent, mais de part et d'autre de la semaine : aucune source officielle trouvée ne tranche (cherché le
 * 27/12/2026), ce rythme est donc signalé sans être compté comme une faute (CA02-95).
 */
export function minorWeekRest(free: readonly boolean[]): "ok" | "dimanche_lundi" | "manque" {
  if (free.some((f, i) => f && free[i + 1])) return "ok";
  return free[0] && free[6] ? "dimanche_lundi" : "manque";
}

/** De la première arrivée au dernier départ : ce que le repos quotidien laisse dans 24 heures (13 h pour un adulte). */
export const dayAmplitudeMax = (dailyRest: number) => 24 * 60 - dailyRest;

/** Durées maximales et repos quotidien d'une personne à une date (minutes), moins de 18 ans compris. */
export function legalLimits(
  team: string,
  birthDate: string | null,
  day: string,
): { day: number; week: number; rest: number } {
  const young = minorRules(birthDate, day);
  return young
    ? { day: young.dailyMax, week: young.weeklyMax, rest: young.dailyRest }
    : { day: dailyMaxMinutes(team), week: HCR_WEEKLY_MAX_MIN, rest: HCR_DAILY_REST_MIN };
}

/** Minutes d'un shift tombant dans une plage horaire de nuit (début ≥ fin = plage sur deux jours). */
export function minutesInWindow(s: { startTime: string; endTime: string }, from: number, to: number): number {
  const { start, end } = span(s);
  const len = to > from ? to - from : 1440 - from + to;
  let n = 0;
  for (let k = -1; k <= 1; k++) {
    const a = k * 1440 + from,
      b = a + len;
    n += Math.max(0, Math.min(end, b) - Math.max(start, a));
  }
  return n;
}

/**
 * Services d'une même journée qui se suivent sans arrêt, réunis : 10 h – 14 h au bar puis 14 h – 18 h en salle font 8 h
 * d'affilée, avec les seules pauses notées dans les services (C02-290). `list` : début et fin comparables, dans tout ordre.
 */
export function backToBack<T extends { start: number; end: number; pause: number }>(list: readonly T[]) {
  const out: { start: number; end: number; pause: number }[] = [];
  for (const x of [...list].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && x.start <= last.end) {
      last.end = Math.max(last.end, x.end);
      last.pause += x.pause;
    } else out.push({ start: x.start, end: x.end, pause: x.pause });
  }
  return out;
}

function legalChecks(
  employeeId: string,
  week: PlannedShift[],
  total: number,
  days: string[],
  minor: MinorRules | null,
  minorOn: (day: string) => MinorRules | null,
  previous: number[] | null,
): ComplianceAlert[] {
  const out: ComplianceAlert[] = [];
  const add = (date: string | null, level: ComplianceAlert["level"], message: string) =>
    out.push({ employeeId, date, level, message });
  for (const day of days) {
    const young = minorOn(day);
    const services = week.filter((s) => s.date === day).map((s) => ({ ...span(s), pause: s.breakMinutes }));
    for (const x of backToBack(services)) {
      const length = x.end - x.start;
      if (young && length > MINOR_PAUSE_AFTER_MIN && x.pause < MINOR_PAUSE_MIN)
        add(
          day,
          "danger",
          `Shift de ${fmtHours(length)} le ${shortDate(day)} : pause de 30 min dès 4h30 pour un mineur (C. trav. L3162-3)`,
        );
      if (!young && length >= PAUSE_AFTER_MIN && x.pause < PAUSE_MIN)
        add(
          day,
          "warning",
          `Shift de ${fmtHours(length)} le ${shortDate(day)} : pause de 20 min dès 6 h (C. trav. L3121-16)`,
        );
    }
  }
  for (const s of week) {
    const young = minorOn(s.date);
    if (young) {
      const night = minutesInWindow(s, young.nightStart, young.nightEnd);
      if (night > 0) {
        // Hôtellerie-restauration : 22 h – 23 h 30 possible pour les 16-17 ans sur dérogation de l'inspection du travail (R3163-2).
        const hcrOk = young === MINOR_16_17 && minutesInWindow(s, 23 * 60 + 30, 6 * 60) === 0;
        add(
          s.date,
          hcrOk ? "warning" : "danger",
          hcrOk
            ? `Mineur après 22 h le ${shortDate(s.date)} : jusqu'à 23h30 seulement avec dérogation de l'inspection du travail (C. trav. R3163-2)`
            : `Mineur la nuit le ${shortDate(s.date)} : interdit de ${fmtHours(young.nightStart)} à ${fmtHours(young.nightEnd)} (C. trav. L3163-2)`,
        );
      }
    }
    // Les apprentis mineurs peuvent travailler un jour férié en hôtellerie-restauration, journée payée double (C02-231).
    const holiday = young && s.date.slice(5) !== "05-01" ? publicHolidayOn(s.date) : null;
    if (holiday)
      add(
        s.date,
        "warning",
        `Mineur un jour férié (${holiday}) : journée payée double pour un apprenti (HCR avenant 2 art. 11.3)`,
      );
    if (s.date.slice(5) === "05-01") add(s.date, "warning", "Travail le 1er mai : payé double (C. trav. L3133-6)");
    // Service du 30 avril fini après minuit : ses dernières heures sont faites le 1er mai (tour 168).
    const lateMayDay = s.date.slice(5) === "04-30" && s.endTime < s.startTime ? span(s).end - 24 * 60 : 0;
    if (lateMayDay > 0)
      add(
        s.date,
        "warning",
        `Service du 30 avril fini après minuit : ${fmtHours(lateMayDay)} le 1er mai, payées double (C. trav. L3133-6)`,
      );
  }
  if (minor) {
    if (total > minor.weeklyMax)
      add(null, "danger", `${fmtHours(total)} planifiées : 35 h maximum par semaine pour un mineur (${minor.ref})`);
    if (week.length) {
      const worked = new Set(week.map((s) => s.date));
      const rest = minorWeekRest(days.map((d) => !worked.has(d)));
      if (rest === "manque")
        add(null, "danger", "Mineur : 2 jours de repos consécutifs par semaine (C. trav. L3164-2)");
      if (rest === "dimanche_lundi")
        add(
          null,
          "warning",
          "Mineur : repos le dimanche et le lundi, qui se suivent d'une semaine à l'autre. La loi demande 2 jours consécutifs par semaine sans préciser ce cas (C. trav. L3164-2)",
        );
    }
  }
  const nightShifts = week.filter((s) => minutesInWindow(s, HCR_NIGHT_START, HCR_NIGHT_END) >= 180).length;
  if (!minor && nightShifts >= 2)
    add(
      null,
      "warning",
      "Travailleur de nuit (3 h entre 22 h et 7 h, 2 fois) : 44 h en moyenne sur 12 semaines et suivi médical (HCR art. 12)",
    );
  if (previous && previous.length >= 11 && total > 0) {
    const avg = Math.round((previous.slice(-11).reduce((n, m) => n + m, 0) + total) / 12);
    // Travailleur de nuit repéré cette semaine : 44 h en moyenne (HCR art. 12), sinon 46 h (audit ChatGPT JUR-14, v0.563).
    const night = !minor && nightShifts >= 2;
    if (avg > (night ? HCR_NIGHT_12_WEEKS_AVG_MIN : HCR_12_WEEKS_AVG_MIN))
      add(
        null,
        "danger",
        night
          ? `${fmtHours(avg)} en moyenne sur 12 semaines : 44 h maximum pour un travailleur de nuit (HCR art. 12)`
          : `${fmtHours(avg)} en moyenne sur 12 semaines : 46 h maximum (HCR avenant 19 art. 4)`,
      );
  }
  return out;
}

/** Taux horaire brut du contrat : taux saisi, sinon salaire mensuel / (durée hebdomadaire × 52 / 12). Null si inconnu. */
export function hourlyRate(
  c: { hourlyRateGross: string | null; monthlyGross: string | null; weeklyHours: string | null } | null,
): D | null {
  return hourlyRateWithMethod(c)?.rate ?? null;
}
export type RateMethod = "hourly" | "monthly_converted";
/**
 * Même règle que {@link hourlyRate}, avec la méthode utilisée (FIN-PAYROLL-001) : « hourly » = taux horaire brut du contrat ;
 * « monthly_converted » = salaire mensuel brut ÷ heures payées par mois (`paidMonthlyHours` : durée × 52 ÷ 12, heures au-delà de 35 h majorées HCR), sans arrondi.
 */
export function hourlyRateWithMethod(
  c: { hourlyRateGross: string | null; monthlyGross: string | null; weeklyHours: string | null } | null,
): { rate: D; method: RateMethod } | null {
  if (!c) return null;
  if (c.hourlyRateGross) return { rate: new D(c.hourlyRateGross), method: "hourly" };
  // Heures payées par mois (v0.134, FIN-PAYROLL-012) : au-delà de 35 h, heures majorées HCR comprises dans le salaire.
  const paid = c.monthlyGross && c.weeklyHours ? paidMonthlyHours(new D(c.weeklyHours).toFixed()) : null;
  if (c.monthlyGross && paid) return { rate: new D(c.monthlyGross).div(paid), method: "monthly_converted" };
  return null;
}
/** Coût brut estimé (hors charges patronales) d'un nombre de minutes. */
export const grossCost = (minutes: number, rate: D) => rate.times(minutes).div(60).toDecimalPlaces(2, D.ROUND_HALF_UP);

/** Heures réellement travaillées d'un shift validé (heures saisies, sinon prévues) ; 0 si absent ; null si non validé. */
/** Décalage (minutes) de Paris sur UTC à un instant donné (heure d'été +120, d'hiver +60). */
/** Début et fin réels (instants UTC) d'un shift daté, heure de Paris ; une fin avant le début = le lendemain (v0.632). */
export function shiftInstants(day: string, startTime: string, endTime: string): { start: Date; end: Date } {
  const { end } = span({ startTime, endTime });
  const start = parisWall(day, startTime, 0);
  return { start: new Date(start), end: new Date(parisWallEnd(day, endTime, end >= 1440 ? 1 : 0, start)) };
}
/**
 * Jours du intervalle [from, to] (AAAA-MM-JJ) où un shift peut chevaucher un changement d'heure de Paris : la veille et le
 * jour du changement (un shift finit au plus le lendemain de sa date). Ailleurs, temps écoulé = heures murales.
 */
export function dstWeekendDays(from: string, to: string): string[] {
  const out: string[] = [];
  for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++)
    for (let d = new Date(Date.UTC(y, 0, 1)); d.getUTCFullYear() === y; d = new Date(d.getTime() + 86400000)) {
      const noon = d.getTime() + 12 * 3600000;
      if (parisOffsetMin(new Date(noon)) === parisOffsetMin(new Date(noon + 86400000))) continue;
      // Changement d'heure entre ce jour et le lendemain : le lendemain est le jour du changement.
      const day = d.toISOString().slice(0, 10),
        next = new Date(d.getTime() + 86400000).toISOString().slice(0, 10);
      for (const x of [day, next]) if (x >= from && x <= to && !out.includes(x)) out.push(x);
    }
  return out;
}

export function realWorkedMinutes(s: {
  /** Date du shift (AAAA-MM-JJ) : quand elle est connue, la durée suit le temps écoulé (changement d'heure). */
  date?: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  actualStart: string | null;
  actualEnd: string | null;
  actualBreakMinutes: number | null;
  noShow: boolean;
  validatedAt: Date | null;
}): number | null {
  if (!s.validatedAt) return null;
  if (s.noShow) return 0;
  const startTime = s.actualStart ?? s.startTime,
    endTime = s.actualEnd ?? s.endTime,
    breakMinutes = s.actualBreakMinutes ?? s.breakMinutes;
  if (s.date && /^\d{4}-\d{2}-\d{2}$/.test(s.date))
    return Math.max(0, elapsedSpanMinutes(s.date, startTime, endTime) - breakMinutes);
  return workedMinutes({ startTime, endTime, breakMinutes });
}

/** Productivité : chiffre d'affaires HT par heure travaillée (null si l'un manque). */
export const productivity = (salesHt: D | null, minutes: number) =>
  salesHt && minutes > 0 ? salesHt.div(minutes).times(60).toDecimalPlaces(2, D.ROUND_HALF_UP) : null;
/** Coût en % du chiffre d'affaires HT (null si l'un manque ou CA nul). */
export const costPct = (cost: D | null, salesHt: D | null) =>
  cost && salesHt && salesHt.gt(0) ? cost.div(salesHt).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP) : null;

/** Numéro de semaine ISO 8601 d'une date AAAA-MM-JJ. */
export function isoWeekNumber(iso: string) {
  const d = new Date(`${iso}T12:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return (
    1 +
    Math.round(((d.getTime() - firstThursday.getTime()) / 86_400_000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7)
  );
}

/**
 * Besoin en personnel heure par heure (audit RH R-21, v0.438) : nombre de personnes présentes sur chaque créneau d'une heure
 * de `fromHour` à `toHour` (au-delà de 24 = après minuit). Un shift compte pour une heure s'il la couvre au moins 30 min ;
 * la pause n'a pas d'heure fixe, elle n'est pas retirée. Les shifts à pourvoir sont comptés à part.
 */
export function staffByHour(
  shifts: readonly { startTime: string; endTime: string; employeeId: string | null; team: string }[],
  fromHour: number,
  toHour: number,
) {
  const out: { hour: number; count: number; open: number; teams: Record<string, number> }[] = [];
  for (let h = fromHour; h < toHour; h++) {
    const a = h * 60,
      b = a + 60;
    const slot = { hour: h, count: 0, open: 0, teams: {} as Record<string, number> };
    for (const s of shifts) {
      const { start, end } = span(s);
      if (Math.min(end, b) - Math.max(start, a) < 30) continue;
      if (!s.employeeId) {
        slot.open++;
        continue;
      }
      slot.count++;
      slot.teams[s.team] = (valeurDe(slot.teams, s.team) ?? 0) + 1;
    }
    out.push(slot);
  }
  return out;
}

/**
 * Remplaçants possibles d'un jour (audit UX du 19/12/2026, lot 2, B2) : salariés de la même équipe, ni en shift ni absents ce
 * jour-là, le moins chargé de la semaine d'abord. Une simple proposition : le responsable choisit et ajoute le shift lui-même.
 */
export function replacementCandidates(
  rows: readonly {
    employee: { id: string; firstName: string; lastName: string; team: string | null; archivedAt?: unknown };
    absences: readonly { date: string }[];
    minutes: number;
  }[],
  shifts: readonly { date: string; employeeId: string | null }[],
  date: string,
  team: string,
  limit = 3,
): { id: string; name: string; minutes: number }[] {
  const busy = new Set(shifts.filter((s) => s.date === date && s.employeeId).map((s) => s.employeeId!));
  return rows
    .filter(
      (r) =>
        r.employee.team === team &&
        !r.employee.archivedAt &&
        !busy.has(r.employee.id) &&
        !r.absences.some((a) => a.date === date),
    )
    .sort((a, b) => a.minutes - b.minutes || a.employee.firstName.localeCompare(b.employee.firstName, "fr"))
    .slice(0, limit)
    .map((r) => ({
      id: r.employee.id,
      name: `${r.employee.firstName} ${r.employee.lastName.slice(0, 1)}.`,
      minutes: r.minutes,
    }));
}

/**
 * Horaires tapés dans une case du planning (audit RH du 20/12, lot 2) : « 9h30-14h30 », « 9-14 », « 18h - 23h »,
 * « 09:30 14:30 », « 11 à 15 ». Renvoie HH:MM ou null si illisible. 24h = minuit (00:00). Début = fin refusé.
 */
export function parseTypedHours(raw: string): { startTime: string; endTime: string } | null {
  const saisie = raw.trim().toLowerCase();
  if (saisie.length > 30) return null; // aucun horaire n'est plus long (C13-030)
  const m = saisie.match(
    /^(\d{1,2})(?:\s*[h:.]\s*(\d{2})?)?\s*(?:-|–|—|à|a|\/|\s)\s*(\d{1,2})(?:\s*[h:.]\s*(\d{2})?)?\s*h?$/,
  );
  if (!m) return null;
  const one = (h: string, mm: string | undefined) => {
    const hh = Number(h),
      mi = Number(mm ?? "0");
    if (hh > 24 || mi > 59 || (hh === 24 && mi > 0)) return null;
    return `${String(hh % 24).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
  };
  const startTime = one(m[1]!, m[2]),
    endTime = one(m[3]!, m[4]);
  if (!startTime || !endTime || startTime === endTime) return null;
  return { startTime, endTime };
}

/** Ce que la fenêtre d'un shift affichait : joint à l'enregistrement, pour ne pas effacer le geste d'un collègue (C12-061). */
export type ShiftVu = Partial<{
  employeeId: string | null;
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  tag: string | null;
  note: string | null;
  color: string | null;
  meals: number;
  /** Déjà validé : un shift validé entre-temps ne se supprime ni ne se déplace sans le savoir (tour 171). */
  validated: boolean;
}>;
const CHAMPS_VUS = [
  "employeeId",
  "date",
  "startTime",
  "endTime",
  "breakMinutes",
  "tag",
  "note",
  "color",
  "meals",
  "validated",
] as const;
export const shiftVu = (s: ShiftVu): string =>
  JSON.stringify(Object.fromEntries(CHAMPS_VUS.filter((k) => s[k] !== undefined).map((k) => [k, s[k] || ""])));
/** Même empreinte pour une ligne d'émargement, qui n'affiche que les horaires prévus. */
export const plannedVu = (p: { start: string; end: string; breakMinutes: number }): string =>
  shiftVu({ startTime: p.start, endTime: p.end, breakMinutes: p.breakMinutes });
type ShiftLu = Required<Omit<ShiftVu, "validated">> & Pick<ShiftVu, "validated">;
/** Le shift enregistré est-il encore celui que la personne avait sous les yeux ? Illisible ou absent : pas de contrôle. */
export function shiftEncoreVu(vu: string | null | undefined, actuel: ShiftLu): boolean {
  if (!vu) return true;
  let lu: unknown;
  try {
    lu = JSON.parse(vu);
  } catch {
    return true;
  }
  if (!lu || typeof lu !== "object") return true;
  const champs = lu as Record<string, unknown>;
  // `validated` ne compte que si l'appelant le donne : une validation renvoyée après une coupure reste acceptée.
  return CHAMPS_VUS.every((k) => champs[k] === undefined || actuel[k] === undefined || champs[k] === (actuel[k] || ""));
}

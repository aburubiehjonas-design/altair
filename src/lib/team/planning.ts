/**
 * Règles de planning (pures, testées) : durées, semaines, contrôles HCR.
 * Les heures sont manipulées en minutes entières ; les montants (coût estimé) en décimal.
 * Repères HCR (IDCC 1979, avenant n° 2 du 5 février 2007, art. 21) : 48 h maximum sur une semaine,
 * 11 h par jour en cuisine et 11 h 30 pour le reste du personnel, 11 h de repos consécutives entre deux journées,
 * deux jours de repos par semaine. Ce sont des alertes d'aide : la décision reste à l'employeur.
 */
import { D } from "@/lib/finance";
import { paidMonthlyHours } from "./salary";

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Début et fin en minutes depuis minuit du jour du shift ; fin ≤ début = lendemain. */
export function span(s: { startTime: string; endTime: string }) {
  const a = toMinutes(s.startTime);
  let b = toMinutes(s.endTime);
  if (b <= a) b += 1440;
  return { start: a, end: b };
}
export const workedMinutes = (s: { startTime: string; endTime: string; breakMinutes: number }) => {
  const { start, end } = span(s);
  return Math.max(0, end - start - s.breakMinutes);
};
export const fmtHours = (min: number) => {
  const sign = min < 0 ? "−" : "";
  const m = Math.abs(min);
  return `${sign}${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, "0") : ""}`;
};

const dayMs = 86_400_000;
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * dayMs).toISOString().slice(0, 10);
/** Lundi de la semaine de `iso`. */
export const mondayOf = (iso: string) => {
  const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return addDays(iso, -((dow + 6) % 7));
};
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
export const shiftColor = (s: { color?: string | null; team: string }) => SHIFT_COLORS.find((c) => c.key === (isShiftColor(s.color) ? s.color : teamColor(s.team)))!;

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
] as const;
export type AbsenceKind = (typeof ABSENCE_KINDS)[number]["code"];
export const absenceLabel = (k: string) => ABSENCE_KINDS.find((a) => a.code === k)?.label ?? k;
export const absenceShort = (k: string) => ABSENCE_KINDS.find((a) => a.code === k)?.short ?? k;
export const ABSENCE_PARTS = [{ code: "journee", label: "Toute la journée" }, { code: "matin", label: "Matin" }, { code: "apres_midi", label: "Après-midi" }] as const;

export const HCR_WEEKLY_MAX_MIN = 48 * 60;
export const HCR_DAILY_REST_MIN = 11 * 60;
export const dailyMaxMinutes = (team: string) => (/cuisine|kitchen|plonge/i.test(team) ? 11 * 60 : 11 * 60 + 30);

export interface PlannedShift { id: string; employeeId: string | null; team: string; date: string; startTime: string; endTime: string; breakMinutes: number }
/** Limite entre absence du matin et de l'après-midi, en minutes depuis minuit (13 h). */
export const HALF_DAY_SPLIT_MIN = 13 * 60;
export interface PlannedAbsence { employeeId: string; date: string; kind: string; part: string }
export interface ComplianceAlert { employeeId: string; date: string | null; level: "danger" | "warning"; message: string }

/**
 * Contrôles d'une semaine pour un salarié. `shifts` peut inclure la veille (dimanche précédent) pour le repos de 11 h.
 */
export function checkEmployeeWeek(employeeId: string, team: string, monday: string, shifts: PlannedShift[], absences: PlannedAbsence[],
  opts: { birthDate?: string | null; previousWeeksMinutes?: readonly (number | null)[] } = {}): ComplianceAlert[] {
  const out: ComplianceAlert[] = [];
  const days = weekDates(monday);
  const own = shifts.filter((s) => s.employeeId === employeeId)
    .map((s) => { const sp = span(s); const base = (Date.parse(`${s.date}T00:00:00Z`) - Date.parse(`${monday}T00:00:00Z`)) / 60_000; return { s, start: base + sp.start, end: base + sp.end }; })
    .sort((a, b) => a.start - b.start);
  const inWeek = own.filter((x) => days.includes(x.s.date));
  const total = inWeek.reduce((n, x) => n + workedMinutes(x.s), 0);
  if (total > HCR_WEEKLY_MAX_MIN) out.push({ employeeId, date: null, level: "danger", message: `${fmtHours(total)} planifiées : 48 h maximum par semaine` });
  const max = dailyMaxMinutes(team);
  for (const d of days) {
    const m = inWeek.filter((x) => x.s.date === d).reduce((n, x) => n + workedMinutes(x.s), 0);
    if (m > max) out.push({ employeeId, date: d, level: "danger", message: `${fmtHours(m)} le ${shortDate(d)} : ${fmtHours(max)} maximum par jour` });
  }
  for (let i = 1; i < own.length; i++) {
    const prev = own[i - 1]!, cur = own[i]!;
    if (!days.includes(cur.s.date)) continue;
    if (cur.start < prev.end) { out.push({ employeeId, date: cur.s.date, level: "danger", message: `Deux shifts se chevauchent le ${shortDate(cur.s.date)}` }); continue; }
    // Repos quotidien : entre deux journées de travail (pas entre les deux services d'une coupure).
    if (cur.s.date !== prev.s.date && cur.start - prev.end < HCR_DAILY_REST_MIN)
      out.push({ employeeId, date: cur.s.date, level: "danger", message: `Repos de ${fmtHours(cur.start - prev.end)} avant le ${shortDate(cur.s.date)} : 11 h minimum` });
  }
  if (inWeek.length) {
    const worked = new Set(inWeek.map((x) => x.s.date));
    if (7 - worked.size < 2) out.push({ employeeId, date: null, level: "warning", message: `${7 - worked.size} jour de repos dans la semaine : 2 prévus par la convention HCR` });
  }
  for (const a of absences.filter((x) => x.employeeId === employeeId && x.part === "journee" && days.includes(x.date))) {
    if (inWeek.some((x) => x.s.date === a.date)) out.push({ employeeId, date: a.date, level: "danger", message: `Shift planifié le ${shortDate(a.date)} malgré : ${absenceLabel(a.kind)}` });
  }
  // Demi-journée : matin avant 13 h, après-midi à partir de 13 h (convention ALTAIR). Un shift qui la recouvre, y compris
  // la partie d'un shift de la veille qui passe minuit, est en conflit.
  for (const a of absences.filter((x) => x.employeeId === employeeId && x.part !== "journee" && days.includes(x.date))) {
    const base = (Date.parse(`${a.date}T00:00:00Z`) - Date.parse(`${monday}T00:00:00Z`)) / 60_000;
    const [from, to] = a.part === "matin" ? [base, base + HALF_DAY_SPLIT_MIN] : [base + HALF_DAY_SPLIT_MIN, base + 1440];
    if (own.some((x) => x.start < to && x.end > from))
      out.push({ employeeId, date: a.date, level: "danger", message: `Shift planifié le ${shortDate(a.date)} ${a.part === "matin" ? "au matin" : "l'après-midi"} malgré : ${absenceLabel(a.kind)}` });
  }
  out.push(...extraChecks(employeeId, monday, own, inWeek, total, opts));
  return out;
}

/* ── Contrôles complémentaires (REG-010) : chaque règle cite sa source et reste « à valider » ───────────────────── */

const VALIDATE = "à valider avec votre expert-comptable";
const easter = (y: number) => {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};
/** Jours fériés légaux en métropole (C. trav. L3133-1), hors jours propres à l'Alsace-Moselle et aux outre-mer. */
export function frenchHolidays(year: number): Map<string, string> {
  const e = easter(year);
  return new Map([
    [`${year}-01-01`, "Jour de l'an"], [addDays(e, 1), "Lundi de Pâques"], [`${year}-05-01`, "1er mai"], [`${year}-05-08`, "8 mai"], [addDays(e, 39), "Ascension"],
    [addDays(e, 50), "Lundi de Pentecôte"], [`${year}-07-14`, "14 juillet"], [`${year}-08-15`, "Assomption"], [`${year}-11-01`, "Toussaint"], [`${year}-11-11`, "11 novembre"], [`${year}-12-25`, "Noël"],
  ]);
}
const ageOn = (birth: string, date: string) => Number(date.slice(0, 4)) - Number(birth.slice(0, 4)) - (date.slice(5) < birth.slice(5) ? 1 : 0);
/** Minutes d'un intervalle [start, end[ (minutes depuis le lundi 0 h) comprises dans les plages [from, to[ de chaque jour. */
const overlapDaily = (start: number, end: number, from: number, to: number) => {
  let n = 0;
  for (let d = Math.floor(start / 1440) - 1; d <= Math.floor(end / 1440) + 1; d++) {
    const a = d * 1440 + from, b = d * 1440 + (to > from ? to : to + 1440);
    n += Math.max(0, Math.min(end, b) - Math.max(start, a));
  }
  return n;
};

function extraChecks(employeeId: string, monday: string, own: { s: PlannedShift; start: number; end: number }[], inWeek: { s: PlannedShift; start: number; end: number }[], total: number,
  opts: { birthDate?: string | null; previousWeeksMinutes?: readonly (number | null)[] }): ComplianceAlert[] {
  const out: ComplianceAlert[] = [];
  // Âge au jour de chaque shift (pas au lundi) : un salarié qui a 18 ans en cours de semaine n'est plus mineur dès ce jour-là.
  const age = (date: string) => (opts.birthDate ? ageOn(opts.birthDate, date) : null);
  const isMinor = (date: string) => { const a = age(date); return a !== null && a < 18; };
  // Pause : 20 min dès que le travail atteint 6 h (L3121-16) ; jeune travailleur : 30 min au-delà de 4 h 30 (L3162-3). Temps travaillé, pause déduite.
  // Deux shifts du même jour séparés de moins que la pause due forment une seule période de travail. La pause doit être prise
  // d'un seul tenant : on retient la plus longue interruption (pause d'un shift ou écart entre deux shifts), jamais une somme.
  const periods: { s: PlannedShift; worked: number; pause: number; end: number }[] = [];
  for (const x of [...inWeek].sort((a, b) => a.start - b.start)) {
    const last = periods.at(-1);
    const pauseMin = isMinor(x.s.date) ? 30 : 20;
    if (last && last.s.date === x.s.date && x.start - last.end >= 0 && x.start - last.end < pauseMin) {
      last.worked += workedMinutes(x.s); last.pause = Math.max(last.pause, x.s.breakMinutes, x.start - last.end); last.end = x.end;
    } else periods.push({ s: x.s, worked: workedMinutes(x.s), pause: x.s.breakMinutes, end: x.end });
  }
  for (const x of periods) {
    const minor = isMinor(x.s.date), worked = x.worked;
    const needs = minor ? worked > 270 : worked >= 360, pauseMin = minor ? 30 : 20;
    if (needs && x.pause < pauseMin) out.push({ employeeId, date: x.s.date, level: "warning",
      message: `Pause de ${pauseMin} min prévue ${minor ? "au-delà de 4 h 30" : "dès 6 h"} de travail le ${shortDate(x.s.date)} (${minor ? "art. L3162-3" : "art. L3121-16"}, ${VALIDATE})` });
  }
  const minorShifts = inWeek.filter((x) => isMinor(x.s.date));
  if (minorShifts.length) {
    // Jeunes travailleurs (L3162-1, L3163-2, L3164-1) : 8 h par jour, 35 h par semaine, nuit interdite, repos de 12 h (14 h avant 16 ans).
    for (const d of [...new Set(minorShifts.map((x) => x.s.date))]) {
      const m = inWeek.filter((x) => x.s.date === d).reduce((n, x) => n + workedMinutes(x.s), 0);
      if (m > 8 * 60) out.push({ employeeId, date: d, level: "danger", message: `Salarié de ${age(d)} ans : ${fmtHours(m)} le ${shortDate(d)}, 8 h maximum par jour (art. L3162-1, ${VALIDATE})` });
    }
    // 35 h par semaine : quand le salarié est mineur toute la semaine ; sinon, heures des jours où il l'est encore.
    const minorTotal = minorShifts.reduce((n, x) => n + workedMinutes(x.s), 0);
    const sundayAge = age(addDays(monday, 6))!;
    const weekMinutes = sundayAge < 18 ? total : minorTotal;
    if (weekMinutes > 35 * 60) out.push({ employeeId, date: null, level: "danger", message: `Salarié de ${age(monday)} ans : ${fmtHours(weekMinutes)} planifiées, 35 h maximum par semaine (art. L3162-1, ${VALIDATE})` });
    for (const x of minorShifts) {
      const a = age(x.s.date)!;
      const [from, to] = a < 16 ? [20 * 60, 6 * 60] : [22 * 60, 6 * 60];
      if (overlapDaily(x.start, x.end, from, to) > 0) out.push({ employeeId, date: x.s.date, level: "danger",
        message: `Salarié de ${a} ans planifié la nuit le ${shortDate(x.s.date)} (interdit entre ${a < 16 ? "20 h" : "22 h"} et 6 h, art. L3163-2 ; dérogation possible jusqu'à 23 h 30 dans la restauration pour les 16-18 ans, ${VALIDATE})` });
    }
    // Repos quotidien : y compris entre le dimanche précédent et le lundi.
    for (let i = 1; i < own.length; i++) {
      const prev = own[i - 1]!, cur = own[i]!;
      if (!inWeek.includes(cur) || !isMinor(cur.s.date)) continue;
      const a = age(cur.s.date)!, rest = a < 16 ? 14 * 60 : 12 * 60;
      if (cur.s.date !== prev.s.date && cur.start - prev.end >= 0 && cur.start - prev.end < rest)
        out.push({ employeeId, date: cur.s.date, level: "danger", message: `Salarié de ${a} ans : repos de ${fmtHours(cur.start - prev.end)} avant le ${shortDate(cur.s.date)}, ${fmtHours(rest)} minimum (art. L3164-1, ${VALIDATE})` });
    }
  }
  // Travail de nuit (adulte) : statut de travailleur de nuit dès 3 h entre 22 h et 7 h au moins deux fois dans la semaine (L3122-5, convention HCR).
  // La pause est déduite du temps de nuit au prorata de la part de nuit du shift (son horaire n'étant pas connu).
  const nights = inWeek.filter((x) => !isMinor(x.s.date)).map((x) => { const o = overlapDaily(x.start, x.end, 22 * 60, 7 * 60); return { x, n: x.end > x.start ? o - Math.round(x.s.breakMinutes * o / (x.end - x.start)) : o }; }).filter((v) => v.n >= 3 * 60);
  if (nights.length >= 2) out.push({ employeeId, date: null, level: "warning",
    message: `${nights.length} shifts avec 3 h ou plus entre 22 h et 7 h cette semaine (${nights.map((v) => shortDate(v.x.s.date)).join(", ")}) : travail de nuit, contreparties prévues par la convention HCR (art. L3122-5 et suivants, ${VALIDATE})` });
  // Moyenne sur 12 semaines consécutives : 46 h au plus dans la convention HCR (avenant n° 2 du 5 février 2007).
  // Une semaine sans aucun planning dans l'organisation est inconnue (null), pas « 0 h » : pas de moyenne calculée sur des trous.
  if (opts.previousWeeksMinutes && opts.previousWeeksMinutes.length >= 11 && opts.previousWeeksMinutes.slice(-11).every((m) => m !== null)) {
    const twelve = [...(opts.previousWeeksMinutes.slice(-11) as number[]), total];
    const avg = twelve.reduce((a, b) => a + b, 0) / 12;
    if (avg > 46 * 60) out.push({ employeeId, date: null, level: "danger", message: `Moyenne de ${fmtHours(Math.round(avg))} par semaine sur 12 semaines : 46 h au plus (convention HCR, avenant n° 2, ${VALIDATE})` });
  }
  // Jours fériés : 1er mai chômé et payé, travaillé seulement si l'activité ne peut s'interrompre, payé double (L3133-4 à L3133-6).
  // Un shift qui passe minuit touche aussi le jour suivant (ex. 30 avril 20 h – 1 h : une heure le 1er mai).
  const touched = new Set(inWeek.flatMap((x) => { const base = Date.parse(`${monday}T00:00:00Z`) / 60_000; const out: string[] = [];
    for (let d = Math.floor(x.start / 1440); d * 1440 < x.end; d++) out.push(new Date((base + d * 1440) * 60_000).toISOString().slice(0, 10));
    return out; }));
  const years = new Set([...touched].map((d) => Number(d.slice(0, 4))));
  const holidays = new Map([...years].flatMap((y) => [...frenchHolidays(y)]));
  for (const d of [...touched].sort()) {
    const h = holidays.get(d);
    if (!h) continue;
    out.push({ employeeId, date: d, level: "warning", message: h === "1er mai"
      ? `1er mai le ${shortDate(d)} : jour férié chômé et payé ; s'il est travaillé, salaire doublé (art. L3133-6, ${VALIDATE})`
      : `${h} le ${shortDate(d)} : jour férié, compensation prévue par la convention HCR (${VALIDATE})` });
  }
  return out;
}

/** Taux horaire brut du contrat : taux saisi, sinon salaire mensuel / (durée hebdomadaire × 52 / 12). Null si inconnu. */
export function hourlyRate(c: { hourlyRateGross: string | null; monthlyGross: string | null; weeklyHours: string | null } | null): D | null {
  return hourlyRateWithMethod(c)?.rate ?? null;
}
export type RateMethod = "hourly" | "monthly_converted";
/**
 * Même règle que {@link hourlyRate}, avec la méthode utilisée (FIN-PAYROLL-001) : « hourly » = taux horaire brut du contrat ;
 * « monthly_converted » = salaire mensuel brut ÷ heures payées par mois (`paidMonthlyHours` : durée × 52 ÷ 12, heures au-delà de 35 h majorées HCR), sans arrondi.
 */
export function hourlyRateWithMethod(c: { hourlyRateGross: string | null; monthlyGross: string | null; weeklyHours: string | null } | null): { rate: D; method: RateMethod } | null {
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
export function realWorkedMinutes(s: { startTime: string; endTime: string; breakMinutes: number; actualStart: string | null; actualEnd: string | null; actualBreakMinutes: number | null; noShow: boolean; validatedAt: Date | null }): number | null {
  if (!s.validatedAt) return null;
  if (s.noShow) return 0;
  return workedMinutes({ startTime: s.actualStart ?? s.startTime, endTime: s.actualEnd ?? s.endTime, breakMinutes: s.actualBreakMinutes ?? s.breakMinutes });
}

/** Productivité : chiffre d'affaires HT par heure travaillée (null si l'un manque). */
export const productivity = (salesHt: D | null, minutes: number) => (salesHt && minutes > 0 ? salesHt.div(minutes).times(60).toDecimalPlaces(2, D.ROUND_HALF_UP) : null);
/** Coût en % du chiffre d'affaires HT (null si l'un manque ou CA nul). */
export const costPct = (cost: D | null, salesHt: D | null) => (cost && salesHt && salesHt.gt(0) ? cost.div(salesHt).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP) : null);

/** Numéro de semaine ISO 8601 d'une date AAAA-MM-JJ. */
export function isoWeekNumber(iso: string) {
  const d = new Date(`${iso}T12:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d.getTime() - firstThursday.getTime()) / 86_400_000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
}

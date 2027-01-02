/**
 * Alerte « mon planning a changé » (v0.395) : lignes d'une semaine pour UN salarié (jour : horaires ou absence), et jours
 * qui diffèrent entre deux versions. Fonctions pures, partagées par l'envoi (publication, planificateur) et l'appli salarié.
 */
import { absenceLabel, addDays, weekDates } from "./planning";

export interface NoticeLine {
  date: string;
  /** Vide : jour qui n'a plus rien, gardé pour dire ce qu'il y avait avant. */
  text: string;
  /** Dernière version lue avant le changement ; vide = rien de prévu. */
  avant?: string;
}

const PART: Record<string, string> = { matin: " (matin)", apres_midi: " (après-midi)" };
const hhmm = (t: string) => t.slice(0, 5);

/** Lignes de la semaine, un jour par ligne (jours sans rien omis), dans l'ordre des horaires. */
export function weekLines(
  monday: string,
  shifts: { date: string; startTime: string; endTime: string; breakMinutes: number }[],
  absences: { date: string; kind: string; part: string }[],
): NoticeLine[] {
  return weekDates(monday).flatMap((d) => {
    const parts = [
      ...shifts
        .filter((x) => x.date === d)
        .sort((a, b) => (a.startTime < b.startTime ? -1 : 1))
        .map(
          (x) => `${hhmm(x.startTime)} – ${hhmm(x.endTime)}${x.breakMinutes ? ` (pause ${x.breakMinutes} min)` : ""}`,
        ),
      ...absences
        .filter((a) => a.date === d)
        .map((a) => `${absenceLabel(a.kind)}${PART[a.part] ?? ""}`)
        .sort(),
    ];
    return parts.length ? [{ date: d, text: parts.join(", ") }] : [];
  });
}

/** Jours dont le contenu diffère entre l'ancienne et la nouvelle version (ajouté, retiré ou modifié), triés. */
export function changedDays(before: readonly NoticeLine[], after: readonly NoticeLine[]): string[] {
  const a = new Map(before.map((l) => [l.date, l.text])),
    b = new Map(after.map((l) => [l.date, l.text]));
  return [...new Set([...a.keys(), ...b.keys()])].filter((d) => (a.get(d) || "") !== (b.get(d) || "")).sort();
}

/**
 * Ce que le salarié avait lu pour chaque jour annoncé (tour 243) : « avant 18:00 – 23:00 » évite de chercher ce qui a bougé. Une
 * alerte pas encore lue garde la version d'avant elle. Un jour revenu à l'horaire déjà lu n'a pas d'« avant ».
 */
export function beforeTexts(
  days: readonly string[],
  told: readonly NoticeLine[],
  now: readonly NoticeLine[],
  /** Jours de l'alerte précédente, encore non lue. */
  unread: readonly string[],
): Record<string, string> {
  return Object.fromEntries(
    days.flatMap((d) => {
      const l = told.find((x) => x.date === d);
      if (unread.includes(d) && l?.avant === undefined) return [];
      const avant = unread.includes(d) ? l!.avant! : (l?.text ?? "");
      return avant === (now.find((x) => x.date === d)?.text ?? "") ? [] : [[d, avant]];
    }),
  );
}

/** Version à garder : les lignes de la semaine, avec leur « avant », y compris un jour qui n'a plus rien. */
export function versionLines(lines: readonly NoticeLine[], avant: Readonly<Record<string, string>>): NoticeLine[] {
  const gone = Object.keys(avant).filter((d) => !lines.some((l) => l.date === d));
  return [
    ...lines.map((l) => (l.date in avant ? { ...l, avant: avant[l.date] } : l)),
    ...gone.map((date) => ({ date, text: "", avant: avant[date] })),
  ].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Absences à garder dans le planning reçu d'un restaurant qui n'est pas (ou plus) celui du salarié : celles des jours où il y
 * était rattaché, et celles que ce restaurant lui avait déjà annoncées. Sans elles, une mutation faisait passer ses congés
 * et ses repos pour des jours modifiés (tour 193).
 */
export const keptAbsences = <A extends { date: string; kind: string; part: string }>(
  absences: readonly A[],
  told: readonly NoticeLine[],
  homeHere: (date: string) => boolean,
): A[] =>
  absences.filter(
    (a) => homeHere(a.date) || told.some((l) => l.date === a.date && l.text.includes(absenceLabel(a.kind))),
  );

const DAYS = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
/** « mar. 15/12, jeu. 17/12 » pour le texte de l'alerte. */
export function daysLabel(days: readonly string[]) {
  return days
    .map((d) => `${DAYS[(new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7]} ${d.slice(8, 10)}/${d.slice(5, 7)}`)
    .join(", ");
}

/** Au-delà, l'alerte serait coupée sur l'écran verrouillé : les jours seuls. */
const HOURS_MAX_DAYS = 3;
/** L'ancien horaire aussi : deux jours au plus. */
const BEFORE_MAX_DAYS = 2;
const ONLY_HOURS = /^\d{2}:\d{2} – \d{2}:\d{2}(, \d{2}:\d{2} – \d{2}:\d{2})*$/;
const hoursOnly = (text: string) => {
  const t = text.replace(/ \(pause \d+ min\)/g, "");
  return ONLY_HOURS.test(t) ? t : null;
};

/**
 * « Premier service : lun. 28/12 (11:00 – 15:00). » dans l'alerte de planning publié, à partir d'aujourd'hui (tour 138). Publié en
 * cours de journée, un service déjà commencé n'est plus le premier à venir (C16-364) : `time` est l'heure de Paris, « 14:05 ».
 */
export function firstShiftLabel(lines: readonly NoticeLine[], today: string, time = "00:00") {
  for (const l of lines) {
    if (l.date < today) continue;
    // Une demi-journée d'absence n'efface pas le service de l'autre moitié : sauté, le lendemain passait pour le premier (tour 259).
    const slots = l.text.match(/\d{2}:\d{2} – \d{2}:\d{2}/g) ?? [];
    const next = l.date > today ? slots : slots.filter((x) => x.slice(0, 5) > time);
    if (next.length) return `Premier service : ${daysLabel([l.date])} (${next.join(", ")}).`;
  }
  return "";
}

/**
 * « mar. 15/12 (11:00 – 15:00), jeu. 17/12 (rien de prévu) » : les nouveaux horaires se lisent sans ouvrir l'appli (appli Planning,
 * tour 137). Le motif d'une absence n'est jamais écrit : l'alerte s'affiche sur l'écran verrouillé.
 */
export function changesLabel(
  days: readonly string[],
  lines: readonly NoticeLine[],
  avant: Readonly<Record<string, string>> = {},
) {
  if (days.length > HOURS_MAX_DAYS) return daysLabel(days);
  return days
    .map((d) => {
      const line = lines.find((l) => l.date === d);
      const now = line ? hoursOnly(line.text) : "rien de prévu";
      const old = days.length <= BEFORE_MAX_DAYS && avant[d] ? hoursOnly(avant[d]) : null;
      return `${daysLabel([d])}${now ? ` (${now}${old ? `, avant ${old}` : ""})` : ""}`;
    })
    .join(", ");
}

/** Délai sans nouvelle modification avant d'alerter : une série de changements = une seule alerte. */
export const NOTICE_QUIET_MINUTES = 10;

/** Aujourd'hui (ou demain, dès 18 h) : le salarié est peut-être déjà en route, on n'attend que trois minutes (tour 181). */
export const URGENT_QUIET_MINUTES = 3;
const EVENING = "18:00";
/** Jours dont un changement presse, à l'heure de Paris : aujourd'hui, et demain dès le début de soirée. */
export const urgentDays = (today: string, time: string): string[] =>
  time >= EVENING ? [today, addDays(today, 1)] : [today];

/**
 * Semaine déjà finie (tour 182) : jours dont les horaires ont été corrigés après coup. Une absence ajoutée ou retirée a sa propre
 * alerte (`tellPastAbsence`) : ces jours-là sont laissés de côté.
 */
export function correctedHours(days: readonly string[], before: readonly NoticeLine[], after: readonly NoticeLine[]) {
  const onlyShifts = (lines: readonly NoticeLine[], d: string) => {
    const l = lines.find((x) => x.date === d);
    return !l || hoursOnly(l.text) !== null;
  };
  return days.filter((d) => onlyShifts(before, d) && onlyShifts(after, d));
}

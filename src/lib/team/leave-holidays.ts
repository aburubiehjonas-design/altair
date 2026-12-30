/**
 * Jours fériés compris dans un congé payé et décomptés comme un congé (v0.889, étendu au planning en v0.898). Un férié
 * chômé n'est pas un jour de congé ; un férié travaillé par le restaurant en est un : seul le responsable le sait.
 * Fichier sans calcul décimal, lisible aussi par les formulaires du navigateur.
 */
import { publicHolidayOn } from "@/lib/forecast/calendar";
import { addDays } from "./planning";

export interface LeaveHoliday {
  date: string;
  label: string;
}

export function holidaysInLeave(
  r: { kind: string; part: string; startDate: string; endDate: string },
  unit: "ouvrables" | "ouvres",
  department: string | null,
): LeaveHoliday[] {
  if (r.kind !== "conge_paye" || r.part !== "journee") return [];
  const out: LeaveHoliday[] = [];
  // 62 jours au plus, comme une absence posée au planning ; une demande plus longue est lue jusqu'à un an.
  for (let d = r.startDate, n = 0; d <= r.endDate && n < 366; d = addDays(d, 1), n++) {
    const day = new Date(`${d}T00:00:00Z`).getUTCDay();
    // Jamais décomptés : le dimanche, et le samedi en jours ouvrés.
    if (day === 0 || (unit === "ouvres" && day === 6)) continue;
    const label = publicHolidayOn(d, department);
    if (label) out.push({ date: d, label });
  }
  return out;
}

/** « vendredi 25 décembre (Noël) est compté comme un congé… », vide sans jour férié. */
export function leaveHolidayWarning(days: readonly LeaveHoliday[]): string {
  if (!days.length) return "";
  const names = days.map(
    (h) =>
      `${new Date(`${h.date}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).replace(/ 1 /, " 1er ")} (${h.label})`,
  );
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} et ${names.at(-1)}` : names[0]!;
  return days.length > 1
    ? `${list} sont comptés comme des congés. Si le restaurant est fermé ces jours-là, posez-y plutôt « Jour férié chômé ».`
    : `${list} est compté comme un congé. Si le restaurant est fermé ce jour-là, posez plutôt « Jour férié chômé ».`;
}

/**
 * Jours décomptés pour un congé posé d'un bloc, en demi-journées entières (2 = un jour), pour l'écran du salarié. Même
 * règle que `cpDaysBetween` (vérifié par un test) : le dimanche ne compte pas, ni le samedi en jours ouvrés.
 */
export function leaveHalfDays(
  r: { part: string; startDate: string; endDate: string },
  unit: "ouvrables" | "ouvres",
): number {
  const each = r.part === "journee" ? 2 : 1;
  let total = 0;
  for (let d = r.startDate, n = 0; d <= r.endDate && n < 366; d = addDays(d, 1), n++) {
    const day = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (day !== 0 && !(unit === "ouvres" && day === 6)) total += each;
  }
  return total;
}

/** « 6 jours de congés », « 0,5 jour de congés ». */
export const leaveDaysText = (half: number): string =>
  `${Math.floor(half / 2)}${half % 2 ? ",5" : ""} jour${half >= 4 ? "s" : ""} de congés`;

/** Demande d'absence envoyée par le salarié : durée maximale, la même que celle vérifiée à l'envoi. */
export const MAX_REQUEST_DAYS = 62;

const MOIS = "janvier,février,mars,avril,mai,juin,juillet,août,septembre,octobre,novembre,décembre".split(",");
/** « début août », « début janvier 2028 » quand ce n'est pas l'année du jour. */
export const debutDe = (month: string, today: string): string =>
  `début ${MOIS[Number(month.slice(5, 7)) - 1]}${month.slice(0, 4) === today.slice(0, 4) ? "" : ` ${month.slice(0, 4)}`}`;

export type SoldeAuDepart = { half: number; text: string; waiting?: number; quand?: string };
/** Solde à comparer à une demande : celui du mois où elle commence, celui du jour sinon (tour 238). */
export function soldeAuDepart(
  startDate: string,
  now: { half: number; text: string; waiting?: number } | null,
  forecast: readonly { month: string; half: number; text: string; quand: string }[],
): SoldeAuDepart | null {
  const f = now && forecast.find((x) => x.month === startDate.slice(0, 7));
  return f ? { half: f.half, text: f.text, waiting: now.waiting, quand: f.quand } : now;
}

/**
 * À lire avant d'envoyer une demande de congés payés : trop longue, sans aucun jour décompté (un dimanche), ou au-delà du
 * solde du jour. `left` : solde après les congés déjà posés, en demi-journées, null s'il n'est pas sûr ; `waiting` : demandes de
 * congés encore sans réponse, qui prendront le même solde (tour 197). Jamais bloquant ici.
 */
export function leaveRequestAdvice(
  r: { part: string; startDate: string; endDate: string },
  unit: "ouvrables" | "ouvres",
  left: SoldeAuDepart | null,
): string | null {
  const solde = left?.quand ? `solde prévu ${left.quand}` : "solde d'aujourd'hui";
  const days = Math.round((Date.parse(r.endDate) - Date.parse(r.startDate)) / 86_400_000) + 1;
  if (days > MAX_REQUEST_DAYS) return `${MAX_REQUEST_DAYS} jours au maximum par demande : raccourcissez les dates.`;
  const half = leaveHalfDays(r, unit);
  if (!half)
    return "Ces dates ne prennent aucun jour de congé. Pour ne pas travailler ce jour-là, choisissez « Repos hebdomadaire » ou « Indisponibilité ».";
  if (left?.waiting && half <= left.half && half + left.waiting > left.half)
    return `Avec vos demandes en attente (${leaveDaysText(left.waiting)}), c'est plus que votre ${solde} (${left.text}). Vous pouvez envoyer la demande : votre responsable décide.`;
  if (left && half > left.half)
    return `C'est plus que votre ${solde}, congés déjà posés déduits (${left.text}). Vous pouvez envoyer la demande : votre responsable décide.`;
  return null;
}

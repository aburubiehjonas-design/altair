/** Rappel avant le premier service de la journée (tour 217) : quand le dire, et avec quels horaires. Module pur. */
import { jourParis } from "@/lib/format/date-heure";
import { parisHHMM } from "@/lib/team/clock";
import { addDays, shiftInstants } from "@/lib/team/planning";

const HOUR = 3_600_000;
export const REMIND_BEFORE_HOURS = 2;
/** Rappel qui tomberait avant 8 h ou après 23 h : il est dit la veille au soir. */
export const REMIND_EVE_HOUR = 19;
const MORNING = 8,
  NIGHT = 23,
  /** Trop tard dans la soirée ou trop près du service : le rappel ne sert plus. */
  EVE_UNTIL = 22,
  LATEST_MS = HOUR / 2;

type Slot = { date: string; startTime: string; endTime: string };
const startOf = (s: Slot): Date => shiftInstants(s.date, s.startTime, s.endTime).start;

/** Faut-il rappeler maintenant ce premier service ? « veille » : le soir d'avant, « jour » : deux heures avant. */
export function reminderDue(first: Slot, now: Date): "veille" | "jour" | null {
  const start = startOf(first),
    ideal = new Date(start.getTime() - REMIND_BEFORE_HOURS * HOUR);
  const hour = Number(parisHHMM(ideal).slice(0, 2)),
    nowHour = Number(parisHHMM(now).slice(0, 2));
  if (hour >= MORNING && hour < NIGHT)
    return now >= ideal && now.getTime() <= start.getTime() - LATEST_MS ? "jour" : null;
  // Service de 1 h du matin : le soir même de cette nuit ; service de 8 h : le soir de la veille.
  const evening = hour >= NIGHT ? jourParis(ideal) : addDays(jourParis(ideal), -1);
  return jourParis(now) === evening && nowHour >= REMIND_EVE_HOUR && nowHour < EVE_UNTIL && now < start
    ? "veille"
    : null;
}

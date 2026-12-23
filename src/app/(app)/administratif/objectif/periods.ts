import { MONTH_KEY } from "@/lib/administratif/objectives";
import { addDays } from "@/lib/finance";
import { isCalendarDay } from "@/lib/format/date-heure";

/** Mois demandé dans l'adresse, sinon celui par défaut. */
export const shownMonth = (v: unknown, fallback: string) =>
  typeof v === "string" && MONTH_KEY.test(v) && v >= "2015-01" && v <= "2099-12" ? v : fallback;
/** Un jour de la semaine demandée, sinon la semaine finie. */
export const shownWeek = (v: unknown, today: string) =>
  typeof v === "string" && isCalendarDay(v) && v >= "2015-01-05" && v <= "2099-12-31" ? v : addDays(today, -7);

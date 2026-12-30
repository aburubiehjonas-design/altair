/** Petits formats du planning (sortis de page.tsx, audit d'architecture ARC-03, v0.621). */
import { fmtHours } from "@/lib/team/planning";
import { isCalendarDay } from "@/lib/format/date-heure";
import { sansAccent } from "@/lib/format/sans-accent";

export const isDate = (v: unknown): v is string => typeof v === "string" && isCalendarDay(v);
/** 07:00 → 7h00, comme sur un planning papier. */
export const hm = (t: string) => `${Number(t.slice(0, 2))}h${t.slice(3, 5)}`;
/** Shift d'un autre restaurant, dans la case du jour (tiret insécable : l'horaire ne se coupe pas) ; restaurant que ce compte ne voit pas : ni lieu ni horaires. */
export const ailleursTexte = (x: { place?: string; startTime?: string; endTime?: string }) =>
  x.place && x.startTime && x.endTime ? `${x.place} ${hm(x.startTime)}\u2011${hm(x.endTime)}` : "Autre restaurant";
export const signed = (m: number) => `${m > 0 ? "+" : m < 0 ? "−" : ""}${fmtHours(Math.abs(m))}`;
/** Écart pointé / prévu : « +03mn », « -1h14 ». */
export const deltaLabel = (m: number) => {
  const a = Math.abs(m),
    s = m > 0 ? "+" : m < 0 ? "-" : "±";
  return a < 60
    ? `${s}${String(a).padStart(2, "0")}mn`
    : `${s}${Math.floor(a / 60)}h${String(a % 60).padStart(2, "0")}`;
};
export const PART: Record<string, string> = { matin: " (matin)", apres_midi: " (après-midi)", journee: "" };
export const DAY3 = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
export const norm = sansAccent;
export const fmtDay = (iso: string, withYear = false) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });

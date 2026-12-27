/**
 * Horaires montrés au public et lus par les moteurs (tour 30) : pages /restaurant et /reserver.
 *
 * Google Search Central, « Local business structured data » : ouvert 24 h sur 24 = 00:00 à 23:59 ; 00:00 à 00:00 veut dire
 * FERMÉ toute la journée. Un jour particulier = `specialOpeningHoursSpecification` avec validFrom et validThrough.
 */
import type { Slot, SpecialDay } from "@/lib/google/fiche-edit";

/** Fiche Google marquée fermée : les horaires habituels ne valent plus. */
export type ClosedStatus = "temporaire" | "definitif" | null;
export const closedStatus = (openStatus: string | null | undefined): ClosedStatus =>
  openStatus === "CLOSED_TEMPORARILY" ? "temporaire" : openStatus === "CLOSED_PERMANENTLY" ? "definitif" : null;

/** Ce que Google Maps montre aux clients. */
export const CLOSED_LABELS: Record<NonNullable<ClosedStatus>, string> = {
  temporaire: "Fermé temporairement",
  definitif: "Fermé définitivement",
};

const allDay = (s: Slot) => s.open === "00:00" && s.close === "00:00";
/** « 12 h 00 – 14 h 30 », ou « 24 h sur 24 ». */
export const slotLabel = (s: Slot) =>
  allDay(s) ? "24 h sur 24" : `${s.open.replace(":", " h ")} – ${s.close.replace(":", " h ")}`;

export const slotLd = (s: Slot) => ({
  "@type": "OpeningHoursSpecification",
  opens: s.open,
  closes: allDay(s) ? "23:59" : s.close,
});

/** Jour particulier : aucune plage = fermé. */
export interface PublicSpecialDay {
  date: string;
  slots: Slot[];
}

/** Jours d'avance montrés aux clients. */
export const SPECIAL_DAYS_AHEAD = 30;

/** Jours particuliers à venir, une ligne par date (fermé, ou toutes ses plages). */
export function upcomingSpecialDays(days: readonly SpecialDay[] | null | undefined, today: string): PublicSpecialDay[] {
  const until = new Date(Date.parse(`${today}T12:00:00Z`) + SPECIAL_DAYS_AHEAD * 86_400_000).toISOString().slice(0, 10);
  const by = new Map<string, Slot[]>();
  for (const d of days ?? []) {
    if (d.date < today || d.date > until) continue;
    const slots = by.get(d.date) ?? [];
    if (!d.closed) slots.push({ open: d.open, close: d.close });
    by.set(d.date, slots);
  }
  return [...by]
    .map(([date, slots]) => ({ date, slots: slots.sort((a, b) => a.open.localeCompare(b.open)) }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export const specialDaysLd = (days: readonly PublicSpecialDay[]) =>
  days.flatMap((d) =>
    (d.slots.length ? d.slots.map(slotLd) : [{ "@type": "OpeningHoursSpecification", opens: "00:00", closes: "00:00" }])
      // Une soirée finie après minuit reste datée du jour où elle commence.
      .map((s) => ({ ...s, validFrom: d.date, validThrough: d.date })),
  );

/**
 * Jours fermés sur Google où la page de réservation accepte encore des clients : un service actif ce jour-là, sans fermeture
 * (jour entier, ou ce service) enregistrée dans ALTAIR.
 */
export function closedButBookable(
  days: readonly PublicSpecialDay[],
  services: readonly { name: string; active: boolean; weekdays: readonly number[] }[],
  exceptions: readonly { day: string; closed: boolean; service: string | null }[],
): string[] {
  return days
    .filter((d) => {
      if (d.slots.length) return false;
      const weekday = new Date(`${d.date}T12:00:00Z`).getUTCDay() || 7;
      const shut = exceptions.filter((x) => x.day === d.date && x.closed);
      if (shut.some((x) => x.service === null)) return false;
      return services.some((s) => s.active && s.weekdays.includes(weekday) && !shut.some((x) => x.service === s.name));
    })
    .map((d) => d.date);
}

/**
 * Échanges de shift (v0.101) : règles pures. Un shift qui finit à une heure ≤ son début se termine le lendemain.
 */
import { span } from "./planning";

/** Horizon des shifts du collègue proposés en échange. */
export const SWAP_HORIZON_DAYS = 28;

/** Empreinte d'un shift (date, horaires, pause) : si elle change après la demande, l'échange ne se fait pas. */
export const shiftSnapshot = (s: { date: string; startTime: string; endTime: string; breakMinutes: number }) =>
  `${s.date}|${s.startTime.slice(0, 5)}|${s.endTime.slice(0, 5)}|${s.breakMinutes}`;

const dayIndex = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

/** Deux shifts se chevauchent-ils (dates et passages de minuit compris) ? Des shifts bout à bout ne se chevauchent pas. */
export function swapOverlap(a: { date: string; startTime: string; endTime: string }, b: { date: string; startTime: string; endTime: string }): boolean {
  const abs = (s: typeof a) => { const x = span(s), base = dayIndex(s.date) * 1440; return { start: base + x.start, end: base + x.end }; };
  const x = abs(a), y = abs(b);
  return x.start < y.end && y.start < x.end;
}

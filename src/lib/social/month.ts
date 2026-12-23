import { addDaysIso } from "@/lib/social/rules";

/** Mois demandé dans l'adresse (`?m=2026-12`), sinon celui de `today`. */
export function monthOf(asked: string | string[] | undefined, today: string): string {
  return typeof asked === "string" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(asked) ? asked : today.slice(0, 7);
}

/** Mois décalé de `n` mois : « 2026-12 » + 1 → « 2027-01 ». */
export function shiftMonth(month: string, n: number): string {
  const i = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** Jours affichés pour un mois : semaines entières, du lundi au dimanche. */
export function monthGrid(month: string): string[] {
  const first = `${month}-01`;
  const start = addDaysIso(first, -((new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7));
  const last = addDaysIso(`${shiftMonth(month, 1)}-01`, -1);
  const out: string[] = [];
  for (let d = start; d <= last || out.length % 7 !== 0; d = addDaysIso(d, 1)) out.push(d);
  return out;
}

/** « décembre 2026 ». */
export const monthName = (month: string) =>
  new Date(`${month}-15T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });

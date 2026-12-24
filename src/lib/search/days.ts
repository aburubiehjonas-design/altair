/**
 * Une date tapée dans la recherche (« 23/12 », « 23 décembre 2025 », « hier ») ouvre ce qui s'est passé ce jour-là : les
 * ventes, le planning, les pointages, les relevés. Règles pures ; les liens suivent les droits de chaque page (tour 15).
 */
import { sansAccent } from "@/lib/format/sans-accent";
import { isCalendarDay } from "@/lib/format/date-heure";
import { addDaysIso } from "@/lib/reports/period";
import { mondayOf } from "@/lib/team/planning";
import type { SearchGroup } from "@/lib/services/core/search";

const MOIS = [
  ["janvier", "janv"],
  ["fevrier", "fevr", "fev"],
  ["mars"],
  ["avril", "avr"],
  ["mai"],
  ["juin"],
  ["juillet", "juil"],
  ["aout"],
  ["septembre", "sept"],
  ["octobre", "oct"],
  ["novembre", "nov"],
  ["decembre", "dec"],
];
const PROCHES: Record<string, number> = { "avant-hier": -2, hier: -1, "aujourd'hui": 0, demain: 1, "apres-demain": 2 };
const JOUR = /^(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) /;

/** Date ISO tapée, ou null. Sans année, la plus proche d'aujourd'hui : « 28/12 » le 3 janvier, c'est l'an dernier. */
export function typedDay(raw: string, today: string): string | null {
  const q = sansAccent(raw).trim().replace(/\s+/g, " ");
  if (Object.hasOwn(PROCHES, q)) return addDaysIso(today, PROCHES[q]!);
  const text = q.replace(JOUR, "");
  if (isCalendarDay(text)) return text;
  const n = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?$/.exec(text);
  const m = n ? null : /^(\d{1,2})(?:er)? ([a-z]+)\.?(?: (\d{4}))?$/.exec(text);
  const day = (n ?? m)?.[1];
  if (!day) return null;
  // « 12.50 » ou « 12-50 » n'est pas une date : le mois est contrôlé avec le jour.
  const month = n ? Number(n[2]) : MOIS.findIndex((names) => names.includes(m![2]!)) + 1;
  const year = (n ?? m)![3];
  const iso = (y: number) => `${y}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
  if (year) {
    const d = iso(Number(year.length === 2 ? `20${year}` : year));
    return isCalendarDay(d) ? d : null;
  }
  const gap = (d: string) => Math.abs(Date.parse(d) - Date.parse(today));
  const y = Number(today.slice(0, 4));
  return (
    [y - 1, y, y + 1]
      .map(iso)
      .filter((d) => isCalendarDay(d))
      .sort((a, b) => gap(a) - gap(b))[0] ?? null
  );
}

export function dayGroup(raw: string, today: string, can: (permission: string) => boolean): SearchGroup | null {
  const d = typedDay(raw, today);
  if (!d) return null;
  const past = d <= today;
  const links = [
    {
      title: "Ventes et résultat du jour",
      detail: "Finance",
      href: `/finance/mon-argent?from=${d}&to=${d}`,
      ok: past && can("finance.view") && can("sales.view"),
    },
    {
      title: "Planning du jour",
      detail: "RH & Planning",
      href: `/planning?semaine=${mondayOf(d)}&vue=jour&jour=${d}`,
      ok: can("team.view"),
    },
    {
      title: "Pointages du jour",
      detail: "RH & Planning",
      href: `/pointeuse/emargement?d=${d}`,
      ok: past && can("clock.manage"),
    },
    {
      title: "Relevés de température du jour",
      detail: "HACCP",
      href: `/haccp/historique?from=${d}&to=${d}`,
      ok: past && can("haccp.view"),
    },
  ];
  const items = links
    .filter((l) => l.ok)
    .map(({ title, detail, href }) => ({ id: `jour:${href}`, title, detail, href }));
  const label = new Date(`${d}T12:00:00Z`)
    .toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .replace(/ 1 /, " 1er ");
  return items.length ? { key: "jour", label: label[0]!.toUpperCase() + label.slice(1), items } : null;
}

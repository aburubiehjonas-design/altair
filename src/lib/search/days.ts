/**
 * Une date tapée dans la recherche (« 23/12 », « 23 décembre 2025 », « hier ») ouvre ce qui s'est passé ce jour-là : les
 * ventes, le planning, les pointages, les relevés. Règles pures ; les liens suivent les droits de chaque page (tour 15).
 */
import { sansAccent } from "@/lib/format/sans-accent";
import { isCalendarDay } from "@/lib/format/date-heure";
import { addDaysIso } from "@/lib/reports/period";
import { mondayOf } from "@/lib/team/planning";
import { withoutPeriod } from "@/lib/search/phrase";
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

/**
 * Liens de la journée tapée. `phrase` est la recherche entière (tour 25) : « températures d'hier » montre d'abord les
 * relevés. Une phrase qui parle d'autre chose (« avis d'hier ») rend le groupe `weak` : la page citée passe devant.
 */
export function dayGroup(
  raw: string,
  today: string,
  can: (permission: string) => boolean,
  phrase: string = raw,
): SearchGroup | null {
  const d = typedDay(raw, today);
  if (!d) return null;
  const past = d <= today;
  const links = [
    {
      title: "Ventes et résultat du jour",
      detail: "Finance",
      href: `/finance/mon-argent?from=${d}&to=${d}`,
      ok: past && can("finance.view") && can("sales.view"),
      words: /\b(ventes?|vendus?|ca|chiffre|resultat|benefice|argent|recettes?|gagne)\b/,
    },
    {
      title: "Planning du jour",
      detail: "RH & Planning",
      href: `/planning?semaine=${mondayOf(d)}&vue=jour&jour=${d}`,
      ok: can("team.view"),
      words: /\b(planning|travail\w*|equipe|horaires?|shifts?|absen\w+|repos)\b/,
    },
    {
      title: "Pointages du jour",
      detail: "RH & Planning",
      href: `/pointeuse/emargement?d=${d}`,
      ok: past && can("clock.manage"),
      words: /\b(point\w+|emargement|heures?|retards?)\b/,
    },
    {
      title: "Relevés de température du jour",
      detail: "HACCP",
      href: `/haccp/historique?from=${d}&to=${d}`,
      ok: past && can("haccp.view"),
      words: /\b(temperatures?|releves?|frigos?|haccp|hygiene)\b/,
    },
  ];
  const asked = sansAccent(phrase);
  const cited = (l: (typeof links)[number]) => l.words.test(asked);
  const shown = links.filter((l) => l.ok);
  const items = [...shown.filter(cited), ...shown.filter((l) => !cited(l))].map(({ title, detail, href }) => ({
    id: `jour:${href}`,
    title,
    detail,
    href,
  }));
  const label = new Date(`${d}T12:00:00Z`)
    .toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .replace(/ 1 /, " 1er ");
  const elsewhere = !!withoutPeriod(phrase) && !shown.some(cited);
  return items.length
    ? { key: "jour", label: label[0]!.toUpperCase() + label.slice(1), items, ...(elsewhere ? { weak: true } : {}) }
    : null;
}

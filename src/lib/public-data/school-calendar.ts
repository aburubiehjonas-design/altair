/**
 * Calendrier scolaire publié (v0.764) : jeu « fr-en-calendrier-scolaire » de data.education.gouv.fr (Opendatasoft,
 * API Explore v2.1, sans clé, Licence Ouverte v2.0). Relu par un appel réel le 21/12/2026 : années 2025-2026 à 2027-2028
 * complètes, 2028-2029 partielle (13 lignes, hors zones A, B, C).
 *
 * Conventions de l'API constatées le 21/12/2026 (dates en UTC, minuit de Paris) :
 *  - `start_date` = premier jour sans classe (samedi en général), `end_date` = jour de la reprise ;
 *  - vacances d'été : `start_date` = jour de la fin des cours ; si c'est un jour de semaine, ce jour-là a encore classe ;
 *  - « Début des Vacances d'Été » : seule la date de début est publiée (fin estimée au 31 août, signalée) ;
 *  - « Pont de l'Ascension » publié parfois sur un seul jour : retenu du jeudi de l'Ascension au dimanche, comme les arrêtés ;
 *  - population « Enseignants » ignorée (dates des élèves).
 * Converties ainsi, les années 2026-2027 et 2027-2028 redonnent exactement la table intégrée (test unitaire).
 */
import { formatDiffere } from "@/lib/format/format-differe";
import { easterSunday, type SchoolZone } from "@/lib/forecast/calendar";

export const SCHOOL_CALENDAR_API =
  "https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-calendrier-scolaire/records";

export interface PublishedHoliday {
  zone: SchoolZone;
  label: string;
  from: string;
  to: string;
  schoolYear: string;
  endEstimated: boolean;
}

/** URL des périodes des zones A, B et C (une ligne par académie : regroupées côté serveur). */
export function schoolCalendarUrl(): string {
  const q = new URLSearchParams({
    where: `zones in ("Zone A","Zone B","Zone C") and population != "Enseignants"`,
    select: "description,start_date,end_date,zones,annee_scolaire",
    group_by: "description,start_date,end_date,zones,annee_scolaire",
    limit: "1000",
  });
  return `${SCHOOL_CALENDAR_API}?${q.toString()}`;
}

const PARIS = formatDiffere("en-CA", { timeZone: "Europe/Paris" });
/** Jour de Paris (AAAA-MM-JJ) d'un horodatage ISO ; null si illisible. */
export function parisDay(isoTs: string | null | undefined): string | null {
  const t = Date.parse(isoTs ?? "");
  return Number.isFinite(t) ? PARIS.format(new Date(t)) : null;
}
const plus = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

function normLabel(description: string): { label: string; startOnly: boolean } | null {
  const d = description
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (d.includes("toussaint")) return { label: "Vacances de la Toussaint", startOnly: false };
  if (d.includes("noel")) return { label: "Vacances de Noël", startOnly: false };
  if (d.includes("hiver")) return { label: "Vacances d'hiver", startOnly: false };
  if (d.includes("printemps")) return { label: "Vacances de printemps", startOnly: false };
  if (d.includes("ascension")) return { label: "Pont de l'Ascension", startOnly: false };
  if (d.includes("ete")) return { label: "Vacances d'été", startOnly: d.startsWith("debut") };
  return null;
}

/** Périodes lues dans une réponse de l'API, bornes inclusives en jours de Paris, sans doublon (zone, libellé, début). */
export function parseSchoolCalendar(json: unknown): PublishedHoliday[] {
  const results = (json as { results?: unknown })?.results;
  if (!Array.isArray(results)) return [];
  const out = new Map<string, PublishedHoliday>();
  for (const r of results as Record<string, unknown>[]) {
    const zone = /^Zone ([ABC])$/.exec(String(r.zones ?? ""))?.[1] as SchoolZone | undefined;
    const lab = normLabel(String(r.description ?? ""));
    const s = parisDay(r.start_date as string),
      e = parisDay(r.end_date as string);
    const year = String(r.annee_scolaire ?? "");
    if (!zone || !lab || !s || !e || !/^\d{4}-\d{4}$/.test(year)) continue;
    let from = s,
      to: string,
      endEstimated = false;
    if (lab.label === "Pont de l'Ascension") {
      from = plus(easterSunday(Number(s.slice(0, 4))), 39);
      to = plus(from, 3);
    } else if (lab.label === "Vacances d'été") {
      if (weekday(s) >= 1 && weekday(s) <= 5) from = plus(s, 1);
      if (lab.startOnly || e <= s) {
        to = `${from.slice(0, 4)}-08-31`;
        endEstimated = true;
      } else to = plus(e, -1);
    } else to = e > s ? plus(e, -1) : s;
    if (to < from) continue;
    const key = `${zone}|${lab.label}|${from}`;
    const prev = out.get(key);
    // Deux lignes pour une même période : la date de fin publiée l'emporte sur l'estimation.
    if (!prev || (prev.endEstimated && !endEstimated))
      out.set(key, { zone, label: lab.label, from, to, schoolYear: year, endEstimated });
  }
  return [...out.values()].sort((a, b) => a.from.localeCompare(b.from) || a.zone.localeCompare(b.zone));
}

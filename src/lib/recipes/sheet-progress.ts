/**
 * Avancement d'une fiche de fabrication, gardé sur l'appareil : ce qui est déjà pesé et les étapes faites. Une entrée par
 * fiche et par nombre de portions, oubliée après douze heures (la production du lendemain repart de zéro).
 */
export const SHEETS_KEY = "altair.fabrication";
const KEEP_MS = 12 * 60 * 60 * 1000;
const MAX_SHEETS = 20;
type Sheets = Record<string, { at: number; done: string[] }>;

function parse(raw: string | null, now: number): Sheets {
  let v: unknown;
  try {
    v = JSON.parse(raw ?? "{}");
  } catch {
    return {};
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  return Object.fromEntries(
    Object.entries(v as Record<string, { at?: unknown; done?: unknown } | null>).flatMap(([k, s]) =>
      s && typeof s.at === "number" && now - s.at < KEEP_MS && Array.isArray(s.done)
        ? [[k, { at: s.at, done: s.done.filter((x): x is string => typeof x === "string") }]]
        : [],
    ),
  );
}

export const doneOf = (raw: string | null, sheet: string, now = Date.now()): string[] =>
  new Map(Object.entries(parse(raw, now))).get(sheet)?.done ?? [];

/** Nouvelle valeur à garder ; null quand plus aucune fiche n'est en cours. */
export function withDone(raw: string | null, sheet: string, done: string[], now = Date.now()): string | null {
  const all = Object.entries(parse(raw, now)).filter(([k]) => k !== sheet);
  if (done.length) all.push([sheet, { at: now, done }]);
  const kept = all.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_SHEETS);
  return kept.length ? JSON.stringify(Object.fromEntries(kept)) : null;
}

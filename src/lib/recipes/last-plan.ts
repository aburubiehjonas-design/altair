/**
 * Dernière mise en place calculée, gardée sur l'appareil douze heures comme les cases cochées : l'appli rouvre la page sans
 * les couverts saisis (ils sont dans l'adresse), et tout était à refaire en plein service.
 */
export const PLAN_KEY = "altair.mise-en-place";
const KEEP_MS = 12 * 60 * 60 * 1000;
type Planned = { recipeId: string; servings: number };

/** Couverts prévus lus dans l'adresse (« q_<fiche>=<couverts> »), pour la page et pour son PDF. */
export function planFrom(entries: Iterable<[string, string | string[] | undefined]>) {
  return [...entries]
    .filter(([k]) => k.startsWith("q_"))
    .map(([k, v]) => ({ recipeId: k.slice(2), servings: Number(Array.isArray(v) ? v[0] : v) }))
    .filter((p) => Number.isInteger(p.servings) && p.servings > 0 && p.servings <= 5000);
}

/** Adresse de la liste : les plats prévus seulement. Une carte de 200 plats y mettait autant de champs vides. */
export const planQuery = (plan: Planned[]) =>
  new URLSearchParams(
    [...plan].sort((a, b) => a.recipeId.localeCompare(b.recipeId)).map((p) => [`q_${p.recipeId}`, String(p.servings)]),
  ).toString();

export const keepPlan = (query: string, now = Date.now()) => JSON.stringify({ at: now, query });

/** Liste à reprendre, réduite aux plats encore vendus ici ; null s'il n'y en a pas. */
export function keptPlan(
  raw: string | null,
  dishIds: ReadonlySet<string>,
  now = Date.now(),
): { query: string; dishes: number } | null {
  let v: { at?: unknown; query?: unknown } | null;
  try {
    v = JSON.parse(raw ?? "null");
  } catch {
    return null;
  }
  if (typeof v?.at !== "number" || typeof v.query !== "string" || now - v.at >= KEEP_MS) return null;
  const plan = planFrom(new URLSearchParams(v.query)).filter((p) => dishIds.has(p.recipeId));
  return plan.length ? { query: planQuery(plan), dishes: plan.length } : null;
}

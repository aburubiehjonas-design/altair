/**
 * Refus 400 de Google : ce qu'il faut corriger, en français (C04-266). Google nomme le champ fautif de trois façons :
 * `errorDetails[].field` (API v4, ValidationError), `fieldViolations[].field` (erreurs Google habituelles) et
 * `metadata.field_mask` avec un code `reason` (API Business Information). Lu dans la documentation le 26/12/2026.
 * Le message anglais de Google et la valeur refusée ne sont jamais recopiés.
 */
const FIELDS: readonly (readonly [RegExp, string])[] = [
  [/phone/i, "le téléphone"],
  [/special_?hours/i, "les horaires exceptionnels"],
  [/hours|time_?schedule/i, "les horaires"],
  [/event|schedule/i, "les dates"],
  [/description/i, "la description"],
  [/media|photo|source_?url/i, "la photo"],
  [/call_?to_?action|website|uri|url/i, "le lien"],
  [/address|latlng|lat_lng|postal/i, "l'adresse"],
  [/categor/i, "les catégories"],
  [/summary|comment|forbidden_words/i, "le texte"],
  [/title/i, "le nom"],
];

type Detail = {
  reason?: unknown;
  field?: unknown;
  metadata?: { field_mask?: unknown } | null;
  errorDetails?: unknown;
  fieldViolations?: unknown;
};
const list = (v: unknown) => (Array.isArray(v) ? (v as (Detail | null)[]) : []);
const named = (s: unknown) => (typeof s === "string" ? (FIELDS.find(([re]) => re.test(s))?.[1] ?? null) : null);

/** « Vérifiez le téléphone et les horaires, puis réessayez. » ; sans champ reconnu, un conseil général. */
export function refusalAdvice(details: unknown): string {
  const found = list(details).flatMap((d) => {
    if (!d) return [];
    const fields = [...list(d.errorDetails), ...list(d.fieldViolations)].map((x) => named(x?.field));
    // Le code nomme l'information plus précisément que le champ (« profile » pour une description avec un lien).
    return [...fields, named(d.reason) ?? named(d.metadata?.field_mask)];
  });
  const what = [...new Set(found.filter((x) => x !== null))].slice(0, 3);
  if (!what.length) return "Vérifiez ce que vous avez écrit, puis réessayez.";
  const last = what.pop()!;
  return `Vérifiez ${what.length ? `${what.join(", ")} et ` : ""}${last}, puis réessayez.`;
}

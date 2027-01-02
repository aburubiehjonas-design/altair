/**
 * Étiquettes libres des fiches clients (« amateur de vin », « entreprise », « famille »…), pour filtrer la liste
 * et cibler une campagne. En minuscules, sans doublon, 10 par fiche et 30 caractères chacune au plus.
 */
export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 30;

/** « Vin nature, Entreprise ;vin nature » → ["vin nature", "entreprise"]. Lève une erreur si une étiquette est trop longue ou en trop. */
export function normalizeTags(input: string | readonly string[] | null | undefined): string[] {
  const parts = (
    typeof input === "string"
      ? // « #vip #famille » : deux étiquettes. « table #4 » n'en est qu'une.
        input.split(/(?:^|\s)#\p{L}/u.test(input) ? /[,;\n]|(?:^|\s)#(?=\p{L})/u : /[,;\n]/)
      : [...(input ?? [])]
  )
    .map((t) => t.normalize("NFC").replace(/^#/, "").replace(/\s+/g, " ").trim().toLocaleLowerCase("fr-FR"))
    .filter(Boolean);
  const out = [...new Set(parts)];
  const long = out.find((t) => t.length > MAX_TAG_LENGTH);
  if (long)
    throw new TagError(`Étiquette trop longue (${MAX_TAG_LENGTH} caractères au plus) : « ${long.slice(0, 40)} ».`);
  if (out.length > MAX_TAGS) throw new TagError(`${MAX_TAGS} étiquettes au plus par fiche.`);
  return out;
}
export class TagError extends Error {}

/** Union de deux listes d'étiquettes (fusion de fiches), dans la limite par fiche. */
export const mergeTags = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])].slice(0, MAX_TAGS);

/** Segment de campagne « étiquette » : code `tag:<étiquette>`. */
export const TAG_SEGMENT_PREFIX = "tag:";
export const tagSegment = (tag: string) => `${TAG_SEGMENT_PREFIX}${tag}`;
export const segmentTag = (segment: string) =>
  segment.startsWith(TAG_SEGMENT_PREFIX) ? segment.slice(TAG_SEGMENT_PREFIX.length) : null;

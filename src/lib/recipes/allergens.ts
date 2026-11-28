/**
 * Les 14 allergènes à déclaration obligatoire (règlement UE n° 1169/2011, annexe II).
 * Codes stables (stockés en base) ; libellés affichés en français.
 */
export const ALLERGENS = [
  { code: "gluten", label: "Gluten", hint: "blé, seigle, orge, avoine, épeautre, kamut" },
  { code: "crustaces", label: "Crustacés", hint: "crevettes, crabe, homard…" },
  { code: "oeufs", label: "Œufs", hint: "" },
  { code: "poissons", label: "Poissons", hint: "" },
  { code: "arachides", label: "Arachides", hint: "cacahuètes" },
  { code: "soja", label: "Soja", hint: "" },
  { code: "lait", label: "Lait", hint: "y compris lactose" },
  { code: "fruits_coque", label: "Fruits à coque", hint: "amandes, noisettes, noix, pistaches…" },
  { code: "celeri", label: "Céleri", hint: "" },
  { code: "moutarde", label: "Moutarde", hint: "" },
  { code: "sesame", label: "Sésame", hint: "" },
  { code: "sulfites", label: "Sulfites", hint: "plus de 10 mg/kg ou 10 mg/L (vin, fruits secs…)" },
  { code: "lupin", label: "Lupin", hint: "" },
  { code: "mollusques", label: "Mollusques", hint: "moules, huîtres, calmars…" },
] as const;

export type AllergenCode = (typeof ALLERGENS)[number]["code"];
export const ALLERGEN_CODES = ALLERGENS.map((a) => a.code) as unknown as readonly [AllergenCode, ...AllergenCode[]];
const KNOWN = new Set<string>(ALLERGEN_CODES);

export const allergenLabel = (code: string) => ALLERGENS.find((a) => a.code === code)?.label ?? code;

/** Garde les codes connus, sans doublon, dans l'ordre réglementaire. */
export function normalizeAllergens(codes: readonly string[] | null | undefined): AllergenCode[] {
  const set = new Set((codes ?? []).filter((c) => KNOWN.has(c)));
  return ALLERGEN_CODES.filter((c) => set.has(c));
}

/**
 * Combine les allergènes de plusieurs sources : un allergène présent (« contient ») dans une source
 * ne figure pas aussi en « traces ».
 */
export function mergeAllergens(sources: readonly { contains: readonly string[]; traces: readonly string[] }[]) {
  const contains = normalizeAllergens(sources.flatMap((s) => s.contains));
  const inContains = new Set<string>(contains);
  const traces = normalizeAllergens(sources.flatMap((s) => s.traces)).filter((c) => !inContains.has(c));
  return { contains, traces };
}

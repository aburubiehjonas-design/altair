/** Nouvelle fiche technique commencée puis quittée (appli fermée, appel) : la saisie est gardée sur l'appareil. */
export interface RecipeDraft {
  head: Record<string, string>;
  lines: { source: string; quantity: string; unit: string; waste: string }[];
  steps: string[];
  extra: { contains: string[]; traces: string[] };
}

/** Un brouillon par personne et par société : jamais montré à la personne suivante sur une tablette partagée. */
export const recipeDraftKey = (organizationId: string, userId: string) => `altair.fiche.${organizationId}.${userId}`;

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const text = (v: unknown) => (typeof v === "string" ? v : "");
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Vrai dès qu'il y a quelque chose à perdre : un nom, un ingrédient, une étape ou une consigne. */
export const recipeDraftWorthKeeping = (d: RecipeDraft) =>
  !!d.head.name?.trim() || !!d.head.method?.trim() || d.lines.length > 0 || d.steps.some((s) => s.trim());

/**
 * Relit un brouillon ; null s'il est illisible ou vide. Seuls les champs connus sont repris, et un ingrédient supprimé
 * depuis (`known` répond faux) est écarté.
 */
export function parseRecipeDraft(
  raw: string | null,
  fields: readonly string[],
  known: (source: string) => boolean,
): RecipeDraft | null {
  if (!raw) return null;
  let d: Record<string, unknown>;
  try {
    d = record(JSON.parse(raw));
  } catch {
    return null;
  }
  const h = record(d.head),
    x = record(d.extra);
  const out: RecipeDraft = {
    head: Object.fromEntries(fields.filter((k) => typeof h[k] === "string").map((k) => [k, text(h[k])])),
    lines: (Array.isArray(d.lines) ? d.lines : [])
      .map(record)
      .map((l) => ({ source: text(l.source), quantity: text(l.quantity), unit: text(l.unit), waste: text(l.waste) }))
      .filter((l) => known(l.source)),
    steps: list(d.steps),
    extra: { contains: list(x.contains), traces: list(x.traces) },
  };
  return recipeDraftWorthKeeping(out) ? out : null;
}

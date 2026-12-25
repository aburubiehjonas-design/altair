import { packTotal } from "@/lib/ui/quantity-input";

/**
 * Comptage commencé puis quitté (onglet fermé, batterie vide) : seuls les produits touchés sur CET appareil sont gardés. Avant,
 * toute la liste l'était : reprendre la saisie renvoyait aussi les lignes restées vides, et effaçait ce qu'un collègue avait
 * compté entre-temps dans une autre zone.
 */
export type CountEntry = { packs: string; units: string };
export type CountEntries = Record<string, CountEntry>;

export const sameEntry = (a: CountEntry | undefined, b: CountEntry | undefined) =>
  (a?.packs ?? "") === (b?.packs ?? "") && (a?.units ?? "") === (b?.units ?? "");

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

function entriesOf(v: unknown): CountEntries {
  const out: CountEntries = {};
  for (const [id, e] of Object.entries(record(v))) {
    const { packs, units } = record(e);
    if (typeof packs === "string" && typeof units === "string") out[id] = { packs, units };
  }
  return out;
}

/** Saisies gardées sur l'appareil. Une ancienne sauvegarde (toute la liste) ne rend que ses lignes remplies. */
export function readCountDraft(raw: string | null): CountEntries {
  if (!raw) return {};
  let d: Record<string, unknown>;
  try {
    d = record(JSON.parse(raw));
  } catch {
    return {};
  }
  if (d.touched) return entriesOf(d.touched);
  return Object.fromEntries(Object.entries(entriesOf(d)).filter(([, e]) => e.packs.trim() || e.units.trim()));
}

/** Texte à garder, `null` s'il n'y a plus rien. */
export const writeCountDraft = (entries: CountEntries): string | null =>
  Object.keys(entries).length ? JSON.stringify({ touched: entries }) : null;

/** Saisies à proposer à la reprise : produits de cet inventaire, pas encore touchés, et différents de ce qui est enregistré. */
export function pendingCountDraft(
  kept: CountEntries,
  saved: CountEntries,
  touched: ReadonlySet<string>,
): CountEntries | null {
  const out = Object.entries(kept).filter(([id, e]) => id in saved && !touched.has(id) && !sameEntry(e, saved[id]));
  return out.length ? Object.fromEntries(out) : null;
}

/** Parmi les saisies gardées, celles dont la quantité est déjà dans l'envoi en attente (champs « q:<produit> »). */
export function queuedCounts(
  kept: CountEntries,
  fields: readonly (readonly [string, string])[],
  packSizes: ReadonlyMap<string, string | null>,
): CountEntries {
  const queued = new Map(fields);
  return Object.fromEntries(
    Object.entries(kept).filter(
      ([id, e]) => queued.get(`q:${id}`) === (packTotal(e.packs, e.units, packSizes.get(id) ?? null)?.toString() ?? ""),
    ),
  );
}

/** Réception en cours gardée sur l'appareil : quantités, prix, températures, commentaires et lots par ligne. */
export type ReceptionExtra = { note?: string; kind?: string; dlc?: string; lot?: string };
export interface ReceptionDraft {
  vals: Record<string, { q: string; p: string }>;
  temps: Record<string, string>;
  extra: Record<string, ReceptionExtra>;
  done: string[];
}

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const text = (v: unknown) => (typeof v === "string" ? v : undefined);

/** Relit un brouillon ; null s'il est illisible, vide, ou fait sur d'autres lignes que celles de la commande. */
export function parseReceptionDraft(raw: string | null, lineIds: readonly string[]): ReceptionDraft | null {
  if (!raw) return null;
  let d: Record<string, unknown>;
  try {
    d = record(JSON.parse(raw));
  } catch {
    return null;
  }
  const out: ReceptionDraft = { vals: {}, temps: {}, extra: {}, done: [] };
  const done = Array.isArray(d.done) ? d.done : [];
  for (const id of lineIds) {
    const v = record(record(d.vals)[id]),
      x = record(record(d.extra)[id]),
      q = text(v.q),
      p = text(v.p),
      t = text(record(d.temps)[id]);
    // Seulement les produits validés : les autres suivent la commande ou le bon de livraison lu depuis. Avant, « Reprendre »
    // remettait à 0 les produits d'une page du bon photographiée après le début de la saisie.
    if (done.includes(id) && q !== undefined && p !== undefined) out.vals[id] = { q, p };
    if (t !== undefined) out.temps[id] = t;
    if (Object.keys(x).length)
      out.extra[id] = { note: text(x.note), kind: text(x.kind), dlc: text(x.dlc), lot: text(x.lot) };
    if (done.includes(id)) out.done.push(id);
  }
  return out.done.length ? out : null;
}

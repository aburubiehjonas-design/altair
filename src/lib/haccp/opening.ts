/**
 * Jours d'ouverture réglés dans HACCP › Heures et jours (H-06, v0.431 ; HACCP-01/02, v0.546).
 * `closed` : jours de fermeture habituels (0 = lundi … 6 = dimanche), null = suivre le planning.
 * `openDays` : dates où quelqu'un a touché « On est ouvert » (une par jour, gardées : l'historique ne bouge plus).
 * `closures` : fermetures exceptionnelles (congés, travaux, jour férié), du `from` au `to` inclus.
 * Renvoie true/false si le réglage tranche, null s'il faut regarder le planning.
 */
export type Closure = { from: string; to: string; label: string | null };

export function inClosure(closures: readonly Closure[] | null | undefined, day: string): Closure | null {
  return (closures ?? []).find((c) => c.from <= day && day <= c.to) ?? null;
}

export function openFromSettings(
  st: {
    closed: number[] | null;
    openOn?: string | null;
    openDays?: readonly string[] | null;
    closures?: readonly Closure[] | null;
  } | null,
  day: string,
): boolean | null {
  if (!st) return null;
  // « On est ouvert » prime sur tout, y compris une fermeture exceptionnelle (on a finalement ouvert).
  if (st.openOn === day || (st.openDays ?? []).includes(day)) return true;
  if (inClosure(st.closures, day)) return false;
  if (!Array.isArray(st.closed)) return null;
  const dow = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  return !st.closed.includes(dow);
}

/**
 * Jours de fermeture exceptionnelle entre deux dates, bornes exclues (C01-355) : au retour des congés, un contrôle fait la
 * veille du départ n'est pas « en retard de trois semaines ». Un jour finalement ouvert compte ; le repos hebdomadaire aussi.
 */
export function closureDaysBetween(
  st: { closures?: readonly Closure[] | null; openOn?: string | null; openDays?: readonly string[] | null } | null,
  after: string,
  before: string,
): number {
  if (!st?.closures?.length) return 0;
  let n = 0;
  for (let t = Date.parse(`${after}T12:00:00Z`) + 86_400_000; ; t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (day >= before) return n;
    if (openFromSettings({ ...st, closed: null }, day) === false) n++;
  }
}

/**
 * Liste affichée dans les réglages (C07-313) : en cours et à venir, la plus proche d'abord ; passées à part, la plus récente
 * d'abord. Toutes restent enregistrées : le registre de ces jours-là en dépend.
 */
export function rangerFermetures(list: readonly Closure[], today: string): { aVenir: Closure[]; passees: Closure[] } {
  const parDate = [...list].sort((a, b) => a.from.localeCompare(b.from));
  return { aVenir: parDate.filter((c) => c.to >= today), passees: parDate.filter((c) => c.to < today).reverse() };
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** « 1990 » ou « 2062 » tapé à la place de l'année : la fermeture était notée, et les vrais congés restaient attendus (C01-518). */
export function closureTooFar(from: string, today: string): boolean {
  const jours = (Date.parse(`${from}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  return Math.abs(jours) > 730;
}

/** Ajoute une fermeture (dates ISO, `to` ≥ `from`, 92 jours au plus), triée ; refuse un chevauchement. */
export function addClosure(list: readonly Closure[], c: Closure): Closure[] {
  if (!ISO.test(c.from) || !ISO.test(c.to)) throw new Error("Dates invalides.");
  if (c.to < c.from) throw new Error("La fin doit suivre le début.");
  const days = (Date.parse(`${c.to}T00:00:00Z`) - Date.parse(`${c.from}T00:00:00Z`)) / 86_400_000 + 1;
  if (days > 92) throw new Error("Trois mois de fermeture au plus : faites plusieurs périodes.");
  if (list.some((x) => x.from <= c.to && c.from <= x.to))
    throw new Error("Cette période chevauche une fermeture déjà notée.");
  const label = c.label?.trim().slice(0, 80) || null;
  return [...list, { from: c.from, to: c.to, label }].sort((a, b) => (a.from < b.from ? -1 : 1));
}

/** Jours rouverts : la date est ajoutée une fois, les 400 plus récentes sont gardées. */
export function addOpenDay(list: readonly string[] | null | undefined, day: string): string[] {
  return [...new Set([...(list ?? []), day])].sort().slice(-400);
}

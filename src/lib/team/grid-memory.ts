/**
 * Mémoire de « Annuler » sur la grille du planning : ce qu'un geste a changé, d'après la photo des shifts prise avant lui.
 */
import type { ShiftState } from "@/lib/services/team/planning-retablir";

export type UndoEntry = { before: ShiftState[]; after: ShiftState[] };
export type ArmedPhoto = {
  before: Map<string, ShiftState>;
  /** Établissement et semaine affichés au moment du geste. */
  shown: string;
  /** Au-delà, un changement ne vient plus de ce geste (heure en millisecondes). */
  until: number;
};

/** Shifts changés entre deux états de la semaine : ceux d'avant (modifiés ou supprimés) et d'après (modifiés ou créés). */
function diffStates(a: Map<string, ShiftState>, b: Map<string, ShiftState>): UndoEntry | null {
  const before: ShiftState[] = [],
    after: ShiftState[] = [];
  for (const [id, x] of a) {
    const y = b.get(id);
    if (!y) before.push(x);
    else if (JSON.stringify(x) !== JSON.stringify(y)) {
      before.push(x);
      after.push(y);
    }
  }
  for (const [id, y] of b) if (!a.has(id)) after.push(y);
  return before.length || after.length ? { before, after } : null;
}

/**
 * La part d'un changement qui vient du geste. La page rafraîchie apporte aussi ce qu'un collègue a fait entre-temps : sans ce tri,
 * « Annuler » défaisait son travail avec le nôtre (tour 171). `null` : rien ne vient de ce geste.
 */
export function ownPart(e: UndoEntry, mine: (x: ShiftState) => boolean): UndoEntry | null {
  const before = e.before.filter(mine),
    after = e.after.filter(mine);
  return before.length || after.length ? { before, after } : null;
}

/** Formulaire sans réponse : le shift modifié, ou les shifts ajoutés sur la case demandée. */
export function formPart(e: UndoEntry, f: { id: string; employeeId: string; team: string; date: string }) {
  if (f.id) return ownPart(e, (x) => x.id === f.id);
  const known = new Set(e.before.map((x) => x.id));
  return ownPart(
    e,
    (x) =>
      !known.has(x.id) &&
      x.date === f.date &&
      (f.employeeId ? x.employeeId === f.employeeId : !x.employeeId && (!f.team || x.team === f.team)),
  );
}

/**
 * Changement à mettre dans la mémoire, `null` tant que rien n'a bougé, « perime » si l'écran ne montre plus la même chose.
 * L'établissement compte autant que la semaine : sans lui, changer de restaurant juste après un geste faisait passer tous
 * les shifts du nouveau pour des ajouts, et « Annuler » les supprimait (C12-249).
 */
export function changeSince(
  a: ArmedPhoto,
  shown: string,
  now: Map<string, ShiftState>,
  time: number,
): UndoEntry | "perime" | null {
  if (time > a.until || a.shown !== shown) return "perime";
  return diffStates(a.before, now);
}

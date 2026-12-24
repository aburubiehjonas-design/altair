/**
 * État vif de la grille du planning (volet ouvert, sélection, shift copié, case en saisie), hors du rendu React :
 * chaque case s'abonne et ne se redessine que si sa part change (audit 360°, C02-023).
 */
export type GridLive<C> = {
  creating: C | null;
  selecting: boolean;
  selected: ReadonlySet<string>;
  copied: string | null;
  typing: string | null;
};

export type GridStore<C> = {
  get: () => GridLive<C>;
  set: (part: Partial<GridLive<C>>) => void;
  /** Coche ou décoche un shift ; la sélection est un nouvel ensemble, pour que ses lecteurs voient le changement. */
  toggle: (id: string) => void;
  subscribe: (f: () => void) => () => void;
};

export function createGridStore<C>(): GridStore<C> {
  let state: GridLive<C> = { creating: null, selecting: false, selected: new Set(), copied: null, typing: null };
  const readers = new Set<() => void>();
  const set = (part: Partial<GridLive<C>>) => {
    state = { ...state, ...part };
    for (const f of [...readers]) f();
  };
  return {
    get: () => state,
    set,
    toggle: (id) => {
      const selected = new Set(state.selected);
      if (!selected.delete(id)) selected.add(id);
      set({ selected });
    },
    subscribe: (f) => {
      readers.add(f);
      return () => readers.delete(f);
    },
  };
}

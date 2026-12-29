/**
 * État vif de la grille du planning (volet ouvert, sélection, shift copié, case en saisie), hors du rendu React :
 * chaque case s'abonne et ne se redessine que si sa part change (audit 360°, C02-023).
 */
export type GridLive<C> = {
  creating: C | null;
  /** Barre « N shifts cochés » affichée : tout de suite au toucher. */
  bar: boolean;
  /** Cases à cocher posées sur les shifts : juste après la barre. */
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
  /**
   * Entre dans la sélection ou en sort : la barre change d'abord, les shifts à l'image suivante (audit 360°, chantier 10,
   * tour 22). Tout ensemble, le bouton restait muet 0,3 s sur un petit téléphone. Seul le dernier geste compte.
   * Entre-temps, un shift pas encore redessiné lit `bar` au moment du toucher : il se coche, il ne s'ouvre pas.
   */
  select: (on: boolean) => void;
  /** Autre établissement affiché : rien de ce qui était coché, copié ou ouvert ne vaut encore (C12-250). */
  leave: () => void;
};

/** Lecteurs prévenus d'un coup en entrant dans la sélection : une douzaine d'écrans de shifts, trois lecteurs chacun. */
const LOT = 400;

const nextFrame = (f: () => void) => void requestAnimationFrame(() => setTimeout(f, 0));

export function createGridStore<C>(later: (f: () => void) => void = nextFrame): GridStore<C> {
  let state: GridLive<C> = {
    creating: null,
    bar: false,
    selecting: false,
    selected: new Set(),
    copied: null,
    typing: null,
  };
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
    select: (on) => {
      set(on ? { bar: true, typing: null } : { bar: false, selected: new Set() });
      later(() => {
        if (state.bar !== on || state.selecting === on) return;
        state = { ...state, selecting: on };
        // Grande équipe : 500 shifts refaits d'un coup figeaient l'écran 0,6 s. Le haut d'abord, la suite image par image.
        const waiting = [...readers];
        const next = () => {
          for (const f of waiting.splice(0, LOT)) if (readers.has(f)) f();
          if (waiting.length) later(next);
        };
        next();
      });
    },
    leave: () => {
      const { creating, bar, selecting, selected, copied, typing } = state;
      if (creating || bar || selecting || selected.size || copied || typing)
        set({ creating: null, bar: false, selecting: false, selected: new Set(), copied: null, typing: null });
    },
    subscribe: (f) => {
      readers.add(f);
      return () => readers.delete(f);
    },
  };
}

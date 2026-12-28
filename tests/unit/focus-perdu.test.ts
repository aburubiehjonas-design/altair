import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reperer } from "@/lib/web/focus-perdu";

/** Petit arbre qui se comporte comme la page pour ce que la veille lit : parents, ordre, grisé, retiré. */
class Noeud {
  parent: Noeud | null = null;
  enfants: Noeud[] = [];
  grise = false;
  constructor(
    readonly id: string,
    readonly touchable = false,
  ) {}
  avec(...enfants: Noeud[]) {
    this.enfants.forEach((e) => (e.parent = null));
    this.enfants = enfants;
    enfants.forEach((e) => (e.parent = this));
    return this;
  }
  retirer(id: string) {
    this.avec(...this.enfants.filter((e) => e.id !== id));
  }
  get parentElement() {
    return this.parent;
  }
  get isConnected(): boolean {
    return this.id === "body" || (this.parent?.isConnected ?? false);
  }
  matches(selecteur: string) {
    return selecteur === ":disabled" ? this.grise : this.id === "main";
  }
  querySelectorAll(): Noeud[] {
    return this.enfants.flatMap((e) => [...(e.touchable ? [e] : []), ...e.querySelectorAll()]);
  }
}

describe("curseur du clavier quand un bouton disparaît (C11-192)", () => {
  let main: Noeud, bloc: Noeud, bouton: Noeud;
  const suivre = () => {
    const retrouver = reperer(bouton as unknown as HTMLElement);
    return (dernier = false) => retrouver(dernier)?.id ?? null;
  };
  beforeEach(() => {
    bouton = new Noeud("retirer", true);
    bloc = new Noeud("bloc").avec(bouton);
    main = new Noeud("main").avec(new Noeud("avant", true), bloc, new Noeud("apres", true));
    vi.stubGlobal("document", { body: new Noeud("body").avec(main) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("va au premier champ de ce qui remplace le bouton", () => {
    const retrouver = suivre();
    bloc.avec(new Noeud("motif", true), new Noeud("confirmer", true));
    expect(retrouver()).toBe("motif");
  });

  it("va au suivant quand la ligne a disparu, au précédent s'il n'y a plus rien après", () => {
    const retrouver = suivre();
    main.retirer("bloc");
    expect(retrouver()).toBe("apres");
    main.retirer("apres");
    expect(retrouver()).toBe("avant");
  });

  it("attend un bouton grisé pendant l'enregistrement, et y revient", () => {
    const retrouver = suivre();
    bouton.grise = true;
    expect(retrouver()).toBeNull();
    bouton.grise = false;
    expect(retrouver()).toBe("retirer");
  });

  it("resté grisé (premier ou dernier d'une liste) : passe au voisin à la dernière reprise", () => {
    const retrouver = suivre();
    bouton.grise = true;
    expect(retrouver(true)).toBe("apres");
  });
});

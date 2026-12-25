import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OUVERTE_LE } from "@/lib/web/cle-saisie";
import { CHAMPS_LUS } from "@/lib/web/saisie-fusion";
import { lireFormulaire, remettreSaisie } from "@/lib/web/saisie-gardee";

/** Faux formulaire : la suite tourne sans navigateur ; le parcours à deux téléphones est essayé à la main. */
const A = "a".repeat(24);
const B = "b".repeat(24);
class Formulaire extends EventTarget {
  isConnected = true;
  elements = [];
  dataset: Record<string, string> = {};
  constructor(public caches: Record<string, string>) {
    super();
  }
  querySelectorAll = (s: string) =>
    s.includes("hidden") ? Object.entries(this.caches).map(([name, value]) => ({ name, value })) : [];
  querySelector = () => ({ textContent: "Enregistrer" });
  /** Ce que le navigateur envoie. */
  envoi() {
    const f = new FormData();
    for (const [k, v] of Object.entries(this.caches)) f.set(k, v);
    this.dispatchEvent(Object.assign(new Event("formdata"), { formData: f }));
    return Object.fromEntries(f);
  }
}
const form = (caches: Record<string, string>) => {
  const f = new Formulaire(caches);
  return { f, dom: f as unknown as HTMLFormElement };
};

describe("Texte retrouvé après un détour : ce qu'un collègue a écrit entre-temps n'est pas effacé (tour 54)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    for (const n of ["HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement"]) vi.stubGlobal(n, class {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("joint ce qui était affiché au début, même après deux détours, jusqu'à l'enregistrement", () => {
    const saisie = lireFormulaire(form({ id: "1", vue: A, [CHAMPS_LUS]: '{"t":"x"}' }).dom);
    const { f, dom } = form({ id: "1", vue: B, [CHAMPS_LUS]: '{"t":"y"}' });
    remettreSaisie(dom, saisie);
    vi.runAllTimers();
    expect(f.envoi()).toEqual({ id: "1", vue: A, [CHAMPS_LUS]: '{"t":"x"}' });
    expect(lireFormulaire(dom).debut).toEqual(saisie.debut);
    f.dispatchEvent(new Event("reset"));
    expect(f.envoi().vue).toBe(B);
  });

  it("une fiche qui compte son temps d'ouverture garde la première, pas celle du retour", () => {
    const avec = (at: string) => {
      const x = form({ id: "1" });
      const q = x.f.querySelector;
      (x.f as { querySelector: unknown }).querySelector = (s: string) =>
        s.includes("ouvertDepuis") ? { dataset: { ouvertLe: at } } : q();
      return x;
    };
    const retour = avec("5000");
    const recu: unknown[] = [];
    retour.f.addEventListener(OUVERTE_LE, (e) => recu.push((e as CustomEvent<unknown>).detail));
    remettreSaisie(retour.dom, lireFormulaire(avec("1000").dom));
    vi.runAllTimers();
    expect(new Set(recu)).toEqual(new Set([1000]));
  });

  it("une autre fiche, ou un champ « vue » qui nomme un écran, ne reçoit rien", () => {
    const autre = form({ id: "2", vue: B });
    remettreSaisie(autre.dom, lireFormulaire(form({ id: "1", vue: A }).dom));
    vi.runAllTimers();
    expect(autre.f.envoi().vue).toBe(B);
    expect(lireFormulaire(form({ id: "1", vue: "semaine" }).dom).debut).toBeUndefined();
  });
});

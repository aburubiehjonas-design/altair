import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lacherAvantMolette } from "@/lib/web/molette-nombre";

/** C11-144 : la molette change la page, jamais le nombre d'une case restée active. */
describe("molette sur une case de nombre", () => {
  class Case {
    blur = vi.fn();
    constructor(public type: string) {}
  }
  beforeEach(() => vi.stubGlobal("HTMLInputElement", Case));
  afterEach(() => vi.unstubAllGlobals());
  const roule = (cible: Case, actif: Case) =>
    lacherAvantMolette({ target: cible as unknown as EventTarget }, actif as unknown as Element);

  it("la case active rend la main quand la molette passe dessus", () => {
    const c = new Case("number");
    roule(c, c);
    expect(c.blur).toHaveBeenCalledOnce();
  });
  it("rien ne bouge ailleurs, ni sur un champ de texte", () => {
    const c = new Case("number");
    roule(new Case("text"), c);
    const t = new Case("text");
    roule(t, t);
    expect(c.blur).not.toHaveBeenCalled();
    expect(t.blur).not.toHaveBeenCalled();
  });
});

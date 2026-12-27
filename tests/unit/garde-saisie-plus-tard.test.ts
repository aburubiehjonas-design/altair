import { globSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apresLaGarde, ecouterPremiersGestes, oublierPremiersGestes, premiersGestes } from "@/lib/web/premiers-gestes";

/** C10-086 : le code de la garde des saisies arrive après l'écran ; rien de ce qui est tapé entre-temps n'est perdu. */
describe("garde des saisies chargée après l'écran", () => {
  let ecoutes: Record<string, (e: Event) => void>;
  const geste = (type: string, form: object) =>
    ecoutes[type]?.({ type, target: type === "input" ? { form } : form } as unknown as Event);
  beforeEach(() => {
    ecoutes = {};
    vi.stubGlobal("document", {
      addEventListener: (t: string, f: (e: Event) => void) => (ecoutes[t] = f),
      removeEventListener: (t: string) => delete ecoutes[t],
    });
    vi.stubGlobal("location", { pathname: "/haccp/pms" });
  });
  afterEach(() => {
    oublierPremiersGestes();
    vi.unstubAllGlobals();
  });

  it("transmet les premières frappes et le premier envoi, dans l'ordre, même après la fin de l'écoute", () => {
    const bouton = { textContent: " Signaler " };
    const [a, b] = [{ querySelector: () => bouton }, {}];
    const arreter = ecouterPremiersGestes();
    geste("input", a);
    geste("input", a);
    geste("submit", a);
    bouton.textContent = "Envoi…";
    geste("input", b);
    arreter();
    expect(ecoutes).toEqual({});
    expect(premiersGestes().map((g) => [g.e.type, g.bouton])).toEqual([
      ["input", undefined],
      ["submit", "Signaler"],
      ["input", undefined],
    ]);
    oublierPremiersGestes();
    expect(premiersGestes()).toEqual([]);
  });

  it("un rechargement attend la garde si une saisie est commencée, trois secondes au plus (CA10-12)", () => {
    vi.useFakeTimers();
    const partis: string[] = [];
    apresLaGarde(() => partis.push("rien de tapé"));
    expect(partis).toEqual(["rien de tapé"]);
    ecouterPremiersGestes();
    geste("input", {});
    apresLaGarde(() => partis.push("garde là"));
    vi.advanceTimersByTime(500);
    expect(partis).toHaveLength(1);
    oublierPremiersGestes();
    vi.advanceTimersByTime(5_000);
    expect(partis).toEqual(["rien de tapé", "garde là"]);
    geste("input", {});
    apresLaGarde(() => partis.push("garde jamais venue"));
    vi.advanceTimersByTime(3_000);
    expect(partis).toEqual(["rien de tapé", "garde là", "garde jamais venue"]);
    vi.useRealTimers();
  });

  it("oublie les gestes d'une page déjà quittée", () => {
    ecouterPremiersGestes();
    geste("input", {});
    vi.stubGlobal("location", { pathname: "/haccp/nuisibles" });
    expect(premiersGestes()).toEqual([]);
  });

  it("la page porte le compte dès le serveur, et le chargement manqué est redemandé sans écran d'erreur", () => {
    const code = readFileSync("src/components/shell/keep-input.tsx", "utf8");
    expect(code).toContain("<meta name={META_COMPTE}");
    expect(code).toContain('addEventListener("online", charger)');
    expect(code).toContain("() => undefined");
  });

  it("aucun fichier commun à tous les écrans ne charge ce code d'office", () => {
    const fautifs = globSync(["src/components/{shell,ui}/**/*.{ts,tsx}", "src/lib/web/*.ts"]).filter(
      (f) =>
        !/(garde-saisie|kept-input-notice)\.tsx$/.test(f) &&
        /^import (?!type).*from "(@\/lib\/web\/saisie-gardee|\.\/garde-saisie)"/m.test(readFileSync(f, "utf8")),
    );
    expect(fautifs).toEqual([]);
  });
});

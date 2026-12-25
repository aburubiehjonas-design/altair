import { describe, expect, it, vi } from "vitest";
import { ecouterFichiers, etatFichiers, noterFichiers, quitterFichiers } from "@/lib/web/envoi-fichiers";

describe("Envoi de Mes fichiers (appli MARKETING, tour 43)", () => {
  it("continue hors de l'écran, chaque restaurant a le sien", () => {
    const f = vi.fn();
    const stop = ecouterFichiers(f);
    noterFichiers("a", { step: "Envoi…" });
    quitterFichiers("a");
    expect(etatFichiers("a").step).toBe("Envoi…");
    expect(etatFichiers("b").step).toBeNull();
    noterFichiers("a", { done: "2 fichiers rangés." });
    expect(etatFichiers("a")).toMatchObject({ step: null, done: "2 fichiers rangés.", error: null });
    expect(f).toHaveBeenCalledTimes(2);
    stop();
  });
  it("un résultat lu ne revient pas, des fichiers à reprendre restent", () => {
    quitterFichiers("a");
    expect(etatFichiers("a").done).toBeNull();
    const menu = new File(["%PDF"], "menu.pdf");
    noterFichiers("a", { error: "Envoi interrompu", left: [menu] });
    quitterFichiers("a");
    expect(etatFichiers("a").left).toEqual([menu]);
  });
});

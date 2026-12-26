import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { fermerFenetre, ouvrirFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";

/** Audit 360°, chantier 10, tour 44 : la fenêtre disparaît tout de suite, la page est rendue juste après. */
function fenetre() {
  const d = {
    open: false,
    dataset: {} as DOMStringMap,
    close: vi.fn(() => void (d.open = false)),
    showModal: vi.fn(() => void (d.open = true)),
  };
  return d;
}
const file = () => {
  const suites: (() => void)[] = [];
  return { apres: (f: () => void) => void suites.push(f), joue: () => suites.splice(0).forEach((f) => f()) };
};

describe("fermer une fenêtre", () => {
  it("cachée d'abord, fermée après l'image suivante, une seule fois", () => {
    const d = fenetre();
    const t = file();
    ouvrirFenetre(d);
    fermerFenetre(d, t.apres);
    fermerFenetre(d, t.apres);
    expect(d.dataset.ferme).toBe("");
    expect(d.close).not.toHaveBeenCalled();
    t.joue();
    expect(d.close).toHaveBeenCalledTimes(1);
    expect(d.dataset.ferme).toBeUndefined();
  });
  it("rouverte entre-temps : elle reste ouverte et visible", () => {
    const d = fenetre();
    const t = file();
    ouvrirFenetre(d);
    fermerFenetre(d, t.apres);
    ouvrirFenetre(d);
    t.joue();
    expect(d.open).toBe(true);
    expect(d.dataset.ferme).toBeUndefined();
    expect(d.close).not.toHaveBeenCalled();
  });
  it("fermée par le navigateur lui-même entre-temps : rien de plus, et la prochaine ouverture est visible", () => {
    const d = fenetre();
    const t = file();
    ouvrirFenetre(d);
    fermerFenetre(d, t.apres);
    d.open = false;
    t.joue();
    expect(d.close).not.toHaveBeenCalled();
    expect(d.dataset.ferme).toBeUndefined();
  });
  it("annuler un choix de fichier dans la fenêtre ne la ferme pas", () => {
    const d = fenetre();
    d.open = true;
    const preventDefault = vi.fn();
    surAnnulation({
      target: {} as EventTarget,
      currentTarget: d as unknown as HTMLDialogElement,
      preventDefault,
    });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(d.dataset.ferme).toBeUndefined();
  });
  it("la feuille de style cache la fenêtre et son voile", () => {
    expect(readFileSync("src/app/globals.css", "utf8")).toContain(
      "dialog[data-ferme], dialog[data-ferme]::backdrop { opacity: 0; }",
    );
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const barre = readFileSync("src/components/shell/nav-progress.tsx", "utf8");
const css = readFileSync("src/app/globals.css", "utf8");

describe("un toucher se voit même quand le réseau est lent (applis, tour 93)", () => {
  it("la barre d'ouverture recouvre le liseré de la marque, de la même couleur qu'elle", () => {
    const classe = barre.match(/className="(nav-progress [^"]+)"/)![1]!;
    expect(classe).toContain("bg-surface");
    expect(classe).toContain("top-[var(--encoche-haut,env(safe-area-inset-top))]");
  });
  it("l'onglet touché s'allume aussitôt et s'éteint à l'arrivée de la page", () => {
    expect(barre).toContain('a.setAttribute(OUVERTURE, "")');
    expect(barre.match(/removeAttribute\(OUVERTURE\)/g)).toHaveLength(2);
    expect(css).toContain("nav.fixed a[data-ouverture]");
  });
  it("une recherche ou un filtre montre aussi la barre, sauf quand le formulaire rend un fichier", () => {
    expect(barre).toContain('document.addEventListener("submit", onSubmit)');
    expect(barre).toContain('f.method !== "get"');
    const fichier = new RegExp(barre.match(/const FICHIER = \/(.+)\/;/)![1]!);
    expect(fichier.test("/haccp/dossier/pdf")).toBe(true);
    expect(fichier.test("/haccp/historique")).toBe(false);
    expect(barre).toMatch(/e\.persisted && setFrom\(null\)/);
  });
  it("changer d'avis et retoucher la page affichée efface la barre", () => {
    expect(barre).toMatch(/url\.search === window\.location\.search\) return setFrom\(null\)/);
  });
});

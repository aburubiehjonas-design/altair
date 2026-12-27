import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecentFiles } from "@/app/(app)/altair-pdf/studio-historique";
import { FAV_KEY, writeList } from "@/app/(app)/altair-pdf/studio-listes";
import { lirePage } from "../lire-page";

const recents = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    token: `t${i}`,
    tool: null,
    until: Date.now() + 60_000,
    files: [{ name: `essai-${i}.pdf`, mime: "application/pdf", size: 1000 }],
  }));

// Vus dans l'application le 27/12/2026, fichiers fictifs.
describe("AltairPDF, liste des outils", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("au-delà de six fichiers produits, les suivants sont annoncés (C12-299)", () => {
    const page = (n: number) => renderToStaticMarkup(<RecentFiles recent={recents(n)} tools={[]} />);
    expect(page(6)).not.toContain("data-pdf-recent-suite");
    expect(page(7)).toContain("Voir le fichier suivant");
    expect(page(9)).toContain("Voir les 3 fichiers suivants");
  });

  it("« Convertir » efface la recherche, qui remplaçait les familles d'outils (C12-298)", () => {
    const code = lirePage("src/app/(app)/altair-pdf/studio.tsx");
    const debut = code.indexOf("const montrerFamille");
    expect(code.slice(debut, code.indexOf("scrollIntoView", debut))).toContain('setQ("")');
  });

  it("un favori de plus n'efface pas le plus ancien (C12-300)", () => {
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { setItem });
    writeList(
      FAV_KEY,
      Array.from({ length: 13 }, (_, i) => `o${i}`),
    );
    expect(JSON.parse(setItem.mock.calls[0]![1] as string)).toHaveLength(13);
    expect(lirePage("src/app/(app)/altair-pdf/studio.tsx")).toContain("[id, ...favs];");
  });
});

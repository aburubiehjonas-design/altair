import { describe, expect, it } from "vitest";
import { keywords, moduleForPath, rankSimilar, safePagePath, similarity } from "@/lib/feedback/rules";

describe("Boîte à idées : règles", () => {
  it("rattache une page au module le plus précis", () => {
    expect(moduleForPath("/")).toBe("accueil");
    expect(moduleForPath("/stocks/inventaires/12")).toBe("stocks");
    expect(moduleForPath("/banque/pennylane")).toBe("comptabilite");
    expect(moduleForPath("/banque/regles")).toBe("banque");
    expect(moduleForPath("/moi/profil")).toBe("espace-salarie");
    expect(moduleForPath("/inconnu")).toBeNull();
    expect(moduleForPath(null)).toBeNull();
  });

  it("n'accepte comme page d'origine qu'un chemin interne", () => {
    expect(safePagePath("/stocks?e=1")).toBe("/stocks?e=1");
    expect(safePagePath("https://exemple.com")).toBeNull();
    expect(safePagePath("//exemple.com")).toBeNull();
    expect(safePagePath("/a<script>")).toBeNull();
  });

  it("compare les idées sans accents, mots vides ni pluriels", () => {
    expect(keywords("Pouvoir exporter les plannings en PDF")).toEqual(["exporter", "planning", "pdf"]);
    expect(similarity("Exporter le planning en PDF", "pouvoir exporter les plannings en pdf")).toBe(1);
    expect(similarity("Commande fournisseur", "Planning des congés")).toBe(0);
  });

  it("propose les doublons probables, les plus proches d'abord", () => {
    const items = [
      { title: "Imprimer le planning de la semaine", body: null },
      { title: "Exporter le planning en PDF", body: "Pour l'afficher en cuisine" },
      { title: "Alerte de stock par SMS", body: null },
    ];
    const r = rankSimilar("export planning pdf", items);
    expect(r.map((x) => x.title)).toEqual(["Exporter le planning en PDF"]);
    expect(rankSimilar("le la les", items)).toEqual([]);
  });
});

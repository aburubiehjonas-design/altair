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

describe("micro-questions et feuille de route", () => {
  it("rattache la question à une vraie partie, jamais à l'accueil ou à la boîte à idées", async () => {
    const { pulseModuleFor } = await import("@/lib/feedback/rules");
    expect(pulseModuleFor("/haccp/releves")).toBe("haccp");
    expect(pulseModuleFor("/")).toBeNull();
    expect(pulseModuleFor("/idees/feuille-de-route")).toBeNull();
    expect(pulseModuleFor("/notifications")).toBeNull();
    expect(pulseModuleFor("//evil.example/haccp")).toBeNull();
    expect(pulseModuleFor(null)).toBeNull();
  });
  it("calcule la part de oui en entier, arrondie", async () => {
    const { yesShare } = await import("@/lib/feedback/rules");
    expect(yesShare(2, 3)).toBe(67);
    expect(yesShare(1, 3)).toBe(33);
    expect(yesShare(1, 2)).toBe(50);
    expect(yesShare(1, 8)).toBe(13);
    expect(yesShare(0, 0)).toBeNull();
  });
});

describe("points de contribution", () => {
  it("additionne le barème en entiers et donne un niveau", async () => {
    const { contributionPoints, contributionLevel } = await import("@/lib/feedback/rules");
    expect(contributionPoints({ ideas: 1, delivered: 1, votesReceived: 3, replies: 2, solutions: 1, topics: 1 })).toBe(2 + 10 + 3 + 2 + 5 + 1);
    expect(contributionLevel(0)).toBe("Nouveau venu");
    expect(contributionLevel(5)).toBe("Contributeur");
    expect(contributionLevel(20)).toBe("Contributeur confirmé");
    expect(contributionLevel(50)).toBe("Pilier d'ALTAIR");
  });
});

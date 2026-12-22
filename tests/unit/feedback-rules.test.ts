import { describe, expect, it } from "vitest";
import { moduleForPath } from "@/lib/feedback/module";
import { parseAdminFilter, safePagePath } from "@/lib/feedback/rules";

describe("Idées et demandes : règles", () => {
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

  it("« À traiter » par défaut dans Admin ALTAIR, même avec un filtre inconnu", () => {
    expect(parseAdminFilter("faites")).toBe("faites");
    expect(parseAdminFilter("x")).toBe("a-traiter");
    expect(parseAdminFilter(["faites"])).toBe("a-traiter");
  });
});

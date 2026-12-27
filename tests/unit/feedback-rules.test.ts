import { describe, expect, it } from "vitest";
import { moduleForPath } from "@/lib/feedback/module";
import { parseAdminFilter, safePagePath, nextToHandle } from "@/lib/feedback/rules";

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

describe("Demande suivante à traiter (C14-202)", () => {
  const attente = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("ouvre la plus ancienne autre demande et ne se compte pas elle-même", () => {
    expect(nextToHandle(attente, 30, "a", null)).toEqual({ next: { id: "b" }, others: 29 });
    expect(nextToHandle(attente, 30, "z", "commentaire")).toEqual({ next: { id: "a" }, others: 29 });
  });
  it("déjà répondue : toutes les demandes en attente sont les autres", () => {
    expect(nextToHandle(attente, 3, "z", "reponse")).toEqual({ next: { id: "a" }, others: 3 });
  });
  it("plus rien à traiter : pas de lien", () => {
    expect(nextToHandle([{ id: "a" }], 1, "a", null)).toEqual({ next: null, others: 0 });
  });
});

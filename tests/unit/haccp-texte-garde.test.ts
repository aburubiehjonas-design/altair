import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gardeSiQuittee, rechercheUtile, suitLeRestaurant } from "@/lib/web/saisie-gardee";

const composant = readFileSync("src/components/shell/garde-saisie.tsx", "utf8");

describe("appli HACCP : un texte commencé survit à un onglet touché par erreur (tour 103)", () => {
  it("garde les écrans où l'on rédige", () => {
    for (const p of [
      "nuisibles",
      "laboratoire",
      "alerte",
      "equipements",
      "pms",
      "nettoyage/plan",
      "checklists/modeles",
    ])
      expect(gardeSiQuittee(`/haccp/${p}`)).toBe(true);
  });
  it("ne remet jamais une mesure ni un « fait »", () => {
    for (const p of [
      "",
      "/temperatures",
      "/temperatures-produit",
      "/huiles",
      "/refroidissement",
      "/thermometres",
      "/nettoyage",
      "/checklists",
      "/pmsx",
    ])
      expect(gardeSiQuittee(`/haccp${p}`)).toBe(false);
  });
  it("ne ramène pas au restaurant quitté (réservé à l'appli Marketing)", () => {
    expect(suitLeRestaurant("/haccp/nuisibles")).toBe(false);
    expect(rechercheUtile("/haccp/nuisibles", "?e=abc")).toBe("");
    expect(rechercheUtile("/instagram/programmer", "?e=abc")).toBe("?e=abc");
  });
  it("sur la tablette, le texte d'une personne ne revient pas à une autre", () => {
    expect(composant).toContain("s.prenom !== undefined && s.prenom !== prenom");
    expect(composant).toContain("[path, owner, prenom]");
  });
});

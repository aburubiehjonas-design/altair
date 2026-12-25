import { describe, expect, it } from "vitest";
import { archiveWarning } from "@/lib/recipes/archive-warning";

describe("archiver un produit encore utilisé", () => {
  it("nomme les fiches concernées, trois au plus", () => {
    expect(archiveWarning("Beurre", ["Purée"])).toBe(
      "Archiver « Beurre » ? Utilisé dans 1 fiche technique : « Purée ». Elle le garde à son dernier prix, mais il ne sera plus proposé à la commande. Pensez à le remplacer dans cette fiche.",
    );
    expect(archiveWarning("Beurre", ["A", "B", "C", "D", "E"])).toContain(
      "5 fiches techniques : « A », « B », « C » et 2 autres. Elles le gardent",
    );
  });
  it("accorde pour une préparation et ne demande rien si elle n'est utilisée nulle part", () => {
    expect(archiveWarning("Fond brun", ["Sauce"], true)).toContain(
      "Utilisée dans 1 fiche technique : « Sauce ». Elle la garde",
    );
    expect(archiveWarning("Beurre", [])).toBeNull();
  });
});

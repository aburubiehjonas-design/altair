import { describe, expect, it } from "vitest";
import { itemOrdersText } from "@/lib/purchasing/supplier-archive-warning";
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
  it("prévient quand il en reste en stock, avec ou sans fiche", () => {
    expect(archiveWarning("Beurre", [], false, "4 kg en stock (Paris)")).toBe(
      "Archiver « Beurre » ? Il en reste 4 kg en stock (Paris) : ce stock ne comptera plus dans la valeur du stock ni dans les prochains inventaires.",
    );
    expect(archiveWarning("Beurre", ["Purée"], false, "4 kg en stock")).toMatch(/cette fiche\. Il en reste 4 kg/);
  });
  it("prévient quand il est encore sur une commande en cours", () => {
    expect(archiveWarning("Beurre", [], false, null, itemOrdersText({ pending: 2, drafts: 1 }))).toBe(
      "Archiver « Beurre » ? Il est encore sur 2 commandes attendues et 1 brouillon (il partira sans lui).",
    );
    expect(itemOrdersText({ pending: 0, drafts: 0 })).toBeNull();
  });
});

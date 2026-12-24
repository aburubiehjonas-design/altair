import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pourquoiManque } from "@/lib/help/manques";

/** Audit 360°, chantier 17 (Aide), tour 22 : un chiffre absent dit pourquoi, et quoi faire. */
describe("« Donnée manquante » expliquée", () => {
  it("la raison du calcul est suivie du geste quand il est connu", () => {
    expect(pourquoiManque({ warnings: ["Aucune vente importée sur la période."] })).toBe(
      "Aucune vente importée sur la période. Reliez votre caisse, ou importez son fichier.",
    );
    expect(pourquoiManque({ warnings: ["Aucune heure de travail avec un salaire horaire sur la période."] })).toContain(
      "Publiez le planning",
    );
  });

  it("aucun conseil à côté : une raison inconnue reste seule, une raison absente a une phrase générale", () => {
    expect(pourquoiManque({ warnings: ["Ventes non visibles avec votre rôle."] })).toBe(
      "Ventes non visibles avec votre rôle.",
    );
    expect(pourquoiManque({ warnings: [] })).toMatch(/pas encore reçu/);
  });

  it("la carte et le volet d'aide montrent la raison sans survol de la souris", () => {
    const card = readFileSync("src/components/finance/figure.tsx", "utf8");
    expect(card).toContain("Pourquoi ce chiffre manque ?");
    expect(card.match(/data-manque=/g)).toHaveLength(2);
    expect(readFileSync("src/components/help/page-help-panel.tsx", "utf8")).toContain("[data-manque]");
  });
});

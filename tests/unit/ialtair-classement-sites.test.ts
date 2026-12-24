/** « Quel restaurant gagne le plus ? » : classement des établissements (C19-169). */
import { describe, expect, it } from "vitest";
import { classerSites } from "@/lib/ialtair/classement-sites";
import { chiffre, type Bloc } from "@/lib/ialtair/reponse";

const TROP = "Chiffre trop beau, des achats manquent.";
const f = (key: string, unit: "EUR" | "percent", value: string | null) => ({
  figure: chiffre({
    key,
    label: key === "ratio" ? "Coût du personnel" : "Salaires",
    value,
    unit,
    formula: "test",
    sources: [],
    period: { from: "2026-11-01", to: "2026-11-30" },
    isDemo: false,
  }),
});
const site = (texte: string, euros: string | null, ratio: string | null): Bloc[] => [
  {
    sujet: "personnel",
    titre: "Test",
    texte,
    chiffres: [f("cout", "EUR", euros), f("ratio", "percent", ratio)],
  } as unknown as Bloc,
];
const plat = (b: Bloc) => (b.points ?? []).join(" / ").replace(/[\u202f\u00a0]/g, " ");

describe("classement des établissements", () => {
  it("classe sur le pourcentage, et sur les euros quand « la plus grosse » est demandée", () => {
    const deux = [site("grand", "1000", "35"), site("petit", "400", "39")];
    const ratio = classerSites(["Grand", "Petit"], deux, "quel restaurant a le meilleur cout du personnel", TROP);
    expect(ratio.map((b) => b.texte)).toEqual(["petit", "grand"]);
    expect(plat(ratio[0]!)).toBe("Coût du personnel, du plus haut au plus bas : Petit (39 %), Grand (35 %).");
    const euros = classerSites(["Grand", "Petit"], deux, "quel restaurant a la plus grosse masse salariale", TROP);
    expect(euros.map((b) => b.texte)).toEqual(["grand", "petit"]);
    expect(plat(euros[0]!)).toContain("Grand (1 000,00 €), Petit (400,00 €)");
  });
  it("ne classe jamais un établissement dont des achats manquent, ni un établissement sans chiffre", () => {
    const xs = classerSites(
      ["A", "B", "C", "D"],
      [site(`${TROP} a`, "900", "90"), site("b", "500", "50"), site("c", null, null), site("d", "600", "60")],
      "quel restaurant a la meilleure marge",
      TROP,
    );
    expect(xs.map((b) => b.texte)).toEqual(["d", "b", `${TROP} a`, "c"]);
    expect(plat(xs[0]!)).toBe(
      "Coût du personnel, du plus haut au plus bas : D (60 %), B (50 %). / Non classé, des achats manquent : A. / Sans chiffre connu : C.",
    );
  });
  it("laisse les réponses telles quelles quand aucun chiffre n'est connu", () => {
    const rien = [site("a", null, null), site("b", null, null)];
    expect(classerSites(["A", "B"], rien, "quel restaurant gagne le plus", TROP)).toEqual(rien.flat());
  });
});

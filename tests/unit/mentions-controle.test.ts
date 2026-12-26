import { describe, expect, it } from "vitest";
import { mentionInvraisemblable } from "@/lib/team/mentions-controle";

/** C07-135 : ces mentions partent sur les contrats et les DPAE. */
describe("Mentions employeur : valeurs invraisemblables", () => {
  it("un nom demande des lettres", () => {
    for (const v of ["0", "-5", "12,345", "A.", "🍷"])
      expect(mentionInvraisemblable({ representativeName: v }, {}), v).toMatch(/^Nom du représentant/);
    for (const v of ["Li", "Zoé Fictive", "O'Neil-Dupré", "王 小明"])
      expect(mentionInvraisemblable({ representativeName: v }, {}), v).toBeNull();
    expect(mentionInvraisemblable({ pensionFund: "B2V" }, {})).toBeNull();
  });

  it("le numéro URSSAF n'a que des chiffres, espacés ou non", () => {
    for (const v of ["117 000000 123456789", "750-1234567", "117"])
      expect(mentionInvraisemblable({ urssafNumber: v }, {}), v).toBeNull();
    for (const v of ["abc", "-5", "117000 b", "1e9"])
      expect(mentionInvraisemblable({ urssafNumber: v }, {}), v).toMatch(/chiffres seulement/);
  });

  it("une ancienne valeur ne bloque pas le reste, un champ vidé non plus", () => {
    expect(
      mentionInvraisemblable({ urssafNumber: "abc", rcsCity: "Lyon" }, { urssafNumber: "abc", rcsCity: "Paris" }),
    ).toBeNull();
    expect(mentionInvraisemblable({ representativeName: null, urssafNumber: "" }, { urssafNumber: "117" })).toBeNull();
  });

  it("le secteur de mobilité peut être une liste de départements", () => {
    expect(mentionInvraisemblable({ mobilityArea: "75, 92, 93" }, {})).toBeNull();
  });
});

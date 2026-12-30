import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { suiteDuRegistre } from "@/lib/ialtair/registres-suite";

describe("IA.LTAIR et le HACCP, tour 155", () => {
  it.each([
    ["il reste combien de controles avant la fermeture", "combien de controles haccp a faire"],
    ["qui a refuse la livraison de lundi", "les receptions refusees lundi"],
    ["le poisson livre ce matin etait a combien", "les receptions de poisson"],
    ["retrouve le lot du saumon de vendredi", "les etiquettes de saumon de vendredi"],
    ["la hotte a ete faite quand la derniere fois", "quand on a nettoye la hotte"],
    ["on a eu combien d ecarts cette annee", "les ecarts haccp cette annee"],
    ["quel mois a eu le plus d ecarts", "les ecarts haccp par mois"],
    ["combien on a refroidi de plats hier", "les refroidissements hier"],
    ["l huile est a 24 je la change", "l huile a 24 % je la change"],
    ["le registre des allergenes est a jour", "les allergenes sont a jour"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it("« et une sonde ? » garde le geste, même après un guide de l'hygiène", () => {
    expect(suiteDuRegistre("et une sonde", "comment supprimer un frigo", true)).toBe("comment supprimer une sonde");
    expect(suiteDuRegistre("et une sonde", "comment retirer un frigo", false)).toBe("comment retirer une sonde");
  });

  it("« par qui ? » et « et avant ? » restent sur le registre lu", () => {
    expect(suiteDuRegistre("par qui", "quand on a nettoye la hotte", true)).toBe("qui a nettoye la hotte");
    expect(suiteDuRegistre("et avant", "quand on a change l huile", true)).toBe(
      "les controles d huile des 30 derniers jours",
    );
  });
});

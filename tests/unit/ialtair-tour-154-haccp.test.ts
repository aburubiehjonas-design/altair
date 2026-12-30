import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { suiteDuRegistre } from "@/lib/ialtair/registres-suite";

describe("IA.LTAIR et le HACCP, tour 154", () => {
  it.each([
    ["quel plat on a controle hier", "les controles de plats hier"],
    ["quand est ce qu on a valide le pms", "le pms est valide"],
    ["les sondes sont a combien", "les sondes marchent"],
    ["polarite de l huile", "les controles d huile"],
    ["quel est le taux de reussite des controles", "notre taux de conformite haccp du mois"],
    ["note mon hygiene sur 100", "on est pret pour un controle"],
    ["les ecarts jamais traites", "quels ecarts restent a traiter"],
    ["qui doit traiter les ecarts", "quels ecarts restent a traiter"],
    ["quand est ce qu on doit reverifier les thermometres", "quels thermometres sont a verifier"],
    ["est ce que les etiquettes perimees ont ete jetees", "quels produits sont a jeter"],
    ["le dossier de novembre", "telecharger le dossier haccp de novembre"],
    ["comment changer les plages de temperature", "comment changer la temperature d un frigo"],
    ["comment mettre le restaurant ferme", "comment indiquer un jour de fermeture"],
    ["retirer une sonde", "comment supprimer une sonde"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it("la suite garde le geste ou le registre", () => {
    expect(suiteDuRegistre("et une sonde", "comment ajouter un frigo", false)).toBe("comment ajouter une sonde");
    expect(suiteDuRegistre("et le salaire", "comment creer un poste", false)).toBeNull();
    expect(suiteDuRegistre("il manque quoi", "le pms est valide")).toBe("le pms est valide");
  });
});

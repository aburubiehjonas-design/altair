import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { suiteDuRegistre } from "@/lib/ialtair/registres-suite";

describe("IA.LTAIR et le HACCP, tour 157", () => {
  it.each([
    ["le frigo a combien ce matin", "les temperatures du frigo ce matin"],
    ["le frigo du bar etait a combien hier soir", "les temperatures du frigo du bar hier soir"],
    ["qui doit s occuper des ecarts ouverts", "quels ecarts restent a traiter"],
    ["les plats chauds de midi etaient a combien", "les controles de plats ce midi"],
    ["quels produits on a decongeles cette semaine", "les decongelations cette semaine"],
    ["la decongelation du saumon finit quand", "la decongelation du saumon"],
    ["on a ouvert combien de produits aujourd hui", "les produits ouverts"],
    ["etiquette perdue sur un bac de sauce", "une etiquette illisible"],
    ["quels controles a l ouverture", "les listes de controle d ouverture"],
    ["on est ferme lundi faut il faire les releves", "comment indiquer un jour de fermeture"],
    ["pendant les vacances on fait quoi des releves", "comment indiquer un jour de fermeture"],
    ["le lave vaisselle est a combien", "temperature du lave vaisselle"],
    ["comment nettoyer une planche a decouper", "desinfecter une planche a decouper"],
    ["combien de personnes ont signe les regles d hygiene", "qui n a pas signe les regles d hygiene"],
    ["telecharge le dossier pour le controle", "ou est le dossier haccp"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it("les suites du dernier écart et du bilan", () => {
    expect(suiteDuRegistre("il est regle", "le dernier ecart c etait quoi")).toBe("le dernier ecart");
    expect(suiteDuRegistre("compare avec octobre", "le bilan haccp de novembre")).toBe("le bilan haccp de octobre");
    expect(suiteDuRegistre("compare avec lyon", "le bilan haccp de novembre")).not.toBe("le bilan haccp de lyon");
  });
});

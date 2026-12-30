import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { lirePeriode } from "@/lib/ialtair/periode";
import { registreDemande } from "@/lib/ialtair/registres";
import { suiteDuRegistre } from "@/lib/ialtair/registres-suite";

describe("IA.LTAIR et le HACCP, tour 152", () => {
  it.each([
    ["la tracabilite de novembre", "et en octobre", "la tracabilite en octobre"],
    [
      "les verifications de thermometres de decembre",
      "et en novembre",
      "les verifications de thermometres en novembre",
    ],
    ["les etiquettes du 24 decembre", "et le 23", "les etiquettes faites le 23"],
    [
      "les listes de controle du mois dernier",
      "lesquelles etaient non conformes",
      "les checklists non conformes du mois dernier",
    ],
    ["les ecarts de novembre", "lesquels sont encore ouverts", "les ecarts ouverts de novembre"],
    ["les ecarts ouverts de novembre", "et en octobre", "les ecarts ouverts en octobre"],
    ["les ecarts de novembre", "et le mois d avant", "les ecarts octobre"],
    ["les ecarts de janvier 2026", "et le mois d avant", "les ecarts decembre 2025"],
    ["les receptions du mois", "et le mois d avant", "quelles receptions recues mois dernier"],
    ["les refroidissements de novembre", "et le 12", "les refroidissements du 12"],
    ["les nettoyages de demain", "et apres demain", "les nettoyages d apres demain"],
    ["les receptions de novembre", "lesquelles ont ete refusees", "quelles livraisons ont ete refusees de novembre"],
    ["les receptions de novembre", "et de maree", "les receptions de maree de novembre"],
    ["les releves de novembre", "du frigo cuisine", "les temperatures du frigo cuisine de novembre"],
  ])("« %s » puis « %s »", (avant, suite, attendu) => {
    expect(suiteDuRegistre(suite, avant)).toBe(attendu);
  });

  it.each([
    ["les nettoyages d apres demain", "a_nettoyer"],
    ["les controles depuis lundi", "bilan"],
    ["les ecarts depuis le 1er novembre", "ecarts"],
    ["les ecarts des 3 derniers mois", "ecarts"],
    ["les etiquettes du week end dernier", "etiquettes"],
  ])("« %s »", (question, registre) => {
    expect(registreDemande(question)).toBe(registre);
  });

  it.each([
    ["le menage de la semaine derniere", "les nettoyages de la semaine derniere"],
    ["les releves bancaires du mois dernier", "les mouvements bancaires du mois dernier"],
    ["les releves d heures de novembre", "les heures travaillees de novembre"],
  ])("« %s » est réécrit", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it("un relevé de banque sans date garde son aide", () => {
    expect(enClair("releve bancaire", true)).toBeNull();
  });

  it("« entre le 5 et le 12 » couvre les huit jours (C01-562)", () => {
    expect(lirePeriode("les ecarts entre le 5 et le 12", "2026-12-29")?.entiere).toEqual({
      from: "2026-12-05",
      to: "2026-12-12",
    });
  });

  it("le jour des livraisons n'est pas celui des ventes", () => {
    expect(enClair("quel jour on recoit le plus de livraisons", true)).toBe("les receptions par jour de la semaine");
    expect(enClair("quel jour on vend le plus", true)).toBeNull();
  });
});

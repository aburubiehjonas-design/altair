import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mentionsHref, splitMentions } from "@/lib/team/contract-mentions";
import { contractMentionsMissing } from "@/lib/team/documents";

// Audit 360° C07-100 : « À compléter » ouvre l'onglet où l'information se saisit. Données fictives.
const vide = {
  representativeName: null,
  urssaf: null,
  urssafNumber: null,
  siret: null,
  siren: null,
  address: null,
  city: null,
};
const complet = {
  representativeName: "Camille Test",
  urssaf: "Île-de-France",
  urssafNumber: "1",
  siret: "1",
  siren: "1",
  address: "1 rue Test",
  city: "Paris",
};
const fiche = "/administration/etablissements/e1";

describe("mentions des contrats : où les compléter", () => {
  it("SIRET ou adresse seuls : onglet Identité", () => {
    expect(mentionsHref("e1", contractMentionsMissing({ ...complet, siret: null, siren: null }))).toBe(fiche);
    // L'URSSAF se déduit du code postal : sans adresse, elle ne se réclame pas dans « Employeur ».
    const sansAdresse = contractMentionsMissing({ ...complet, address: null, city: null, urssaf: null });
    expect(splitMentions(sansAdresse).employeur).toEqual([]);
    expect(mentionsHref("e1", sansAdresse)).toBe(fiche);
  });

  it("représentant, URSSAF ou tout à la fois : onglet Employeur", () => {
    expect(mentionsHref("e1", contractMentionsMissing({ ...complet, urssaf: null }))).toBe(`${fiche}?onglet=employeur`);
    expect(mentionsHref("e1", contractMentionsMissing(vide))).toBe(`${fiche}?onglet=employeur`);
    expect(mentionsHref("e1", [])).toBe(`${fiche}?onglet=employeur`);
  });

  it("aucune information perdue entre les deux onglets, et l'onglet Employeur n'a pas de champ SIRET", () => {
    const tout = contractMentionsMissing(vide);
    const { identite, employeur } = splitMentions(tout);
    expect([...identite, ...employeur].sort()).toEqual([...tout].sort());
    const form = readFileSync("src/app/(app)/equipe/employeur/employer-form.tsx", "utf8");
    expect(form).toMatch(/OWN_FIELDS = new Set<keyof V>\(\["siret", "apeCode", "addressLine"/);
  });
});

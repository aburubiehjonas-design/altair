import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { registreDemande } from "@/lib/ialtair/registres";
import { usageDemande } from "@/lib/ialtair/usages";

/** Tour 146 : heures de relevé, nettoyages de demain, analyse positive et mots de tous les jours. */
describe("questions de cuisine, tour 146", () => {
  it.each([
    ["a quelle heure on releve les temperatures", "heures"],
    ["les heures des releves de temperature", "heures"],
    ["le plan de nettoyage de demain", "a_nettoyer"],
    ["les nettoyages prevus demain", "a_nettoyer"],
    ["quels nettoyages demain", "a_nettoyer"],
    ["qu est ce qu on nettoie demain", "a_nettoyer"],
    ["on nettoie quoi demain", "a_nettoyer"],
    ["quoi nettoyer demain", "a_nettoyer"],
  ])("%s", (question, registre) => {
    expect(registreDemande(question)).toBe(registre);
  });

  it.each(["a quelle heure on ouvre", "le planning de demain", "nettoyer les vitres demain"])(
    "« %s » garde sa réponse",
    (question) => {
      expect(["heures", "a_nettoyer"]).not.toContain(registreDemande(question));
    },
  );

  it.each([
    ["quand etalonner les sondes", "comment verifier qu un thermometre est juste"],
    ["la sonde n est pas etalonnee", "comment verifier qu un thermometre est juste"],
    ["le taux de conformite du mois", "notre taux de conformite haccp du mois"],
    ["quelle temperature pour frire", "temperature de l huile de friture"],
    ["les temperatures de reception hors limites", "quelles livraisons ont ete refusees"],
  ])("%s, en clair", (question, attendu) => {
    expect(enClair(question, true)).toBe(attendu);
    expect(enClair(attendu, true) ?? attendu).toBe(attendu);
  });

  it.each([
    "listeria dans une analyse",
    "analyse positive a la salmonelle",
    "que faire si une analyse est non conforme",
  ])("%s (C01-548)", (question) => {
    const dit = usageDemande(enClair(question, true) ?? question);
    expect(dit?.titre).toBe("Une analyse du laboratoire non conforme");
    expect(dit?.texte).toMatch(/DDPP est obligatoire/);
  });

  it("« les analyses non conformes » reste la liste", () => {
    expect(registreDemande(enClair("les analyses non conformes", true)!)).toBe("analyses");
  });
});

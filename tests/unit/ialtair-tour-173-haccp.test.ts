import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { registreDemande } from "@/lib/ialtair/registres";
import { sansSite } from "@/lib/ialtair/registres-suite";

describe("IA.LTAIR, tour 173 : l'hygiène de plusieurs restaurants (C01-642)", () => {
  it.each([
    "quel restaurant a le plus d ecarts",
    "quel restaurant est le plus en retard sur l hygiene",
    "quel restaurant n a pas fait ses releves",
    "dans quel restaurant y a t il le plus de non conformites",
    "compare l hygiene de mes restaurants",
    "ecarts par restaurant",
    "quel restaurant a eu le plus d ecarts le mois dernier",
  ])("« %s » compare les restaurants", (q) => expect(registreDemande(q)).toBe("groupe"));

  it.each([
    "quel restaurant vend le plus",
    "quel restaurant a le plus d ecarts de caisse",
    "quel restaurant a la meilleure note d hygiene",
    "quel restaurant n a pas fait ses releves hier",
    "score haccp de chaque restaurant",
  ])("« %s » garde sa réponse", (q) => expect(registreDemande(q)).not.toBe("groupe"));
});

describe("IA.LTAIR, tour 173 : le nom du restaurant dans la phrase (C01-643)", () => {
  it.each([
    ["les ecarts ouverts de la brasserie demo", "les ecarts ouverts"],
    ["les huiles du cafe demo", "les huiles"],
    ["le cafe demo est pret pour un controle", "on est pret pour un controle"],
  ])("« %s »", (q, attendu) => expect(sansSite(q, ["brasserie demo", "cafe demo"])).toBe(attendu));
});

describe("IA.LTAIR, tour 173 : registres dits en deux mots (C01-644)", () => {
  it.each([
    ["ecarts ouverts", "quels ecarts sont ouverts"],
    ["dossier haccp du cafe demo", "comment preparer le dossier haccp"],
    ["le nettoyage", "le nettoyage est fait"],
    ["copier le plan de nettoyage dans l autre restaurant", "comment copier les reglages d un restaurant"],
    ["quel restaurant a la meilleure note d hygiene", "quel est notre niveau alim confiance"],
  ])("« %s »", (q, attendu) => {
    expect(enClair(q, true)).toBe(attendu);
    expect(enClair(attendu, true) ?? attendu).toBe(attendu);
  });
});

import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { registreDemande } from "@/lib/ialtair/registres";
import { petitAccident } from "@/lib/ialtair/urgences";

const BLESSEE = "Une personne blessée ou qui va mal";

describe("IA.LTAIR, tour 175 : remarques du contre-audit sur la PR 3130", () => {
  it.each([
    ["l os de la cheville sort", BLESSEE],
    ["on voit l os", BLESSEE],
    ["entorse il a le pied tout froid", BLESSEE],
    ["entorse je mets du froid", "Une entorse"],
    ["entorse mettre de la glace froide", "Une entorse"],
    ["on voit l os du gigot", undefined],
  ])("« %s » (C01-647)", (q, titre) => expect(petitAccident(q)?.titre).toBe(titre));

  it.each([
    ["dlc secondaire", "c est quoi la dlc secondaire"],
    ["dlc secondaire du lait", "c est quoi la dlc secondaire"],
    ["le bar doit faire haccp", "haccp obligatoire"],
  ])("« %s » (C01-648, C01-650)", (q, attendu) => {
    expect(enClair(q, true)).toBe(attendu);
    expect(enClair(attendu, true) ?? attendu).toBe(attendu);
  });

  it("compare les relevés en retard (C01-649)", () =>
    expect(registreDemande("quel restaurant a le plus de releves en retard")).toBe("groupe"));
});

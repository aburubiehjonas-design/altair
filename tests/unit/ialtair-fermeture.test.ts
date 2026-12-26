import { describe, expect, it } from "vitest";
import { fermetureDemandee, phraseDeFermeture, suiteDeFermeture } from "@/lib/ialtair/fermeture";

/** La lecture d'une fermeture (audit 360°, CA15-78). */
describe("fermetureDemandee", () => {
  it.each([
    ["fermeture de 8 jours a paques combien de ventes perdues", { jours: 8 }],
    ["fermer le 31 decembre au soir", { service: "soir" }],
    ["est ce que j ai interet a fermer en fevrier", {}],
    ["si je ferme le 31", { quantieme: 31 }],
    ["fermer les lundis de janvier me coute combien", { semaine: [0] }],
    ["fermer les lundis et mardis de janvier", { semaine: [0, 1] }],
    ["fermer une huitaine en fevrier", { jours: 8 }],
    ["si je ferme quelques jours en mars", { flou: true }],
    ["vingt-et-un jours de fermeture en aout", { jours: 21 }],
  ])("%s", (texte, lu) => {
    const sans = "semaine" in lu ? texte.replace(/mardis de janvier$/, "mardis de janvier quelle perte") : texte;
    expect(fermetureDemandee(sans)).toEqual({ genre: "fermer", ...lu });
  });
  it.each([
    "on est ferme deux jours par semaine",
    "fermeture de caisse il manque 20 euros",
    "le frigo ferme mal",
    "est ce que je dois fermer le 1er janvier",
    "quand est ce qu on ferme en janvier",
    "si je ferme le lundi je perds combien",
    "comment prevenir les clients d une fermeture de 8 jours",
    "les salaries sont payes pendant la fermeture de trois semaines",
  ])("%s : autre question", (texte) => expect(fermetureDemandee(texte)).toBeNull());
  it("la question suivante change un seul mot", () => {
    const lundis = fermetureDemandee("fermer les lundis de janvier me coute combien")!;
    const mardis = suiteDeFermeture("et le mardi", lundis)!;
    expect(mardis).toEqual({ genre: "fermer", semaine: [1] });
    expect(fermetureDemandee(phraseDeFermeture(mardis))).toEqual(mardis);
    expect(suiteDeFermeture("et deux semaines", { genre: "fermer", jours: 5 })).toEqual({ genre: "fermer", jours: 14 });
    expect(suiteDeFermeture("et le midi", { genre: "fermer", service: "soir" })).toEqual({
      genre: "fermer",
      service: "midi",
    });
    expect(suiteDeFermeture("et la marge", { genre: "fermer", jours: 5 })).toBeNull();
  });
});

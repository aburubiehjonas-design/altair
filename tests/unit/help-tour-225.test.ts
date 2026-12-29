import { describe, expect, it } from "vitest";
import { helpEmergency } from "@/lib/help/urgence";
import { autreLangue } from "@/lib/search/autre-langue";
import { emergencyFor } from "@/lib/search/secours";

const FUMEE = "De la fumée ou une odeur de brûlé";
const CHUTE = "Une personne blessée ou qui va mal";
const VIE = "Une personne ne réagit plus";
const POISON = "Un produit chimique avalé, respiré ou reçu";
const BRULURE = "Une brûlure";
const FEU = "Un feu en cuisine";

describe("tour 225 : les urgences qui manquaient dans les autres langues (CA17-17)", () => {
  it.each([
    ["there is smoke in the kitchen", FUMEE],
    ["the oven is smoking", FUMEE],
    ["hay humo en la cocina", FUMEE],
    ["há fumo na cozinha", FUMEE],
    ["دخان في المطبخ", FUMEE],
    ["厨房冒烟", FUMEE],
    ["রান্নাঘরে ধোঁয়া", FUMEE],
    ["சமையலறையில் புகை வருகிறது", FUMEE],
    ["he fell and hit his head", CHUTE],
    ["my colleague slipped in the kitchen", CHUTE],
    ["se ha caído por la escalera", CHUTE],
    ["caiu da escada", CHUTE],
    ["سقط من الدرج", CHUTE],
    ["他摔倒了", CHUTE],
    ["সে সিঁড়ি থেকে পড়ে গেছে", CHUTE],
    ["அவர் கீழே விழுந்தார்", CHUTE],
    ["not moving", VIE],
    ["he fell and is not moving", VIE],
    ["no se mueve", VIE],
    ["ele não se mexe", VIE],
    ["لا يتحرك", VIE],
    ["他不动了", VIE],
    ["he drank bleach", POISON],
    ["bleach in my eye", POISON],
    ["ha bebido lejía", POISON],
    ["bebeu lixívia", POISON],
    ["他喝了漂白水", POISON],
    ["شرب مبيض", POISON],
    ["my hand is burned", BRULURE],
    ["the fryer is burning", FEU],
    ["fire", FEU],
    ["help fire", FEU],
    ["fuego en la cocina", FEU],
    ["fogo na cozinha", FEU],
    ["手被割了", "Une coupure"],
  ])("« %s »", (q, titre) => {
    for (const e of [helpEmergency(q), emergencyFor(q)]) {
      expect(e?.title).toBe(titre);
      expect(e?.dite?.texte).toMatch(/\b1[58]\b/);
    }
  });

  it("chaque numéro de la consigne traduite est aussi à toucher", () => {
    for (const q of ["there is smoke in the kitchen", "he fell down", "he drank bleach"]) {
      const e = emergencyFor(q)!;
      for (const n of e.dite!.texte.match(/\b1[578]\b|\b112\b|01 40 05 48 48/g)!)
        expect(
          e.numbers.map((x) => x.replace(/\s/g, "")),
          q,
        ).toContain(n.replace(/\s/g, ""));
    }
  });

  it.each([
    "vin Fogo",
    "ticket fire",
    "chef Fuego absent",
    "can i smoke in the restaurant",
    "smoked salmon",
    "cómo te llamas",
    "se ha caído el plato",
    "el sistema se ha caído",
    "sales fell last week",
    "机器不动了",
    "soap for the dishwasher",
    "he is smoking outside",
  ])("pas une urgence : « %s »", (q) => expect(helpEmergency(q)?.dite).toBeUndefined());

  it.each([
    ["lui tombé pas bouger", VIE],
    ["madame pas respirer", VIE],
    ["collègue tombé", CHUTE],
  ])("français hésitant : « %s »", (q, titre) => expect(helpEmergency(q)?.title).toBe(titre));

  it.each([
    ["can you tell me how the wine list is printed", "en"],
    ["what is the menu of the day", "en"],
    ["cómo puedo hacer una foto del plato", "es"],
    ["como posso fazer uma foto do prato", "pt"],
  ])("« %s » : pas comprise, mais dite dans la langue avec le 112", (q, langue) => {
    const lue = autreLangue(q);
    expect([lue?.langue, lue?.fr, lue?.danger]).toEqual([langue, null, false]);
    expect(lue!.dit).toContain("112");
  });

  it.each(["The Fork", "Le Comptoir du Marché", "vin de Porto", "La Casa del Sol", "Café do Porto", "menu lunch"])(
    "« %s » reste une recherche",
    (q) => expect(autreLangue(q)).toBeNull(),
  );
});

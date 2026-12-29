/** IA.LTAIR : questions neuves des tours 158 à 160. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { calculette } from "@/lib/ialtair/calculette";
import { relireSuite } from "@/lib/ialtair/suites";
import { reposer } from "@/lib/ialtair/tournures";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let T: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs[0]!;
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-158");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
  await createEstablishment(T.ctx, { companyId, name: "Bistrot Gare" });
});
afterAll(() => pool.end());

describe("IA.LTAIR, tour 158", () => {
  it.each([
    [["Mon serveur m'a prévenu qu'il sera en retard d'une heure"], "Une personne manque aujourd'hui"],
    [
      ["Je dois donner un planning combien de jours avant ?", "et si je le change la veille ?"],
      "Prévenir l'équipe de ses horaires",
    ],
    [["La DLC du jambon est passée d'un jour", "et si c'est une DDM ?"], "DDM dépassée"],
    [["C'est quand la prochaine TVA ?", "combien je vais payer ?"], "TVA des ventes"],
    [["Quel prix pour un burger maison ?", "avec 4 euros de matière ?"], "Prix de vente au repère"],
    [["Je peux ajouter un supplément pour le service ?"], "Un supplément pour le service"],
    [["Un client conteste l'addition", "il ne veut pas payer"], "Un client refuse de payer"],
    [["Une table réserve pour 12, je demande des arrhes ?"], "Demander un acompte à un groupe"],
    [
      ["Une table réserve pour 12, je demande des arrhes ?", "ils annulent, je les garde ?"],
      "Acompte ou arrhes d'un client",
    ],
    [["On a perdu un carton de vin"], "Déclarer une perte ou une casse"],
    [["Et la TVA sur le vin ?"], "Taux de TVA"],
    [["Un salarié demande un acompte de 300 euros"], "Acompte ou avance sur salaire"],
  ])("%j", async (questions, titre) => {
    expect((await poser(...questions)).titre).toBe(titre);
  });

  it("deux adresses nommées sont comparées", async () => {
    expect((await poser("Le chiffre du café par rapport au bistrot")).portee).toMatch(/tous les établissements/);
  });

  it("un record de ventes, puis en couverts", () => {
    const suite = (derniere: string) =>
      relireSuite("et en couverts", {
        sujets: ["ventes_detail"],
        question: derniere,
        derniere,
        quand: "",
        produit: null,
      });
    expect(suite("quel jour j ai fait mon record de ventes")).toBe("quel jour j ai eu le plus de couverts cette annee");
    expect(suite("ventes par canal")).not.toBe("quel jour j ai eu le plus de couverts cette annee");
  });

  it("« perdre un client » ou « un proche » n'est pas une perte de stock", () => {
    expect(reposer("on a perdu un client")).not.toBe("noter une perte");
    expect(reposer("on a perdu deux bouteilles de vin")).toBe("noter une perte");
  });
});

describe("IA.LTAIR, tour 159", () => {
  it.each([
    [["Il me faut quoi pour embaucher un étranger ?"], "Embaucher une personne étrangère"],
    [["Mon commis a eu un accident de scooter en venant", "je dois le déclarer ?"], "Un accident de trajet"],
    [["Un salarié peut travailler 7 jours de suite ?", "et 6 jours ?"], "Travailler plus de six jours de suite"],
    [["Je peux recongeler de la viande ?"], "Recongeler un produit"],
    [["Je peux recongeler de la viande ?", "et si elle est cuite ?"], "Congeler un produit décongelé, une fois cuit"],
    [["À quelle température je garde la soupe ?"], "Garder une soupe pendant le service"],
    [["L'eau est coupée", "je peux ouvrir ce soir ?"], "Plus d'eau au restaurant"],
    [["Comment avoir plus de monde le midi ?", "et le lundi soir ?"], "Remplir un service calme"],
    [["Je peux mettre de la musique dans le restaurant ?", "ça coûte combien ?"], "Le prix de la musique"],
    [["Tu peux te tromper ?", "comment tu calcules ?"], "Ce que je sais faire"],
  ])("%j", async (questions, titre) => {
    expect((await poser(...questions)).titre).toBe(titre);
  });

  it("sept jours de suite : jamais un oui sans condition", async () => {
    const b = await poser("Un salarié peut travailler 7 jours de suite ?");
    expect(b.certitude).toBe("partielle");
    expect(b.texte).toMatch(/seulement si chaque semaine, du lundi au dimanche, garde son repos/);
  });

  it("un loyer ou des ventes donnés : le calcul au repère", () => {
    expect(calculette("mon loyer est de 4000 euros il me faut quel chiffre")?.texte).toMatch(
      /^Au moins 40\s000,00\s€ HT.*66\s666,67\s€/,
    );
    expect(calculette("je fais 50000 euros par mois je peux payer combien de salaries")?.texte).toMatch(
      /^Environ 17\s500,00\s€ par mois/,
    );
    expect(calculette("mon loyer est de 0 euros il me faut quel chiffre")).toBeNull();
    expect(calculette("mon loyer est de 4000 euros")).toBeNull();
  });

  it("les salaires sont une charge, le dessert reste le dessert", () => {
    expect(reposer("les salaires me coutent combien par mois")).toBe("combien me coutent les salaires par mois");
    expect(reposer("quels controles il me reste a faire aujourd hui")).toBe("controles a faire aujourd hui");
    const suite = (texte: string, sujet: "ca" | "personnel", derniere: string, produit: string | null) =>
      relireSuite(texte, { sujets: [sujet], question: derniere, derniere, quand: "novembre", produit });
    expect(suite("et le moins vendu", "ca", "dessert le plus vendu", "dessert")).toBe(
      "dessert le moins vendu novembre",
    );
    expect(suite("c est trop", "personnel", "combien me coutent les salaires", null)).toBe(
      "ma masse salariale est trop haute novembre",
    );
  });
});

describe("IA.LTAIR, tour 160", () => {
  it.each([
    [["Mon chef crie sur les autres"], "Un salarié qui crie sur les autres"],
    [["Mon congélateur est monté à -10", "je garde les produits ?"], "Des surgelés qui ont fondu"],
    [["J'ai cuit un poulet hier, je peux le servir ce midi ?"], "Servir un plat cuit la veille"],
    [["Je dois garder un échantillon des plats ?"], "Plats témoins"],
    [["J'ai une facture que je ne peux pas payer"], "Une facture que vous ne pouvez pas payer"],
    [["Un client est arrivé avec 30 minutes de retard"], "Un client en retard à sa réservation"],
    [["On a oublié la commande d'une table"], "Une commande oubliée"],
    [["Je veux vendre mon restaurant"], "Vendre votre restaurant"],
    [["Explique-moi la marge brute", "la mienne est à combien ?"], "Marge brute"],
  ])("%j", async (questions, titre) => {
    expect((await poser(...questions)).titre).toBe(titre);
  });

  it("servir un client n'est pas servir un plat de la veille", () => {
    expect(reposer("je peux servir un client ivre")).not.toBe("servir un plat cuit la veille");
    expect(reposer("servir du poulet cuit hier")).toBe("servir un plat cuit la veille");
  });
});

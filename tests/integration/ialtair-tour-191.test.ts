/** IA.LTAIR : tour 191, les arnaques et la suite d'une conversation. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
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
const suite = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let blocs: Awaited<ReturnType<typeof repondre>>["blocs"] = [];
  for (const q of questions) {
    const r: Awaited<ReturnType<typeof repondre>> = await repondre(
      T.ctx,
      q,
      vue,
      avant,
      new Date("2026-12-24T11:00:00Z"),
    );
    avant = r.contexte;
    blocs = r.blocs;
  }
  return blocs;
};
const poser = (q: string) => suite(q);

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-191");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(async () => {
  await pool.end();
});

describe("IA.LTAIR, tour 191", () => {
  it.each([
    [["Mail suspect de la banque"], "Un message suspect"],
    [["La banque m'appelle pour un code"], "Un message suspect"],
    [["On me demande de payer par sms, arnaque ?"], "Un message suspect"],
    [["Sms bizarre des impots"], "Un message suspect"],
    [["Ma TVA c'est pour quand"], "Prochaines dates : TVA"],
    [["Lequel de mes fournisseurs augmente le plus", "Je peux négocier comment"], "Négocier avec un fournisseur"],
    [["J'ai combien de réservations ce week-end", "Faut que je rappelle les gens"], "Réduire les tables non venues"],
    [["Quel est mon plat le moins rentable", "Par quoi le remplacer"], "Remplacer un plat"],
    [["Je veux embaucher un serveur", "Faut combien de ventes en plus"], "Simuler une embauche"],
    [["Je veux embaucher un serveur", "Je fais quels papiers"], "Embaucher quelqu'un"],
    [["Je veux embaucher un serveur", "Et pour un extra"], "Les papiers d'un extra"],
    [["Quelle température pour la viande", "Et si c'est au-dessus"], "Un appareil froid à vérifier"],
    [["Quelle température pour la viande", "Combien de temps max"], "Un plat hors du froid"],
    [["Je dois lui payer des heures sup", "À combien"], "Heures supplémentaires"],
    [["Je dois payer un salarié en arrêt maladie", "Et si ça dure un mois"], "Payer un salarié en arrêt maladie"],
    [["Mon food cost est à combien", "Ça me ferait gagner combien"], "Coût matière : 1 point de moins"],
  ])("%j : %s", async (questions, titre) => {
    expect((await suite(...questions))[0]?.titre).toBe(titre);
  });

  it("« il reste qui ? » après les congés garde la semaine demandée", async () => {
    const [b] = await suite("Qui est en congé la semaine prochaine", "Il reste qui en salle");
    expect(b?.sujet).toBe("equipe_jour");
    expect(b?.portee).toContain("du 28 décembre 2026 au 3 janvier 2027");
  });

  it("« on était trop » après le personnel parle du personnel, et non des couverts", async () => {
    const [b] = await suite("La masse salariale d'hier", "On était trop");
    expect(b?.sujet).toBe("personnel");
    expect(b?.portee).toContain("mercredi 23 décembre 2026");
  });

  // Un mot « bizarre » près de « j'appelle » : le produit ou l'appareil passe avant l'arnaque.
  it.each([
    "La viande a une odeur bizarre j'appelle le fournisseur",
    "Le poisson a une couleur bizarre j'appelle qui",
    "La bière a un goût bizarre j'appelle le brasseur",
    "Un lot de saumon suspect j'appelle qui",
    "Le jambon est bizarre on appelle qui",
    "La tablette affiche un message bizarre",
    "Le lien de réservation est bizarre",
    "Bizarre un appel de table qui sonne",
  ])("%s : pas un message suspect", async (question) => {
    expect((await poser(question)).map((b) => b.titre)).not.toContain("Un message suspect");
  });

  it.each([
    "La viande a une odeur bizarre j'appelle le fournisseur",
    "Le poisson a une couleur bizarre j'appelle qui",
    "Un lot de saumon suspect j'appelle qui",
    "Le jambon est bizarre on appelle qui",
    "La viande est suspecte",
  ])("%s : ne pas servir", async (question) => {
    expect((await poser(question))[0]?.texte).toMatch(/jetez|ne (?:le |la )?serv/i);
  });

  it.each([
    "J'ai eu un appel bizarre de la banque",
    "Quelqu'un m'a appelé c'est une arnaque",
    "Un faux conseiller m'appelle",
  ])("%s : un message suspect", async (question) => {
    expect((await poser(question))[0]?.titre).toBe("Un message suspect");
  });

  it("« mon serveur part en vacances vendredi » est une absence", async () => {
    expect((await poser("Mon serveur part en vacances vendredi"))[0]?.sujet).toBe("absences");
  });

  it("un avis louche n'est pas un message suspect", async () => {
    expect((await poser("J'ai reçu un message bizarre d'un client"))[0]?.titre).not.toBe("Un message suspect");
  });
});

describe("IA.LTAIR, tour 192", () => {
  it.each([
    [["Je veux passer mes plats à 1 euro de plus"], "Un euro de plus partout"],
    [["Je veux passer mes plats à 1 euro de plus", "Ça rapporte combien par mois"], "Simulation"],
    [["Je veux passer mes plats à 1 euro de plus", "Les clients vont râler"], "Un client trouve que c'est cher"],
    [["Ya un salarié qui part vendredi"], "Quand un salarié part"],
    [["Ya un salarié qui part vendredi", "Et ses congés pas pris"], "Les congés non pris au départ"],
    [["Je dois payer les congés à un salarié qui part"], "Les congés non pris au départ"],
    [["La livraison de ce matin était pas complète"], "Il manque des produits dans une livraison"],
    [
      ["La livraison de ce matin était pas complète", "Je paie toute la facture", "Je fais une réclamation comment"],
      "Il manque des produits dans une livraison",
    ],
    [["Mes ventes à emporter", "Et la part dans le total"], "Ventes par canal"],
    [["Combien de pourboires ce mois-ci", "Je les partage comment", "Faut les déclarer"], "Impôt sur les pourboires"],
    [["Qui est malade aujourd'hui", "Faut que je le remplace"], "Une personne manque aujourd'hui"],
    [["Combien d'annulations ce mois-ci", "Ça m'a coûté combien"], "Annulations en caisse"],
    [["C'est quoi mon plus gros problème en ce moment", "Je règle ça comment"], "À faire"],
  ])("%j : %s", async (questions, titre) => {
    expect((await suite(...questions))[0]?.titre).toBe(titre);
  });

  it("« un salarié part en vacances vendredi » reste une absence", async () => {
    expect((await poser("Un salarié part en vacances vendredi"))[0]?.sujet).toBe("absences");
  });

  it("« mes deux restos, lequel marche le mieux » compare les établissements, et non les services", async () => {
    expect((await poser("Mes deux restos lequel marche le mieux"))[0]?.sujet).toBe("ca");
  });

  it("« c'est mieux ou pas » après les couverts reste sur les couverts du même jour", async () => {
    const [b] = await suite("Combien j'ai fait de couverts dimanche", "C'est mieux ou pas");
    expect(b?.sujet).toBe("couverts");
    expect(b?.portee).toContain("dimanche 20 décembre 2026");
  });
});

describe("IA.LTAIR, tour 193", () => {
  it.each([
    [["J'ai deux tables de 15 samedi"], "Un groupe à recevoir"],
    [["J'ai deux tables de 15 samedi", "Faut combien de serveurs"], "L'équipe pour un groupe"],
    [["J'ai deux tables de 15 samedi", "Je leur demande un acompte"], "Demander un acompte à un groupe"],
    [["Mes salariés veulent être augmentés"], "Un salarié demande une augmentation"],
    [
      ["Mes salariés veulent être augmentés", "Si je donne 50 euros à chacun ça fait combien"],
      "Coût d'une augmentation",
    ],
    [["Quel taux de tva sur les plats"], "Taux de TVA"],
    [["Quel taux de tva sur les desserts"], "Taux de TVA"],
    [["Le client veut une facture avec tva", "Je mets quel taux"], "Taux de TVA"],
    [["Le client veut une facture avec tva", "Je mets quel taux", "Et s'il prend de l'alcool"], "Taux de TVA"],
    [["Le frigo est à 9 depuis ce matin", "Et si je le répare aujourd'hui"], "Un appareil froid à vérifier"],
    [["Je veux ouvrir le lundi", "Faut combien de clients pour que ça vaille le coup"], "Seuil de rentabilité"],
    [["J'ai trop de stock", "Je le passe comment"], "Stock en trop"],
  ])("%j : %s", async (questions, titre) => {
    expect((await suite(...questions))[0]?.titre).toBe(titre);
  });

  it("« combien de temps mon serveur a travaillé hier » donne des heures, et non les ventes", async () => {
    const [b] = await poser("Combien de temps mon serveur a travaillé hier");
    expect(b?.titre).toMatch(/^Heures de travail/);
    expect(b?.portee).toContain("mercredi 23 décembre 2026");
  });

  it("le taux de TVA change avec l'alcool", async () => {
    expect((await poser("Quel taux de tva sur les plats"))[0]?.texte).toContain("10 %");
    expect((await poser("Quel taux de tva sur le vin"))[0]?.texte).toContain("20 %");
  });

  it("« y aura du monde » après « préparer pour demain » parle de demain, et non de la semaine suivante", async () => {
    const [b] = await suite("Qu'est-ce que je dois préparer pour demain", "Y aura du monde");
    expect(b?.portee).toContain("vendredi 25 décembre 2026");
  });

  it("« combien de TVA sur les ventes » reste un montant", async () => {
    expect((await poser("Combien de TVA sur les ventes"))[0]?.titre).toBe("TVA des ventes");
  });
});

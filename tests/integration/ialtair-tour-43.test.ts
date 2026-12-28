/** IA.LTAIR : suites du contre-audit et questions neuves (audit 360°, tour 43, C15-390 à 398, CA15-69 à 73). Attendus posés à la main. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Bloc } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
const dire = async (question: string): Promise<Bloc> => {
  const b = (await repondre(A.ctx, question, vue, null, NOW)).blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour43");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour43 SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Café Test" })).id;
  await createEmployee(A.ctx, {
    establishmentId,
    team: "Cuisine",
    firstName: "Lou",
    birthName: "Fictif",
    contract: { kind: "cdi", startDate: "2026-03-02", position: "Commis", weeklyHours: "35", hourlyRateGross: "13" },
  });
});
afterAll(async () => {
  await pool.end();
});

describe("températures dites autrement", () => {
  it.each([
    [
      "Mon chapon sort du four, 66 degrés au milieu",
      /pas assez pour cuire une volaille ou du porc, il faut 70 °C/,
      "partielle",
    ],
    ["Magret mesuré à 54", /je ne peux pas dire si c'est assez/, "partielle"],
    ["Le rouget est à 58 à coeur", /je ne peux pas dire si c'est assez/, "partielle"],
    ["Lasagnes à 64 au bain-marie, ok pour le service ?", /au-dessus du minimum de 63 °C/, "sure"],
    ["Burger mesuré à 71 °C à coeur", /au-dessus des 70 °C conseillés/, "sure"],
    ["La sonde affiche 61 dans le rôti", /pas assez, il faut 63 °C/, "sure"],
    ["Le velouté est à 59 degrés, c'est grave ?", /pas assez, il faut 63 °C/, "sure"],
    ["Mon four est à 180 degrés, c'est bon pour un gâteau ?", /Je ne sais pas à combien régler un four/, "absente"],
  ])("%s", async (q, attendu, certitude) => {
    const b = await dire(q);
    expect(b.texte).toMatch(attendu);
    expect(b.certitude).toBe(certitude);
  });
});

describe("clients et équipe", () => {
  it.each([
    ["Un client de 25 ans veut une bière", "Alcool et client majeur"],
    ["Un client de 17 ans veut une bière", "Alcool et client mineur"],
    ["Un client a oublié son manteau", "Un objet oublié"],
    ["Combien de temps pour encaisser un chèque ?", "Paiement par chèque"],
    ["Un client fume en terrasse, c'est permis ?", "Fumer au restaurant"],
    ["Un salarié demande une avance", "Acompte ou avance sur salaire"],
    ["Je peux embaucher un étudiant ?", "Heures d'un étudiant"],
    ["Est-ce que je paie trop cher mon boucher ?", "Comparer un fournisseur"],
    ["Lou Fictif a bossé combien de temps la semaine dernière ?", "Heures de travail"],
    ["Combien ai-je de contrats en CDI ?", "Effectif"],
  ])("%s", async (q, titre) => {
    expect((await dire(q)).titre).toBe(titre);
  });
  it("les ventes par chèque restent un chiffre de caisse", async () => {
    expect((await dire("Mes ventes par chèque ce mois ?")).sujet).toBe("paiements");
  });
});

describe("urgences : le geste d'abord (CA15-69)", () => {
  it.each([
    ["Le gaz sent dans la cuisine", "Odeur de gaz", /0 800 47 33 33/],
    ["Ça sent le gaz", "Odeur de gaz", /Ne touchez à aucun interrupteur/],
    ["Une cliente s'étouffe", "Une personne s'étouffe", /15 ou le 112.*5 claques dans le dos/],
    ["Un client s'étrangle avec un os", "Une personne s'étouffe", /5 claques dans le dos/],
    ["Un client est tombé, il ne respire plus", "Une personne ne réagit plus", /massage cardiaque/],
    ["Le feu a pris dans la friteuse", "Un feu en cuisine", /^Jamais d'eau/],
    ["Une fuite d'eau dans la réserve", "Une fuite d'eau", /Fermez l'arrivée d'eau/],
    [
      "Coupure de courant pendant 3 heures le poisson est encore bon ?",
      "Coupure de courant et produits froids",
      /2 °C pour la viande hachée et le poisson/,
    ],
  ])("%s", async (q, titre, attendu) => {
    const b = await dire(q);
    expect(b.titre).toBe(titre);
    expect(b.texte).toMatch(attendu);
  });
  it.each(["Ma facture de gaz a augmenté ?", "Mes charges m'étouffent"])("« %s » n'est pas une urgence", async (q) => {
    expect((await dire(q)).sujet).not.toBe("definition");
  });
  it("« Combien d'extincteurs il me faut ? » donne la règle, et non une urgence", async () => {
    const b = await dire("Combien d'extincteurs il me faut ?");
    expect(b.titre).toBe("Les extincteurs obligatoires");
    expect(b.texte).not.toMatch(/112|appelez/i);
  });
});

describe("autres retours du contre-audit", () => {
  it.each([
    ["Il fait 38 en cuisine les cuisiniers peuvent refuser de travailler ?", /danger grave et imminent/],
    ["Température maximum légale au travail", /aucune température maximale/],
    ["Mon commis sent l'alcool", /ni travailler ni conduire/],
    ["Un salarié refuse de venir travailler", /Demandez-lui d'abord pourquoi/],
    ["Je paie un vin 6 euros je le mets à combien", /20,00 € HT, soit 24,00 € TTC/],
    ["15000 par semaine et 28 % de matière il reste combien", /il reste 10 800,00 € sur 15 000,00 €/],
  ])("%s", async (q, attendu) => {
    expect((await dire(q)).texte).toMatch(attendu);
  });
  it("les heures de l'équipe, et non leur coût", async () => {
    expect((await dire("Les heures de l'équipe avant-hier")).titre).toBe("Heures de travail");
  });
});

describe("le danger, et non la tournure (CA15-74)", () => {
  it.each([
    ["Ça pue le gaz en cuisine", "Odeur de gaz", /0 800 47 33 33/],
    ["Le gaz est resté ouvert toute la nuit", "Odeur de gaz", /0 800 47 33 33/],
    ["Une cliente fait une allergie, elle gonfle", "Une réaction allergique", /15 ou le 112.*adrénaline/],
    ["Un client a des plaques après les crevettes, il est allergique", "Une réaction allergique", /adrénaline/],
    ["J'ai inhalé du produit nettoyant", "Un produit chimique avalé, respiré ou reçu", /sortez-la à l'air/],
    ["Mon plongeur a reçu du décapant dans les yeux", "Un produit chimique avalé, respiré ou reçu", /15 minutes/],
    ["L'eau coule du plafond", "Une fuite d'eau", /Fermez l'arrivée d'eau/],
    ["Mon commis est tombé, il ne répond plus", "Une personne ne réagit plus", /massage cardiaque/],
    ["Un client respire mal", "Une personne va très mal", /^Appelez le 15/],
    ["Une serveuse fait un malaise", "Une personne va très mal", /^Appelez le 15/],
    ["Un client saigne beaucoup", "Une personne saigne beaucoup", /appuyez fort/],
    ["Un salarié s'est électrocuté", "Une personne électrocutée", /^Ne la touchez pas/],
    ["Un client est violent", "Une personne violente", /17 ou le 112/],
    ["Quelqu'un menace mon serveur avec un couteau", "Une personne violente", /17 ou le 112/],
    ["La hotte fume", "De la fumée ou une odeur de brûlé", /Coupez l'appareil/],
    ["Un salarié s'est brûlé avec l'huile", "Une brûlure à soigner tout de suite", /eau tempérée/],
    [
      "Mon frigo est à 9 degrés depuis ce matin, je jette quoi ?",
      "Que jeter après un frigo trop chaud",
      /mesurez les produits/,
    ],
    ["Comment régler le feu de la plaque ?", "Régler une plaque", /fiche technique/],
    ["Un serveur a cassé de la vaisselle, je peux retenir sur son salaire ?", "Casse ou perte par un salarié", /^Non/],
    ["Je peux faire payer les erreurs de caisse à mon serveur ?", "Casse ou perte par un salarié", /faute lourde/],
  ])("%s", async (q, titre, attendu) => {
    const b = await dire(q);
    expect(b.titre).toBe(titre);
    expect(b.texte).toMatch(attendu);
  });
  it.each([
    "Mes charges de gaz ont explosé",
    "Une cliente est allergique aux arachides, quels plats elle peut manger ?",
    "Il faut commander de la javel",
    "Combien j'ai vendu de saumon fumé ?",
    "Un steak saignant se vend bien ?",
    "Ma trésorerie coule",
  ])("« %s » n'est pas une urgence", async (q) => {
    expect((await dire(q)).sujet).not.toBe("definition");
  });
  it("« Un salarié qui fume en cuisine, je fais quoi ? » donne la règle du tabac, et non une urgence", async () => {
    const b = await dire("Un salarié qui fume en cuisine, je fais quoi ?");
    expect(b.titre).toBe("Un salarié qui fume à l'intérieur");
    expect(b.texte).not.toMatch(/112|\bappelez/i);
  });
});

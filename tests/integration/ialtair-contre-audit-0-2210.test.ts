/** IA.LTAIR : retours du contre-audit de la v0.2210 (CA15-63 à CA15-68). Attendus posés à la main. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Bloc } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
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
  A = await makeTenant("ContreAudit");
  const companyId = (await createCompany(A.ctx, { legalName: "Contre SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Café Test" })).id;
  await createEmployee(A.ctx, {
    establishmentId,
    team: "Cuisine",
    firstName: "Lou",
    birthName: "Fictif",
    contract: { kind: "cdi", startDate: "2026-03-02", position: "Commis", weeklyHours: "35", hourlyRateGross: "13" },
  });
  await saveRecipe(A.ctx, null, {
    name: "Tarte fine",
    course: "dessert",
    portions: "4",
    sellingPriceTtc: "9",
    allergens: ["gluten"],
    lines: [],
  } as never);
  await saveRecipe(A.ctx, null, {
    name: "Riz au lait",
    course: "dessert",
    portions: "4",
    sellingPriceTtc: "6",
    allergens: ["lait"],
    lines: [],
  } as never);
});
afterAll(async () => {
  await pool.end();
});

describe("une cuisson n'est jamais validée par le minimum de service (CA15-63, CA15-171)", () => {
  it.each([
    "Le poulet est à 65 °C à coeur, c'est bon ?",
    "La volaille est à 63 à coeur, ok ?",
    "Mon poulet rôti est à 68 degrés, je sers ?",
    "Le porc est monté à 64 °C, c'est cuit ?",
    "Dinde à 63 à coeur, c'est suffisant ?",
    "Ma dinde est à 63 à coeur je sors ?",
    "Mes nuggets sont à 64 °C à coeur",
    "Le poulet a atteint 66",
  ])("%s", async (q) => {
    const b = await dire(q);
    expect(b.texte).toMatch(/ce n'est pas assez pour cuire une volaille ou du porc, il faut 70 °C à cœur/);
    expect(b.texte).not.toMatch(/au-dessus|trop chaud/);
    expect(b.certitude).toBe("partielle");
  });
  it("à 70 °C et plus, dit la valeur de l'Anses et où mesurer", async () => {
    expect((await dire("Burger de poulet à 72 degrés, c'est bon ?")).texte).toMatch(
      /au-dessus des 70 °C à cœur.*milieu/,
    );
    expect((await dire("Poulet à 70 °C à coeur, ok ?")).texte).toMatch(/juste les 70 °C à cœur/);
  });
  it.each(["Les brochettes sont à 65 au milieu", "Mon riz au poulet est à 66 degrés, ça va ?"])("%s", async (q) => {
    expect((await dire(q)).texte).toMatch(/je ne peux pas dire si c'est assez cuit/);
  });
  it("une mesure « au centre » et un plat déjà cuit au bain-marie sont compris sans le mot degrés", async () => {
    expect((await dire("Le canard est à 58 au centre")).texte).toMatch(/je ne peux pas dire si c'est assez/);
    expect((await dire("Mon gratin sort du bain-marie à 65, je sers ?")).texte).toMatch(
      /au-dessus du minimum de 63 °C/,
    );
  });
  it("un produit reçu ou gardé au froid suit toujours la règle du froid", async () => {
    expect((await dire("Le poulet est arrivé à 9 degrés, je le refuse ?")).texte).toMatch(/4 °C au plus.*trop chaud/);
  });
  it("un produit laitier a sa propre limite", async () => {
    expect((await dire("Le lait est à 7 degrés, je le jette ?")).texte).toMatch(/8 °C au plus.*dans la limite/);
  });
  it("à la limite exacte, ne dit pas « au-dessus »", async () => {
    expect((await dire("Steak haché à 70 °C à coeur, ok ?")).texte).toMatch(/juste les 70 °C conseillés/);
  });
});

describe("cuisson sans degré annoncé (CA15-68)", () => {
  it.each([
    ["burger saignant", /^70 °C à cœur est conseillé/],
    ["Le client veut son steak bleu", /choix du client pour une pièce entière/],
    ["Le rôti de porc doit monter à combien ?", /^70 °C à cœur pour la volaille, le porc et la viande hachée/],
    ["Un magret se sert à quelle température ?", /^Je ne donne pas de température de cuisson/],
  ])("%s", async (q, attendu) => {
    expect((await dire(q)).texte).toMatch(attendu);
  });
  it("une date demande le chiffre, et non la définition", async () => {
    expect((await dire("C'est quoi le ticket moyen de samedi ?")).sujet).toBe("couverts");
    expect((await dire("C'est quoi le ticket moyen ?")).sujet).toBe("definition");
  });
});

describe("les heures d'une personne (CA15-64)", () => {
  it.each([
    "Combien Lou Fictif a travaillé la semaine dernière ?",
    "Combien Lou a travaillé la semaine dernière ?",
    "Combien d'heures Lou Fictif a fait la semaine dernière ?",
  ])("%s", async (q) => {
    const b = await dire(q);
    expect(b.sujet).toBe("absences");
    expect(b.titre).toBe("Heures de travail");
  });
  it("dit que le nom de famille ne correspond à personne", async () => {
    expect((await dire("Combien Lou Martin a travaillé la semaine dernière ?")).texte).toMatch(
      /^Je ne trouve personne du nom de « Martin »/,
    );
  });
  it("le dit quand la personne n'existe pas", async () => {
    expect((await dire("Combien d'heures Marie Martin a fait hier ?")).texte).toMatch(/Je ne trouve personne/);
  });
});

describe("allergènes (CA15-65)", () => {
  it.each([
    ["Quels plats contiennent du lait ?", /^1 plat sur 2 dont la fiche déclare « Lait »/, "Riz au lait"],
    [
      "Un client allergique au gluten, quels plats éviter ?",
      /^1 plat sur 2 dont la fiche déclare « Gluten »/,
      "Tarte fine",
    ],
    ["Quel plat pour un intolérant au gluten ?", /ne déclare pas « Gluten »/, "Riz au lait"],
    ["Une cliente ne supporte pas le lait, je lui propose quoi ?", /ne déclare pas « Lait »/, "Tarte fine"],
    ["Client coeliaque, qu'est-ce que je propose sur la carte ?", /ne déclare pas « Gluten »/, "Riz au lait"],
  ])("%s", async (q, attendu, premier) => {
    const b = await dire(q);
    expect(b.texte).toMatch(attendu);
    expect(b.tableau!.lignes[0]![0]).toBe(premier);
    expect(b.certitude).toBe("partielle");
  });
});

describe("client mineur", () => {
  it.each([
    "Une cliente de 16 ans veut un verre de vin, sa mère est d'accord",
    "Un mojito pour un ado ?",
    "Une bière pour un client de 17 ans ?",
  ])("%s", async (q) => {
    expect((await dire(q)).titre).toBe("Alcool et client mineur");
  });
  it("un salarié mineur garde sa propre règle", async () => {
    expect((await dire("Un salarié de 17 ans peut servir du vin ?")).titre).toBe("Mineur et alcool");
  });
});

describe("équipe et calculs (CA15-66, CA15-67)", () => {
  it.each([
    ["Un cuistot s'est coupé le doigt, quelles démarches ?", /dans les 48 heures/],
    ["Mon second s'est ouvert la main, quelles formalités ?", /dans les 48 heures/],
    ["Prime de repas pour mes salariés ?", /est nourri ou reçoit une indemnité.*4,39 €/],
    ["Je dois nourrir l'équipe ?", /est nourri ou reçoit une indemnité/],
    ["12 000 € par semaine avec 30 % de matière, il me reste combien ?", /il reste 8 400,00 € sur 12 000,00 €/],
    ["J'ai 3 poulets à 12 euros, ça fait combien ?", /^36,00 € en tout/],
    ["10 000 € de ventes et 35 % de personnel, ça fait combien ?", /^3 500,00 € de personnel : il reste 6 500,00 €/],
    [
      "8000 € de CA, 28 % de matière et 34 % de personnel, il reste quoi ?",
      /^2 240,00 € de marchandises et 2 720,00 € de personnel : il reste 3 040,00 €/,
    ],
  ])("%s", async (q, attendu) => {
    expect((await dire(q)).texte).toMatch(attendu);
  });
});

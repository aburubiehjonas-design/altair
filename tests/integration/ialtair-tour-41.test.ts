/** IA.LTAIR : cuisson, froid et règles du métier (audit 360°, tour 41, C15-359 à 375). Attendus posés à la main. */
import { beforeAll, describe, expect, it, afterAll } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Bloc, Reponse } from "@/lib/ialtair/reponse";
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
const dire = async (...questions: string[]): Promise<Bloc> => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(A.ctx, q, vue, r?.contexte ?? null, NOW);
  const b = r!.blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour41");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour41 SAS" })).id;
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

describe("chaud et froid", () => {
  it.each([
    ["Je réchauffe un plat à combien ?", /63 °C au moins, en moins d'une heure/],
    ["Remise en température d'une sauce, quelle règle ?", /63 °C au moins/],
    ["Le poulet est à 60 °C à coeur, c est bon ?", /pas assez pour cuire une volaille ou du porc, il faut 70 °C/],
    ["Le gratin est à 58 degrés au service, je fais quoi ?", /pas assez, il faut 63 °C/],
    ["Ma soupe est à 63 °C", /juste le minimum de 63 °C/],
    ["Ma soupe est à 65 °C", /au-dessus du minimum de 63 °C/],
    ["Mon steak haché est à 55 degrés à cœur", /pas assez, il est conseillé d'atteindre 70 °C/],
    ["Le steak est à 52 °C à cœur", /je ne peux pas dire si c'est assez/],
    ["Quelle température à coeur pour un steak haché ?", /^70 °C à cœur est conseillé/],
    ["À quelle température je garde le poulet cru ?", /Volailles, lapins : 4 °C au plus/],
    ["Je décongèle comment une viande ?", /Au froid, entre 0 et 4 °C/],
    ["On peut décongeler sur le plan de travail ?", /jamais sur le plan de travail/],
    ["Mon plat est descendu à 10 °C en 3 heures, c'est bon ?", /^Non/],
    ["Mon plat est descendu à 8 °C en 1 heure, c'est bon ?", /^Oui/],
    ["La DLC du poulet est dépassée d'un jour, je le jette ?", /^Jetez-le/],
    ["la chambre froide est en panne", /Gardez la porte fermée/],
  ])("%s", async (q, attendu) => {
    expect((await dire(q)).texte).toMatch(attendu);
  });

  it("donne pour une volaille la seule valeur de l'Anses, jamais les 63 °C du service (CA15-171)", async () => {
    const b = await dire("Quelle température à cœur pour le poulet ?");
    expect(b.texte.match(/\d+ °C/g)).toEqual(["70 °C"]);
    expect(b.texte).toContain("Anses");
  });
  it("ne garde que les relevés de température quand on parle des frigos", async () => {
    expect((await dire("Est-ce que tous les frigos ont été relevés aujourd'hui ?")).titre).toBe(
      "Relevés de température aujourd'hui",
    );
  });
});

describe("règles du métier", () => {
  it.each([
    ["On peut servir de l'alcool à un mineur accompagné ?", /jamais avant 18 ans/],
    ["Un apprenti de 17 ans peut servir de l'alcool ?", /un salarié mineur ne sert pas d'alcool/],
    ["Un serveur mineur peut servir du vin aux clients ?", /un salarié mineur ne sert pas d'alcool/],
    ["Quel est le montant max d'un paiement en espèces ?", /1 000 €/],
    ["Est-ce que j'ai le droit de refuser les tickets resto ?", /pas obligé/],
    ["Est-ce que je suis obligé de donner de l'eau gratuite ?", /^Oui/],
    ["Je peux refuser un client ?", /vraie raison/],
    ["Un salarié me demande une augmentation, je dis quoi ?", /minimum de sa catégorie/],
    ["C'est quoi une bonne marge pour un restaurant ?", /Environ 70 %/],
    ["Mon loyer est de 4 500 €, c'est trop ?", /45 000,00 € HT de ventes par mois/],
    ["Quel est le salaire minimum d'un serveur ?", /brut par heure/],
    ["Donne-moi 3 idées pour remplir le mardi midi", /Trois pistes/],
  ])("%s", async (q, attendu) => {
    expect((await dire(q)).texte).toMatch(attendu);
  });
});

describe("ce que IA.LTAIR ne sait pas", () => {
  it.each([
    "Combien d'espèces doit-il y avoir en caisse ?",
    "Est-ce que la caisse d'hier est juste ?",
    "Combien de toilettes je dois avoir ?",
    "Combien de temps on met pour encaisser une addition ?",
    "On peut garder le reste de sauce jusqu'à demain ?",
    "Il manque des justificatifs ?",
    "prix d'une chambre froide",
    "Quand est livré Metro ?",
  ])("%s", async (q) => {
    expect((await dire(q)).certitude).toBe("absente");
  });
});

describe("suites et données", () => {
  it("lit les heures d'une personne", async () => {
    expect((await dire("Combien Lou a travaillé la semaine dernière ?")).titre).toBe("Heures de travail");
  });
  it("passe à la semaine suivante", async () => {
    expect((await dire("Qui est en congé la semaine prochaine ?", "et la suivante ?")).portee).toMatch(
      /4 au 10 janvier 2027/,
    );
  });
  it("lit les livraisons passées, sans promettre l'heure", async () => {
    const b = await dire("Le livreur est venu à quelle heure hier ?");
    expect(b.titre).toBe("Livraisons reçues");
    expect(b.aSavoir?.join(" ")).toMatch(/heure de passage/);
  });
});

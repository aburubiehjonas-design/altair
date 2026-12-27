/** IA.LTAIR : mois en cours comparé, prix d'un article, questions neuves (audit 360°, tour 45, C15-409 à 417). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { embaucheDemandee } from "@/lib/ialtair/embauche";
import type { Bloc } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { avecDates } from "@/lib/services/steering/ialtair-commun";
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
  A = await makeTenant("Tour45");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour45 SAS" })).id;
  const site = (await createEstablishment(A.ctx, { companyId, name: "Café Test" })).id;
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: site,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "tour45",
      rowCount: 1,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2025-11-08",
      periodTo: "2026-12-23",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  // Novembre entier : 30 000 €, dont 20 000 € jusqu'au 23. Décembre jusqu'au 23 : 24 000 €.
  await db.insert(schema.salesEntries).values(
    (
      [
        ["2026-11-10", "20000.00"],
        ["2026-11-28", "10000.00"],
        ["2026-12-10", "20000.00"],
        ["2026-12-23", "4000.00"],
      ] as const
    ).map(([businessDate, amount]) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: site,
      batchId: batch!.id,
      businessDate,
      ticketRef: `T${businessDate}`,
      formatVersion: 2,
      product: "Plat du jour",
      category: "Cuisine",
      quantity: "10",
      amountHt: amount,
      vatRate: "0.1000",
      vatAmount: "0.00",
      amountTtc: amount,
      covers: 50,
      rowHash: `tour45-${businessDate}`,
    })),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("un mois en cours se compare sur la même durée (C15-409)", () => {
  it.each([
    "Compare novembre et décembre",
    "novembre est meilleur que décembre ?",
    "Lequel est le meilleur entre novembre et décembre ?",
  ])("%s", async (q) => {
    const b = await dire(q);
    expect(b.texte).toContain("24 000,00 € HT");
    expect(b.texte).toMatch(/\+20,0 % par rapport à novembre 2026 \(du 1er au 23\)/);
  });
  it("un mois coupé est écrit avec ses jours, un mois entier non", () => {
    expect(avecDates("novembre 2026", { from: "2026-11-01", to: "2026-11-23" })).toBe("novembre 2026 (du 1er au 23)");
    expect(avecDates("novembre 2026", { from: "2026-11-01", to: "2026-11-30" })).toBe("novembre 2026");
  });
  it("une marge du mois fini n'est pas remplacée par celle du mois en cours", async () => {
    const b = await dire("Ma marge en novembre par rapport à décembre");
    expect(b.portee).toContain("novembre 2026");
    expect(b.aSavoir!.join(" ")).toMatch(/n'est pas fini/);
  });
});

describe("le prix d'un article (C15-410)", () => {
  it.each([
    ["Couteau à huîtres combien", /« couteau a huitres »/],
    ["Le saumon combien ?", /« saumon »/],
    ["La bouteille de champagne ça coûte combien", /« champagne »/],
    ["Fromage de chèvre combien", /« fromage de chevre »/],
  ])("%s", async (q, attendu) => {
    const b = await dire(q);
    expect(b.sujet).toBe("prix_produit");
    expect(b.texte).toMatch(attendu);
  });
  it.each([
    ["Les ventes combien", "ca"],
    ["Le loyer combien", "charges"],
  ])("%s reste un chiffre du restaurant", async (q, sujet) => expect((await dire(q)).sujet).toBe(sujet));
});

describe("une embauche payée à l'heure (C15-411)", () => {
  it("13 € de l'heure, 35 h : 1 971,67 € brut par mois", async () => {
    const b = await dire("Combien me coûte un serveur à 13 euros de l'heure 35 h");
    expect(b.titre).toBe("Coût d'une embauche");
    expect(b.texte).toContain("1 971,67 € brut par mois à 13,00 € de l'heure");
    expect(b.aSavoir!.join(" ")).not.toContain("SMIC");
  });
  it("un salaire par mois reste un salaire par mois", () =>
    expect(embaucheDemandee("combien coute un cuisinier a 2200 euros brut par mois")).toMatchObject({
      brut: "2200",
      horaire: null,
    }));
});

describe("questions du quotidien (C15-412 à 417)", () => {
  it.each([
    ["Que faire avec un stock de crème qui périme demain ?", "Un produit bientôt périmé", /jusqu'au jour écrit/],
    ["Numéro des pompiers", "Numéros d'urgence", /18 : pompiers/],
    ["Où est la trousse de secours ?", "Où est le matériel de secours", /registre de sécurité/],
    ["Combien d'accidents cette année ?", "Accidents du travail notés", /Aucun accident/],
    ["Le chauffage est en panne en salle, je peux ouvrir ?", "Pas de chauffage", /pas de température minimale/],
    ["Le chauffage est en panne", "Pas de chauffage", /chauffagiste/],
    ["Ça chauffe trop en salle", "Il fait trop chaud en salle", /climatisation/],
    ["Il fait 32 en cuisine", "Chaleur en cuisine", /aucune température maximale/],
    ["On a un chauffage de terrasse, c'est permis ?", "Chauffer la terrasse", /31 mars 2022/],
    ["Il fait froid en terrasse, je peux mettre un parasol chauffant ?", "Chauffer la terrasse", /1 500 €/],
    ["Quelle quantité de pain pour 80 couverts ?", "Quantité pour un nombre de couverts", /fiche technique/],
    ["Un groupe de 40 annule, je peux garder l'acompte ?", "Acompte ou arrhes d'un client", /le double/],
    ["Un salarié demande sa semaine de Noël", "Une demande de congé", /par écrit/],
    ["Quelqu'un a perdu son manteau", "Un objet oublié", /à l'abri/],
    ["Est-ce que je dois avoir un PMS ?", "Plan de maîtrise sanitaire (PMS)", /hygiène/],
  ])("%s", async (q, titre, attendu) => {
    const b = await dire(q);
    expect(b.titre).toBe(titre);
    expect(b.texte).toMatch(attendu);
  });
  it.each([
    ["Commande de saumon fumé en retard", "livraisons"],
    ["Le gaz a augmenté ?", "charges"],
    ["Chef absent accouchement", "absences"],
    ["Est-ce que je suis plus cher que mes voisins ?", "incompris"],
    ["Qui a le plus travaillé en novembre ?", "absences"],
  ])("%s", async (q, sujet) => expect((await dire(q)).sujet).toBe(sujet));
  it("un salarié qui accouche au restaurant reste une urgence", async () =>
    expect((await dire("Une cliente accouche en salle")).texte).toMatch(/15/));
});

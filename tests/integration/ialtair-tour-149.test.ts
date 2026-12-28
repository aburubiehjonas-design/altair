/** IA.LTAIR : questions neuves des tours 149 et 150. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { addDaysIso } from "@/lib/reports/period";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
type Locataire = Awaited<ReturnType<typeof makeTenant>>;
let T: Locataire;
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};
const dire = async (...questions: string[]) => (await poser(...questions))[0]!;

/** Une adresse, avec le CA hors taxe de chaque date. */
async function adresse(
  t: Awaited<ReturnType<typeof makeTenant>>,
  nom: string,
  jours: readonly (readonly [string, string, string | null, number | null, string])[],
) {
  const companyId = (await createCompany(t.ctx, { legalName: `${nom} SAS` })).id;
  const establishmentId = (await createEstablishment(t.ctx, { companyId, name: nom })).id;
  const [lot] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: t.org.id,
      establishmentId,
      source: "csv_altair_v2",
      fileName: "ventes.csv",
      fileSha256: "0".repeat(64),
      rowCount: jours.length,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: jours[0]![0],
      periodTo: jours.at(-1)![0],
      status: "completed",
      importedBy: t.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    jours.map(([businessDate, ht, service, covers, product], n) => ({
      organizationId: t.org.id,
      establishmentId,
      batchId: lot!.id,
      businessDate,
      ticketRef: `${nom}-${n}`,
      category: "Plats",
      product,
      covers,
      quantity: "1",
      amountHt: ht,
      vatRate: "0",
      vatAmount: "0",
      amountTtc: ht,
      service,
      formatVersion: 2,
      rowHash: `tour115-${nom}-${n}`,
    })),
  );
  return establishmentId;
}

/** Un midi et un soir chaque jour depuis janvier 2025 ; le samedi est plus fort, février plus faible, juin plus fort. */
const ventes = Array.from({ length: 722 }, (_, n) => addDaysIso("2025-01-01", n))
  .filter((d) => d !== "2026-11-09")
  .flatMap((d) => {
    const samedi = new Date(`${d}T12:00:00Z`).getUTCDay() === 6;
    const mois = d.slice(5, 7);
    const midi = d === "2026-12-12" ? "900.00" : mois === "02" ? "50.00" : mois === "06" ? "150.00" : "100.00";
    return [
      [d, midi, "Midi", 4, "Formule midi"] as const,
      [d, samedi ? "300.00" : "200.00", "Soir", samedi ? 8 : 5, "Plat du soir"] as const,
      [d, "20.00", "Midi", 0, "Café"] as const,
    ];
  });

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("tour149");
  const establishmentId = await adresse(T, "Bistrot Essai", ventes);
  const personne = async (firstName: string, jours: readonly string[], timeMeasure?: "jours") => {
    const { id } = await createEmployee(T.ctx, {
      establishmentId,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
        ...(timeMeasure ? { timeMeasure } : {}),
      },
    });
    for (const date of jours)
      await createShift(T.ctx, { establishmentId, employeeId: id, date, startTime: "10:00", endTime: "18:00" });
  };
  await personne("Nadia", ["2026-12-14", "2026-12-15", "2026-12-21", "2026-12-22"]);
  await personne("Oscar", ["2026-12-15", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26"]);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 149", () => {
  it.each([
    [["Qui n'a pas pris ses congés ?", "il les perd ?"], /congés non pris/],
    [["Les œufs, je les garde où ?"], /Ranger les œufs/],
    [["La clim ne marche plus"], /climatisation/],
    [["Le lave-vaisselle ne marche plus"], /appareil de cuisine/],
    [["Comment ajouter un salarié ?", "et lui faire signer son contrat ?"], /Faire signer un contrat/],
    [["Un extra me réclame sa paie"], /Payer un extra/],
    [["Un extra me réclame sa paie", "je dois lui donner quoi comme papiers ?"], /papiers d'un extra/],
    [["Le frigo affiche 9 degrés", "depuis une heure"], /Que jeter après un frigo/],
    [["Quelqu'un fume dans les toilettes"], /Fumer au restaurant/],
    [["Je peux embaucher mon fils ?", "même s'il a 15 ans ?"], /Embaucher un mineur/],
    [["Le fournisseur n'a pas livré", "je le relance comment ?"], /livraison qui n'arrive pas/],
    [["Il fait trop chaud en cuisine", "à partir de combien on arrête ?"], /Chaleur en cuisine/],
    [["Ma note Google a baissé ?", "comment je la remonte ?"], /note Google/],
    [["Le serveur a fait une erreur de 50 €"], /erreur de caisse/],
    [["On me propose Uber Eats, tu en penses quoi ?"], /Se lancer dans la livraison/],
    [["J'ai trop de stock de vin ?", "je le mets à la carte au verre ?"], /vin au verre/],
    [["Je dois payer combien d'impôts ?", "quand ?"], /impôt sur les sociétés/],
    [["Combien de pain je commande pour demain ?", "chez qui ?"], /Prix d'un produit/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));

  it("dit non à la cuisson d'un produit douteux, avec sa source", async () => {
    const b = await dire("Le poisson sent fort ce matin", "je peux le cuire quand même ?");
    expect(b.texte).toMatch(/^Non, jetez-le/);
    expect(JSON.stringify(b)).toContain("anses.fr");
  });
  it("donne le taux de l'alcool à emporter", async () =>
    expect((await dire("C'est quoi la TVA sur l'alcool à emporter ?")).texte).toMatch(/20 %/));
  it("ne parle que du fournisseur nommé", async () => {
    await db
      .insert(schema.suppliers)
      .values({ organizationId: T.org.id, name: "Boucherie Essai", createdBy: T.userId });
    const b = await dire("Le boucher a changé ses prix ?");
    expect(b.texte).toContain("chez Boucherie Essai");
  });
});

describe("tour 150", () => {
  it.each([
    [["Je peux m'offrir un nouveau four à 4000 € ?"], /Trésorerie/],
    [["Je peux m'offrir un nouveau four à 4000 € ?", "et en leasing ?"], /matériel en plusieurs fois/],
    [["Le chef part en vacances, qui le remplace ?"], /Trouver un remplaçant/],
    [["Ça coûte combien une heure de cuisinier ?", "avec les charges ?"], /heure de travail/],
    [["Un inspecteur du travail est là", "il demande les plannings"], /Contrôle du travail/],
    [["Le nouveau serveur est nul"], /pas au niveau/],
    [["Je veux augmenter mes prix de 1 €"], /Changer un prix/],
    [["Un salarié a cassé le mixeur"], /Casse ou perte/],
    [["Est-ce que je peux me payer un salarié en plus à 1800 euros ?"], /Ventes pour financer/],
    [["Un salarié a cassé un verre", "je lui fais payer ?"], /Casse ou perte/],
    [["J'ai trop de stock de vin"], /Écouler un stock/],
    [["J'ai une amende à payer"], /amende/],
    [["Je veux recruter un cuisinier", "à combien je le paie ?"], /Quel salaire proposer/],
    [["Le congélateur a dégivré cette nuit", "la viande est encore froide"], /Que jeter/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
  it("compare les heures d'une personne à son contrat", async () => {
    const b = await dire("Combien d'heures Oscar a fait cette semaine ?", "c'est plus que son contrat ?");
    expect(b.titre).toMatch(/Heures supplémentaires/);
    expect(b.texte).toContain("Oscar");
  });
  it("ne donne pas la paie d'une personne de l'équipe", async () =>
    expect((await dire("Combien je paie Oscar ?")).titre).not.toMatch(/Quel salaire proposer/));
});

describe("retours de la relecture (CA15-254)", () => {
  it.each([
    ["Forcer la clôture de caisse", /Fermer la caisse/],
    ["Quelqu'un a forcé la caisse", /serrure forcée/],
    ["Je peux facturer l'eau", /payer l'eau/],
    ["Mon commis se marie", /congé pour un mariage/],
    ["Le dernier contrôle c'était quand", /Contrôles sanitaires officiels/],
    ["Forcer un salarié à travailler", /Obliger un salarié/],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toMatch(titre));
});

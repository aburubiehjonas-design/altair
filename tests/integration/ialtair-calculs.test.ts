/** IA.LTAIR : les questions qui demandent un calcul. Chaque montant attendu est posé à la main d'après les ventes du jeu d'essai. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const un = async (q: string, ctx = A.ctx) => {
  const b = (await repondre(ctx, q, vue, null, NOW)).blocs[0]!;
  return { ...b, texte: plat(b.texte), titre: plat(b.titre), cases: (b.tableau?.lignes ?? []).map((l) => l.map(plat)) };
};

/** Des ventes tous les jours d'une plage : cuisine 60 %, alcool 30 %, sans alcool 10 %, 50 couverts. */
async function vendre(establishmentId: string, from: string, to: string, montant: (jour: string) => number) {
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: `calculs-${establishmentId}-${from}`,
      rowCount: 1,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: from,
      periodTo: to,
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  const lignes = [];
  for (let jour = from; jour <= to; jour = addDaysIso(jour, 1))
    for (const [i, [product, category, part]] of (
      [
        ["Plat du jour", "Cuisine", 6],
        ["Verre de rouge", "Vins", 3],
        ["Limonade", "Boissons sans alcool", 1],
      ] as const
    ).entries()) {
      const amount = `${(montant(jour) / 10) * part}.00`;
      lignes.push({
        organizationId: A.ctx.organizationId,
        establishmentId,
        batchId: batch!.id,
        businessDate: jour,
        ticketRef: `T${jour}`,
        formatVersion: 2,
        product,
        category,
        channel: jour < "2026" && category === "Vins" ? "livraison" : null,
        quantity: "10",
        amountHt: amount,
        vatRate: "0.1000",
        vatAmount: "0.00",
        amountTtc: amount,
        covers: i ? 0 : montant(jour) / 20,
        rowHash: `calculs-${establishmentId}-${jour}-${i}`,
      });
    }
  await db.insert(schema.salesEntries).values(lignes);
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Calculs");
  B = await makeTenant("Voisin");
  const companyId = (await createCompany(A.ctx, { legalName: "Calculs SAS" })).id;
  const cafe = (await createEstablishment(A.ctx, { companyId, name: "Café Martin" })).id,
    brasserie = (await createEstablishment(A.ctx, { companyId, name: "Brasserie Martin" })).id;
  // Octobre à la brasserie (31 × 500 €), novembre et décembre au café (1 000 € par jour, 2 000 € le samedi 7 novembre).
  await vendre(brasserie, "2026-10-01", "2026-10-31", () => 500);
  await vendre(cafe, "2026-11-01", "2026-12-23", (j) => (j === "2026-11-07" ? 2000 : 1000));
  // Un seul jour en septembre 2025, dont 300 € en livraison.
  await vendre(cafe, "2025-09-10", "2025-09-10", () => 1000);
  await createInvoice(A.ctx, {
    establishmentId: cafe,
    supplierId: (await createSupplier(A.ctx, { name: "Crèmerie des Tests" })).id,
    invoiceNumber: "C-1",
    invoiceDate: "2026-11-10",
    lines: [
      {
        label: "Beurre",
        quantity: "1",
        unit: "kg",
        unitPriceHt: "6200",
        vatRate: "5,5",
        category: "food",
        trackPrice: true,
      },
    ] as never,
  });
  // Semaine du 14 décembre : Lina 5 fois 8 h (temps plein), Tom 2 fois 8 h (24 h au contrat).
  for (const [firstName, weeklyHours, jours] of [
    ["Lina", "35", ["14", "15", "16", "17", "18"]],
    ["Tom", "24", ["15", "17"]],
  ] as const) {
    const { id: employeeId } = await createEmployee(A.ctx, {
      establishmentId: cafe,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2025-11-03", position: "Serveur", weeklyHours, hourlyRateGross: "13" },
    });
    for (const j of jours)
      await createShift(A.ctx, {
        establishmentId: cafe,
        employeeId,
        date: `2026-12-${j}`,
        startTime: "10:00",
        endTime: "18:00",
      });
  }
});
afterAll(async () => {
  await pool.end();
});

describe("jours, semaines et mois", () => {
  it.each([
    ["combien de jours au dessus de 1500 € en novembre", "1 jour sur 30 avec plus de 1 500,00 € HT"],
    ["combien de jours j'ai fait plus de 1,5k en novembre", "1 jour sur 30 avec plus de 1 500,00 € HT"],
    ["quels jours j'ai fait moins de 800 euros en novembre", "Aucun jour sur 30"],
    ["combien de samedis au-dessus de 1 500 € en novembre", "1 samedi sur 4 avec plus de 1 500,00 € HT"],
    ["combien de jours entre 1000 et 1500 € en novembre", "29 jours sur 30 entre 1 000,00 € et 1 500,00 € HT"],
    ["combien de jours à au moins 2000 € en novembre", "1 jour sur 30 à au moins 2 000,00 € HT"],
    ["combien de jours à plus de 2000 € en novembre", "Aucun jour sur 30"],
    ["semaines au-dessus de 7 500 € en novembre", "1 semaine sur 4 avec plus de 7 500,00 € HT"],
    ["combien de week-ends à plus de 2500 € en novembre", "1 week-end sur 4 avec plus de 2 500,00 € HT"],
    ["mois à plus de 30 000 €", "1 mois sur 2 avec plus de 30 000,00 € HT"],
    ["dernier jour au-dessus de 1500 €", "Le dernier : samedi 07/11/2026, 2 000,00 € HT. 1 jour sur 84"],
    ["combien de samedis à plus de 60 couverts en novembre", "1 samedi sur 4 avec plus de 60 couverts"],
    ["le samedi le plus fort de l'année", "Le samedi le plus fort : 07/11/2026, 2 000,00 € HT"],
    ["combien de tickets à plus de 1 500 € en novembre", "1 ticket de plus de 1 500,00 € TTC, sur 30"],
    ["tickets entre 400 et 600 € en octobre", "31 tickets entre 400,00 € et 600,00 € TTC, sur 31"],
    ["factures entre 6000 et 7000 € en novembre", "1 facture entre 6 000,00 € et 7 000,00 € TTC, pour 6 200,00 € HT"],
    ["combien de salariés à moins de 35 heures", "1 personne à moins de 35 h par semaine au contrat"],
    ["CA hors boissons en novembre", "18 600,00 € HT hors « boissons »"],
    ["ventes sans l'alcool en novembre", "21 700,00 € HT hors « alcool »"],
    ["CA hors livraison en septembre 2025", "700,00 € HT hors « livraison »"],
    ["CA hors uber eats en septembre 2025", "Je ne peux pas retirer « uber eats »"],
    ["CA sans la terrasse en novembre", "Je ne peux pas retirer « terrasse »"],
    ["combien de limonades par semaine en novembre", "Environ 70 par semaine"],
    ["combien de beurre par semaine", "aucune vente de la période ne porte ce nom"],
    ["combien je dois vendre pour payer mon loyer", "Aucune charge « loyer » n'est connue"],
    ["objectif janvier", "Aucun objectif de chiffre d'affaires"],
    ["combien de jours à plus de 60 couverts en novembre", "1 jour sur 30 avec plus de 60 couverts"],
    ["quel mois j'ai fait plus de 20000", "1 mois sur 2 avec plus de 20 000,00 € HT"],
    ["CA semaine par semaine en novembre", "7 250,00 € HT en moyenne sur 4 semaines entières"],
    ["couverts par semaine en novembre", "363 couverts en moyenne sur 4 semaines entières"],
    ["ticket moyen par semaine en novembre", "20,00 € TTC par couvert en moyenne sur 4 semaines entières"],
    ["achats par semaine en novembre", "6 200,00 € HT d'achats, sur 1 semaine"],
    ["évolution du CA depuis octobre", "31 000,00 € HT en novembre 2026, +100,0 % par rapport à octobre 2026"],
    ["CA hors dimanche en novembre", "26 000,00 € HT sans les dimanches, soit 1 040,00 € HT en moyenne"],
    [
      "part du samedi dans le CA de novembre",
      "16,1 % de vos ventes se font le samedi : 5 000,00 € HT sur 31 000,00 € HT",
    ],
    ["médiane des ventes en novembre", "1 000,00 € HT : la moitié de vos 30 jours"],
  ])("« %s »", async (q, attendu) => expect((await un(q)).texte).toContain(attendu));

  it("une semaine coupée par le mois est montrée, mais n'entre pas dans la moyenne", async () => {
    const { cases } = await un("CA semaine par semaine en novembre");
    expect(cases[0]).toEqual(["26/10 au 01/11/26 (incomplète)", "1 000,00 €"]);
    expect(cases).toHaveLength(6);
  });
});

describe("un montant écrit dans la question", () => {
  it.each([
    [
      "combien il me manque pour atteindre 40000 en décembre",
      "Il manque 17 000,00 € HT, soit 2 125,00 € par jour pendant 8 jours",
    ],
    ["combien par jour pour finir décembre à 31 000", "Il manque 8 000,00 € HT, soit 1 000,00 € par jour"],
    ["combien il me manque pour atteindre 20k en décembre", "C'est déjà atteint : 23 000,00 € HT"],
    ["si je fais 10000 euros de plus je gagne combien", "c'est environ 8 000,00 € de résultat de plus"],
    ["combien de temps pour faire 50000 euros", "Environ 50 jours"],
    ["combien il manque pour 0,04 million en décembre", "Il manque 17 000,00 € HT"],
    ["combien de CA pour financer un salaire de 2500", "Il faut environ 3 125,00 € HT de ventes en plus"],
    ["quel ticket moyen pour faire 1500 par jour", "Il faudrait 30,00 € TTC par couvert, avec vos 50 couverts"],
    ["combien de couverts à 30 euros pour faire 9000", "Il faut 300 couverts à 30,00 €"],
    ["budget achats de novembre pour rester à 30 %", "9 300,00 € au plus pour 31 000,00 €"],
    ["achats moyens par mois", "6 200,00 € HT d'achats par mois en moyenne, sur 1 mois"],
  ])("« %s »", async (q, attendu) => expect((await un(q)).texte).toContain(attendu));
});

describe("familles de produits", () => {
  it.each([
    ["CA alcool en novembre", "Alcool : 9 300,00 € HT, soit 30 % des ventes. Boissons sans alcool : 3 100,00 € HT"],
    ["combien d'alcool vendu en novembre", "Alcool : 9 300,00 € HT"],
    [
      "boissons par rapport à la nourriture en novembre",
      "Boissons : 12 400,00 € HT (40 %). Nourriture : 18 600,00 € HT (60 %)",
    ],
    ["combien dépense un client en boisson en novembre", "8,00 € HT de boissons par couvert"],
  ])("« %s »", async (q, attendu) => expect((await un(q)).texte).toContain(attendu));

  it("« CA cuisine novembre » : la famille, et non le total du mois", async () => {
    expect((await un("CA cuisine novembre")).texte).toContain("18 600,00 € HT");
  });
});

describe("deux périodes, une adresse écartée", () => {
  it.each([
    ["différence de CA entre novembre et octobre", "31 000,00 € HT"],
    ["de combien le CA a augmenté entre octobre et novembre", "31 000,00 € HT"],
  ])("« %s » : novembre face à octobre, et non leur somme", async (q, attendu) => {
    const { texte } = await un(q);
    expect(texte).toContain(attendu);
    expect(texte).toContain("+100,0 % par rapport à octobre 2026, soit 15 500,00 € HT de plus");
  });

  it("« le CA sans le café » : les autres adresses, et non le café", async () => {
    expect((await un("le CA d'octobre à décembre sans le café martin")).texte).toContain("15 500,00 € HT");
  });
});

it("« un salarié à 2000 net » : 2000 est un salaire, et non l'année 2000", async () => {
  const b = await un("combien me coûte un salarié à 2000 net");
  expect(b.titre).toBe("Coût d'un salaire");
});

it("« évolution de la marge depuis octobre » : le montant et la part du CA de chaque mois", async () => {
  const b = await un("évolution de la marge depuis octobre");
  expect(b.titre).toBe("Marge brute, mois par mois");
  expect(b.cases.find((l) => l[0] === "novembre 2026")).toEqual(["novembre 2026", "24 800,00 €", "80 %"]);
});

describe("la suite de la conversation garde le calcul", () => {
  it.each([
    [
      ["combien de jours au dessus de 1500 € en novembre", "et en octobre"],
      "Aucun jour sur 31 avec plus de 1 500,00 € HT",
    ],
    [
      ["combien de jours au dessus de 1500 € en novembre", "et en dessous de 1500"],
      "29 jours sur 30 avec moins de 1 500,00 € HT",
    ],
    [["combien de jours au dessus de 1500 € en novembre", "et les samedis ?"], "1 samedi sur 4 avec plus de"],
    [["combien de tickets à plus de 1500 € en novembre", "et de plus de 900 ?"], "30 tickets de plus de 900,00 € TTC"],
    [["CA novembre", "et sans les boissons ?"], "18 600,00 € HT hors « boissons »"],
    [["combien de limonades par semaine en novembre", "et de plats du jour ?"], "Environ 70 par semaine"],
    [["le meilleur samedi de novembre", "et le pire ?"], "Le samedi le plus faible : "],
    [
      ["combien de samedis au dessus de 1500 € en novembre", "et en octobre ?"],
      "Aucun samedi sur 5 avec plus de 1 500,00 € HT",
    ],
    [["combien il me manque pour atteindre 40000 en décembre", "et pour 31000"], "Il manque 8 000,00 € HT"],
    [["CA semaine par semaine en novembre", "et les couverts"], "363 couverts en moyenne sur 4 semaines entières"],
    [["CA hors dimanche en novembre", "et sans le samedi"], "26 000,00 € HT sans les samedis"],
    [
      ["évolution de la masse salariale depuis octobre", "et la marge"],
      "24 800,00 € en novembre 2026, soit 80 % du CA HT",
    ],
    [
      ["si je fais 10000 euros de plus je gagne combien", "et avec 5000 de moins"],
      "environ 4 000,00 € de résultat de moins",
    ],
    [["combien de CA pour financer un salaire de 2500", "et de 3000"], "Il faut environ 3 750,00 € HT"],
  ])("%j", async (questions, attendu) => {
    let r: Awaited<ReturnType<typeof repondre>> | null = null;
    for (const q of questions) r = await repondre(A.ctx, q, vue, r?.contexte ?? null, NOW);
    expect(plat(r!.blocs[0]!.texte)).toContain(attendu);
  });
});

describe("équipe et achats", () => {
  it.each([
    ["qui a fait plus de 35 heures la semaine dernière", "1 personne avec plus de 35 h : Lina"],
    ["qui a fait moins de 20 heures la semaine dernière", "1 personne avec moins de 20 h : Tom"],
    ["moyenne d'heures par semaine de Lina", "10 h par semaine en moyenne. Lina"],
    ["combien de temps partiels", "1 personne à temps partiel"],
    ["nombre de CDI", "2 personnes en CDI"],
    ["montant moyen d'une facture en novembre", "6 200,00 € HT par facture en moyenne, sur 1 facture"],
  ])("« %s »", async (q, attendu) => expect((await un(q)).texte).toContain(attendu));

  it("« combien de beurre je consomme par semaine » : la limite est dite, et non les ventes", async () => {
    expect((await un("combien de beurre je consomme par semaine")).titre).toBe("Consommation d'un produit");
  });
});

it("une limite que la réponse n'applique pas est dite", async () => {
  const b = await un("combien de couverts en novembre pour plus de 3000 €");
  expect(b.texte).toContain("je n'ai pas compris « plus de 3000 € »");
  expect(b.certitude).toBe("partielle");
});

it("le voisin ne voit aucun de ces montants", async () => {
  for (const q of [
    "CA semaine par semaine en novembre",
    "CA alcool en novembre",
    "achats moyens par mois",
    "tickets de plus de 100 €",
  ])
    expect((await un(q, B.ctx)).texte).not.toMatch(/\d{3},\d\d €/);
});

it("sans le droit de voir les ventes, aucun calcul", async () => {
  // Le rôle Employé ne voit pas les ventes.
  const ctx = { ...A.ctx, role: "staff" as const, permissions: null };
  const b = await un("combien de jours au dessus de 1500 € en novembre", ctx);
  expect(b.texte).not.toContain("1 jour");
});

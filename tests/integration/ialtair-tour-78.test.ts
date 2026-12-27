/** IA.LTAIR : questions neuves du tour 78 (CA15-134 à 136, C15-813 à 840). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { relireSuite } from "@/lib/ialtair/suites";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createEmployee } from "@/lib/services/team/team";
import { addDaysIso } from "@/lib/reports/period";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
type Locataire = Awaited<ReturnType<typeof makeTenant>>;
let A: Locataire, B: Locataire;
const poserA = async (t: Locataire, ...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(t.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};
const dire = async (...questions: string[]) => (await poserA(B, ...questions))[0]!;
const seul = async (...questions: string[]) => (await poserA(A, ...questions))[0]!;
const tous = async (...questions: string[]) => await poserA(B, ...questions);
const plat = (x: string) => x.replace(/[\u00a0\u202f]/g, " ");

/** Une adresse, avec le CA hors taxe de chaque date. */
async function adresse(
  t: Awaited<ReturnType<typeof makeTenant>>,
  nom: string,
  jours: readonly (readonly [string, string, string | null, number, string])[],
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
      rowHash: `tour78-${nom}-${n}`,
    })),
  );
  return establishmentId;
}

/** Du lundi au samedi : 100 € et 4 couverts le midi, 200 € et 5 couverts le soir. Le dimanche, le midi seul. */
function ventes(sansService: boolean) {
  return Array.from({ length: 722 }, (_, n) => addDaysIso("2025-01-01", n)).flatMap((d) => {
    const j = new Date(`${d}T12:00:00Z`).getUTCDay();
    // Le samedi soir est passé de 600 € en octobre à 450 € en novembre.
    const soir = j === 5 ? "400.00" : j === 6 ? (d < "2026-11-01" ? "600.00" : "450.00") : "200.00";
    return [
      [d, "100.00", "Midi", 4, "Formule midi"] as const,
      ...(j ? [[d, soir, "Soir", 5, "Plat du soir"] as const] : []),
      ...(sansService ? [[d, "50.00", null, 2, "Café"] as const] : []),
    ];
  });
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour78");
  B = await makeTenant("Tour78b");
  await adresse(A, "Brasserie Essai", ventes(false));
  const est = await adresse(B, "Bistrot Essai", ventes(true));
  const cremerie = (await createSupplier(B.ctx, { name: "Crèmerie Essai" })).id;
  for (const [invoiceDate, beurre] of [
    ["2026-06-10", "7.00"],
    ["2026-09-08", "8.00"],
    ["2026-12-01", "10.00"],
    ["2026-12-15", "10.00"],
  ] as const)
    await createInvoice(B.ctx, {
      establishmentId: est,
      supplierId: cremerie,
      invoiceNumber: `F-${invoiceDate}`,
      invoiceDate,
      lines: [
        ["Beurre doux", beurre],
        ["Farine", "1.00"],
      ].map(([label, unitPriceHt]) => ({
        label: label!,
        category: "food" as const,
        quantity: "10",
        unit: "kg",
        unitPriceHt: unitPriceHt!,
        vatRate: "5.5",
        trackPrice: true,
      })),
    });
  const equipe: string[] = [];
  for (const [firstName, weeklyHours, team, position] of [
    ["Lou", "24", "Salle", "Serveuse"],
    ["Yanis", "35", "Cuisine", "Commis de cuisine"],
    ["Camille", "39", "Cuisine", "Chef de cuisine"],
  ] as const)
    equipe.push(
      (
        await createEmployee(B.ctx, {
          establishmentId: est,
          team,
          firstName,
          birthName: "Fictif",
          contract: { kind: "cdi", startDate: "2025-11-03", position, weeklyHours, hourlyRateGross: "13" },
        })
      ).id,
    );
  await db.insert(schema.planningAbsences).values(
    [
      [equipe[0]!, "2026-03-03", "conge_paye"],
      [equipe[0]!, "2026-03-04", "conge_paye"],
      [equipe[1]!, "2026-04-07", "conge_paye"],
      [equipe[2]!, "2026-04-08", "maladie"],
      // Posé, mais pas encore pris.
      [equipe[2]!, "2026-12-30", "conge_paye"],
    ].map(([employeeId, date, kind]) => ({
      organizationId: B.org.id,
      employeeId: employeeId!,
      date: date!,
      kind: kind as "conge_paye" | "maladie",
      part: "journee" as const,
      createdBy: B.userId,
    })),
  );
  await db.insert(schema.reservations).values(
    [6, 2].map((covers) => ({
      organizationId: B.org.id,
      establishmentId: est,
      day: "2026-12-24",
      time: "20:00",
      startsAt: new Date("2026-12-24T19:00:00Z"),
      endsAt: new Date("2026-12-24T21:00:00Z"),
      covers,
      name: "Essai",
      phone: "0100000000",
      createdBy: B.userId,
      status: "confirmee" as const,
    })),
  );
  // Lou travaille deux dimanches, un mardi et un samedi de décembre, de 18 h à 23 h.
  await db.insert(schema.shifts).values(
    ["2026-12-06", "2026-12-13", "2026-12-15", "2026-12-26"].map((date) => ({
      organizationId: B.org.id,
      establishmentId: est,
      employeeId: equipe[0]!,
      date,
      team: "Salle",
      startTime: "18:00",
      endTime: "23:00",
      createdBy: B.userId,
    })),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("la relecture du tour 77", () => {
  it("les achats chez un fournisseur, dits à l'envers (CA15-134)", async () =>
    expect((await dire("Combien m'a facturé la crèmerie en décembre ?")).titre).toBe("Achats chez Crèmerie Essai"));
  it("deux jours, puis leur écart (CA15-135)", async () => {
    const b = await seul("le CA de lundi et mardi dernier", "ça fait combien d'écart ?");
    expect(b.titre).toBe("Chiffre d'affaires");
    expect(plat(b.texte)).toMatch(/par rapport au mardi 22\/12\/2026/);
  });
  it.each([
    "Entre octobre et décembre quel mois a le mieux marché ?",
    "Quel mois a le mieux marché entre octobre et décembre ?",
  ])("%s : novembre compte aussi (CA15-136)", async (q) => {
    const b = await seul(q);
    expect(b.titre).toBe("Ventes par mois");
    expect(plat(b.texte)).toMatch(/meilleur mois est octobre 2026.*plus faible novembre 2026/);
  });
  it("une prévision trop proche de l'an dernier ne dit ni plus ni moins", async () => {
    const b = await seul("Je serai à combien à la fin du mois ?", "c'est mieux que l'an dernier ?");
    expect(plat(b.texte)).toMatch(/^(?:À peu près autant|Sans doute (?:plus|moins)|Environ)/);
  });
  it.each([
    ["Combien de personnes en CDD ?", "Effectif"],
    ["Minimum légal pour un commis", "SMIC"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
});

describe("la conversation garde le sujet", () => {
  it("un sens affirmé, puis « de combien ? » : la même question, avec son écart", () => {
    const dite = "mon ticket moyen a baisse";
    expect(
      relireSuite("de combien", {
        sujets: ["couverts"],
        quand: "",
        unAnAvant: null,
        contre: null,
        derniere: dite,
        question: dite,
        produit: null,
        nommeUnJour: false,
      }),
    ).toBe(dite);
  });
  it("une plage de jours garde son mois", async () => {
    const b = await seul("Ventes du 1er au 15 novembre", "et du 16 au 30 ?");
    expect(b.portee).toContain("du 16 au 30 novembre 2026");
  });
  it("un autre mois, « c'était mieux ? » : le même chiffre, comparé", async () => {
    const b = await seul("CA de novembre", "et octobre c'était mieux ?");
    expect(b.portee).toContain("octobre 2026");
    expect(plat(b.texte)).toContain("par rapport à novembre 2026");
  });
  it("le meilleur jour de la semaine montrée, et non un jour type", async () => {
    const b = await seul("Ventes de la semaine dernière jour par jour", "quel jour était le meilleur ?");
    expect(b.titre).toBe("Ventes jour par jour");
    expect(plat(b.texte)).toContain("Le meilleur : le samedi 19/12/2026 (550,00 € HT)");
  });
  it("50 couverts à 35 euros, puis 60, puis 40 euros", async () => {
    const q = "Avec 50 couverts à 35 euros je fais combien ?";
    expect(plat((await seul(q)).texte)).toContain("1 750,00");
    expect(plat((await seul(q, "et avec 60 ?")).texte)).toContain("2 100,00");
    expect(plat((await seul(q, "et avec 60 ?", "et à 40 euros ?")).texte)).toContain("2 400,00");
  });
});

describe("le planning, les réservations et les pointages", () => {
  it("qui commence à une heure précise", async () => {
    expect(plat((await dire("Qui commence à 18h samedi ?")).texte)).toMatch(/^Lou commence à 18:00\./);
    expect(plat((await dire("Qui finit à 22h samedi ?")).texte)).toMatch(/^Personne ne finit à 22:00\./);
  });
  it("11 h est une heure, et non le repos entre deux journées", async () => {
    expect((await dire("Qui commence à 11h samedi ?")).titre).toBe("Qui travaille");
    expect((await dire("11h de repos c'est obligatoire ?")).titre).toBe("Repos entre deux journées");
  });
  it("la table du nombre demandé", async () => {
    expect(plat((await dire("Qui a réservé pour 6 ?")).texte)).toBe("1 réservation pour 6 couverts.");
    expect(plat((await dire("Qui a réservé pour 5 ?")).texte)).toMatch(/^Aucune réservation pour 5/);
  });
  it("arrivée : le pointage ; commence : l'horaire prévu", async () => {
    expect((await dire("Camille est arrivée à quelle heure hier ?")).titre).toContain("Pointages : Camille");
    expect((await dire("Lou commence à quelle heure samedi ?")).titre).toContain("Horaires : Lou");
  });
});

describe("une comparaison impossible est dite", () => {
  it("la marge", async () => {
    const b = await seul("Ma marge a augmenté ?");
    expect(plat(b.texte)).toMatch(/par rapport|Je ne peux pas/);
  });
  it("deux soirs : une seule des deux dates en référence", async () => {
    const b = await seul("Samedi soir par rapport à vendredi soir");
    expect(plat(b.texte)).toMatch(/12,5 % de plus que vendredi 18 décembre 2026 \(400,00 €\)/);
  });
});

describe("un calcul écrit dans la question", () => {
  it.each([
    ["Combien de mois pour rembourser un four à 6000 euros si je gagne 500 par mois ?", "Il faut 12 mois"],
    ["Quel prix pour un dessert qui coûte 2 euros 50 ?", "8,33 € HT"],
    ["C'est quand Pâques ?", "dimanche 28/03/2027"],
    ["La Toussaint c'est quel jour en 2027 ?", "lundi 01/11/2027"],
    ["Le mois de janvier est mauvais d'habitude ?", "Janvier 2026 est votre mois n°"],
    ["On fait combien par jour ?", "en moyenne par jour"],
  ])("%s", async (q, texte) => expect(plat((await seul(q)).texte)).toContain(texte));
});

describe("chaque question reçoit sa réponse, sa règle ou sa limite", () => {
  it.each([
    ["J'ai droit à combien de jours pour payer un fournisseur ?", "Délai pour payer un fournisseur"],
    ["J'ai combien de temps pour payer mon boucher ?", "Délai pour payer un fournisseur"],
    ["Je peux servir un steak tartare ?", "Servir un tartare"],
    ["Quand est-ce que je clôture mes comptes ?", "Clôture des comptes"],
    ["Je peux déduire mes repas ?", "Déduire vos repas"],
    ["Est-ce que ma carte est trop longue ?", "La longueur de la carte"],
    ["Combien de plats dans ma carte ?", "Taille de votre carte"],
    ["Est-ce que j'ai le droit de fouiller un casier ?", "Ouvrir le casier d'un salarié"],
    ["Comment vendre plus de vin ?", "En vendre plus"],
    ["Je suis débordé", "Quand c'est trop"],
    ["Tu gardes mes données ?", "Vos données"],
    ["Je peux servir un mineur accompagné ?", "Alcool et client mineur"],
    ["On ouvre à Noël je paie combien en plus ?", "Jour férié travaillé"],
    ["Quel est mon taux de TVA sur l'alcool ?", "Taux de TVA"],
    ["Un serveur en plus me coûte combien par mois ?", "Coût d'une embauche"],
    ["Quels produits j'ai ouverts aujourd'hui ?", "Produits ouverts"],
    ["Quelle sera ma plus mauvaise semaine ?", "La semaine la plus calme à venir"],
    ["J'ai trop de stock de quoi ?", "Stock en trop"],
    ["Combien d'argent dort dans mon stock ?", "Stock"],
    ["Qui m'a livré cette semaine ?", "Livraisons reçues"],
    ["Combien d'écarts de température ce mois-ci ?", "Températures relevées"],
    ["Je dois payer combien d'impôts cette année ?", "Impôt sur les bénéfices estimé"],
    ["Combien de commissions je paie à la livraison ?", "Charges"],
    ["Le café ça se vend combien par jour ?", "Ventes : café"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it.each([
    ["Combien il me faudra d'argent en janvier ?", "tresorerie"],
    ["C'est quoi les chiffres importants ce matin ?", "compte_rendu"],
    ["Résume ma journée", "compte_rendu"],
    ["Mon prime cost est à combien ?", "prime_cost"],
  ])("%s", async (q, sujet) => expect((await dire(q)).sujet).toBe(sujet));
  it("un indicateur n'est pas un produit à chercher", async () =>
    expect(await tous("Mon prime cost est à combien ?")).toHaveLength(1));
});

/** IA.LTAIR : questions neuves des tours 140 à 143. */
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
  T = await makeTenant("tour140");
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

describe("tours 140 et 141", () => {
  it.each([
    [
      ["J'ai assez de trésorerie pour acheter un four à 8 000 € ?", "et si je le paie en trois fois ?"],
      /Paiement en 3/,
    ],
    [["Quel jour de la semaine je fais le moins de couverts ?", "et le plus ?"], /Couverts par jour/],
    [["Mon ticket moyen du soir est meilleur que celui du midi ?"], /Ticket moyen le soir/],
    [["Un client a laissé son manteau, je le garde combien de temps ?"], /objet oublié/],
    [["Objet trouvé en salle"], /objet oublié/],
    [["Un client veut payer en trois cartes, c'est possible ?"], /plusieurs cartes/],
    [["L'addition partagée en trois"], /Partager une addition/],
    [["Je peux garder la sauce tomate combien de jours ?"], /Conserver un produit/],
    [["Est-ce que mes prix sont trop bas ?", "de combien je peux augmenter ?"], /Prix de la carte/],
    [["Est-ce que je dois déclarer un stagiaire ?"], /Accueillir un stagiaire/],
    [["Je prends un stagiaire, je fais quoi ?"], /Accueillir un stagiaire/],
    [["Un stagiaire doit être payé ?"], /Payer un stagiaire/],
    [["Ma serveuse allaite, elle a droit à une pause ?"], /salariée qui allaite/],
    [["Combien de tables je dois servir pour gagner 500 € ?"], /gagner 500/],
    [["Le cuisinier a oublié d'éteindre le four hier soir"], /resté allumé/],
    [["On a laissé le gaz ouvert"], /resté allumé/],
    [["On sent le gaz"], /Odeur de gaz/],
    [["Une table n'a pas réservé et on est plein, je fais quoi ?"], /sans réservation/],
    [["Comment calmer un client énervé ?", "il refuse de partir"], /violente/],
    [["Je dois donner un reçu pour chaque client ?"], /note ou une facture/],
    [["Je peux mettre de la musique en terrasse ?", "jusqu'à quelle heure ?"], /fin de la terrasse/],
    [["Quel est mon plus gros fournisseur ?", "j'ai dépensé combien chez lui ?"], /^Achats/],
    [["Peut-on refuser un client avec un chien ?", "et un chien guide ?"], /Un chien au restaurant/],
    [["Quelle assurance est obligatoire ?"], /assurances obligatoires/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));

  it("dit l'inverse à la question suivante", async () => {
    const [moins, plus] = [
      await dire("Quel jour je fais le moins de couverts ?"),
      await dire("Quel jour de la semaine je fais le moins de couverts ?", "et le plus ?"),
    ];
    expect(moins.texte).toMatch(/le moins de couverts/);
    expect(plus.texte).toMatch(/le plus de couverts/);
  });
  it("garde la comparaison quand on demande pourquoi", async () => {
    for (const qs of [
      ["Compare novembre et décembre", "pourquoi cette différence ?"],
      ["Pourquoi décembre est meilleur que novembre ?"],
    ])
      expect((await dire(...qs)).texte).toMatch(/novembre 2026/);
  });
  it("compte les mois de résultat, ou dit qu'il ne sait pas", async () =>
    expect((await dire("Combien de temps pour rembourser un investissement de 20 000 € ?")).texte).toMatch(
      /20.000,00 €|charges de cette période/,
    ));
  it("dit le sens des ventes d'un produit", async () =>
    expect((await dire("Est-ce que je vends moins de café ?")).texte).toMatch(/^Ces ventes sont/));
});

describe("tours 142 et 143", () => {
  it.each([
    [["Est-ce que j'ai trop de monde le dimanche ?"], /Personnel par jour|Masse salariale/],
    [["Je peux prendre un intérimaire ?"], /Prendre un intérimaire/],
    [["Le café me coûte combien à l'achat ?"], /Prix/],
    [["Il fait 35 degrés en cuisine", "les cuisiniers peuvent refuser de travailler ?"], /droit de retrait/],
    [["Quelle note j'ai sur Google ?", "comment l'améliorer ?"], /Améliorer votre note/],
    [["Ma banque me demande un prévisionnel"], /prévisionnel pour la banque/],
    [["Combien d'allergènes il faut afficher ?"], /allergènes/],
    [["Un client menace de porter plainte"], /menace d'un procès/],
    [["Un salarié ne veut pas porter sa tenue"], /ne porte pas sa tenue/],
    [["Combien d'allergènes sur ma carte ?"], /^Allergènes$/],
    [["Un salarié a volé dans la caisse", "je porte plainte ?"], /Porter plainte/],
    [["On peut fumer en terrasse ?", "et la cigarette électronique ?"], /cigarette électronique/],
    [["Je fais une soupe à 6 €, elle me coûte 1,20 €, c'est bien ?", "et si je la vends 7 € ?"], /Marge d'un plat/],
    [["Le compteur a disjoncté", "ça recommence"], /disjoncteur saute/],
    [["Le courant saute tout le temps"], /disjoncteur saute/],
    [["Le courant a sauté"], /produits froids/],
    [["Un client veut réserver pour 40 personnes", "je lui demande combien d'arrhes ?"], /acompte à un groupe/],
    [["Mon serveur arrive en tongs"], /tenue de l'équipe/],
    [["Qui paie la tenue des serveurs ?"], /tenue de travail/],
    [["Je peux filmer mes salariés ?", "et le son ?"], /enregistrent le son/],
    [["Le lave-vaisselle sent mauvais"], /mauvaise odeur/],
    [["Quel est le bon moment pour augmenter mes prix ?"], /Quand changer ses prix/],
    [["Je fais travailler mes salariés le 25 décembre, je paie quoi ?"], /Jour férié travaillé/],
    [["Comment ajouter un utilisateur ?", "il verra tout ?"], /accès à vos chiffres/],
    [["C'est quoi la marge brute ?", "et la nette ?"], /Marge nette/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));

  it("compte les personnes au travail chaque jour de la semaine, sans les jours vides", async () => {
    const plus = await dire("Quel jour j'ai le plus de personnes au travail ?");
    expect(plus.titre).toBe("Personnes au travail par jour de la semaine");
    expect(plus.texte).toMatch(/le mardi : 0,5 en moyenne/);
    const moins = await dire("Quel jour j'ai le moins de personnel ?");
    expect(moins.texte).toMatch(/le lundi : 0,3 en moyenne/);
    expect(moins.points![0]).toMatch(/Aucun horaire au planning le mercredi/);
  });
  it("garde la date de la DSN dans les échéances", async () =>
    expect((await dire("Quand est-ce que je dois faire la DSN ?")).sujet).toBe("echeances"));
});

describe("retours de la relecture (CA15-250, CA15-251)", () => {
  it.each([
    ["La poubelle fume", /feu de poubelle/],
    ["Un feu de poubelle dehors", /feu de poubelle/],
    ["Il y a le feu en cuisine", /Un feu en cuisine/],
    ["La poubelle est pleine", /^(?!Un feu)/],
    ["Mes serveurs fument près des poubelles", /^(?!Un feu)/],
    ["Une cliente allaitante peut boire du vin ?", /qui allaite et l'alcool/],
    ["Quels contrôles de caisse sont en retard ?", /tickets Z/],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toMatch(titre));
  it("ne conseille pas l'extincteur de la friteuse pour une poubelle", async () =>
    expect((await dire("Un feu de poubelle dehors")).texte).not.toMatch(/classe F/));
});

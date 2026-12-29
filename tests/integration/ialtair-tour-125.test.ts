/** IA.LTAIR : questions neuves des tours 125 à 131. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { relireApresUneRegle } from "@/lib/ialtair/suites";
import { lireQuestion } from "@/lib/ialtair/intentions";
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
      [d, samedi ? "300.00" : "200.00", "Soir", 5, "Plat du soir"] as const,
      [d, "20.00", "Midi", null, "Café"] as const,
    ];
  });

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("tour115");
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
  await personne("Nadia", ["2026-12-21", "2026-12-22"]);
  await personne("Oscar", ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26"]);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 125", () => {
  it.each([
    [["On vient de se faire cambrioler cette nuit"], /Un vol au restaurant/],
    [["Nous venons de nous faire voler"], /Un vol au restaurant/],
    [["Le plombier a cassé un carreau"], /artisan a abîmé/],
    [["Le plombier a cassé un carreau", "on peut lui retenir ?"], /artisan a abîmé/],
    [["La société de ménage a cassé une vitre", "c'est à eux de payer ?"], /artisan a abîmé/],
    [["Un serveur a cassé un verre", "on peut lui retenir ?"], /par un salarié/],
    [["Il refuse de payer son plat"], /refuse de payer/],
    [["Ils refusent de payer l'addition"], /refuse de payer/],
    [["Le client a oublié son portefeuille"], /portefeuille oublié/],
    [["Un client a oublié son manteau"], /Un objet oublié/],
    [["Bonjour, tu peux me dire où j'en suis ce mois-ci ?"], /Chiffre d'affaires/],
    [["On était complet hier ?"], /Couverts/],
    [["Mon chef est nul"], /pas au niveau/],
    [["Mon plongeur casse tout"], /casse souvent/],
    [["Combien je fais en livraison ?"], /Ventes par canal/],
    [["Lina veut passer à temps partiel", "je peux refuser ?"], /Refuser un temps partiel/],
    [["J'ai besoin d'un crédit pour un four", "combien par mois sur 5 ans ?"], /Mensualité d'un crédit/],
    [["Le contrat de Yanis se termine quand ?", "je peux le renouveler ?"], /Renouveler un CDD/],
    [["Mon stock de vin vaut combien ?", "et il en reste pour combien de temps ?"], /Rotation du stock/],
    [["Est-ce que j'ai assez pour payer les salaires en janvier ?", "et les charges ?"], /Charges/],
    [["Je suis à découvert", "la banque peut me couper ?"], /arrêter le découvert/],
    [["Je suis en retard sur mon loyer", "je risque quoi ?"], /loyer en retard/],
    [["Mon loyer de décembre est payé ?"], /Charges/],
    [["Un voisin se plaint du bruit", "il peut me faire fermer ?"], /voisin peut-il faire fermer/],
    [["On ferme plus tôt ce soir", "je préviens qui ?"], /Prévenir d'une fermeture/],
    [["Ma carte est trop longue ?", "je garde combien de plats ?"], /longueur de la carte/],
    [["Je peux payer mes salariés en espèces ?", "jusqu'à combien ?"], /salaire en espèces/],
    [["Le lave-vaisselle est mort", "j'en rachète un ou je répare ?"], /Réparer ou remplacer/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
});

describe("tour 126", () => {
  it.each([
    [["Je veux installer des caméras"], /Caméras et équipe/],
    [["Je veux installer des caméras", "je dois prévenir les salariés ?"], /Caméras et équipe/],
    [["Je veux installer des caméras", "je garde les images combien de temps ?"], /images des caméras/],
    [["Le CA de la Saint-Sylvestre l'an dernier", "on fera pareil cette année ?"], /Prévision du chiffre/],
    [["On a perdu combien en gaspillage ce mois ?", "c'est quoi le pire ?"], /Pertes et gaspillage/],
    [["Mon fournisseur de viande est en rupture", "j'appelle qui d'autre ?"], /Vos fournisseurs/],
    [["Un salarié a insulté un client"], /désagréable/],
    [["Un client insulte ma serveuse"], /personne violente/],
    [["Je peux servir un steak saignant ?", "et à un enfant ?"], /bleue ou saignante/],
    [["Combien coûte l'ouverture du dimanche ?"], /jour de la semaine/],
    [["Je peux faire travailler un apprenti le soir ?"], /apprenti le soir/],
    [["Je peux faire travailler un apprenti le soir ?", "jusqu'à quelle heure ?"], /apprenti le soir/],
    [["Je veux mettre une alarme"], /alarme contre le vol/],
    [["Quand passe le contrôle du monte-charge ?"], /^(?!Charges)/],
    [["La paie est prête ?"], /Heures pour le comptable/],
    [["La paie est prête ?", "j'envoie à qui ?"], /Heures pour le comptable/],
    [["Le terminal de paiement est lent"], /terminal de paiement/],
    [["Je veux ouvrir un compte pour le chef", "il verra les salaires ?"], /accès à vos chiffres/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
});

describe("tours 127 et 128", () => {
  it.each([
    [["Je peux donner les invendus à une association ?"], /Donner ses invendus/],
    [["Je peux donner les invendus à une association ?", "il faut un papier ?"], /Donner ses invendus/],
    [["Un client veut emporter ses restes"], /emporter ses restes/],
    [["Un salarié a fait un malaise hier", "je déclare ça à qui ?"], /Accident au travail/],
    [["Est-ce que je suis rentable le lundi ?", "je ferais mieux de fermer ?"], /jour de la semaine/],
    [["J'ai pas eu le temps de faire les relevés ce matin", "c'est grave ?"], /relevé oublié/],
    [["Une cliente veut une facture au nom de sa société", "je dois mettre quoi dessus ?"], /mentions d'une facture/],
    [["Yanis me demande une attestation d'employeur"], /Attestation de travail/],
    [["Je dois acheter combien d'œufs pour le brunch ?"], /Quantité à prévoir/],
    [["Le frigo est à 8 degrés", "même le fromage ?"], /Que jeter/],
    [["Il me faut un nouveau comptable"], /Changer de comptable/],
    [["Combien de temps pour rembourser le four ?"], /investissement/],
    [["C'est quoi un bon ratio de personnel ?", "je suis à combien ?"], /Masse salariale/],
    [["Mon site ne marche plus"], /site internet/],
    [["Je veux changer le prix du menu", "tu me conseilles combien ?"], /prix d'un plat/],
    [["Je peux fermer entre Noël et le jour de l'an ?"], /Si vous fermez/],
    [["Pourquoi j'ai moins d'argent que mon bénéfice ?"], /Bénéfice et argent en banque/],
    [["Je veux embaucher un cuisinier", "ça me coûtera combien par mois ?"], /Coût d'une embauche/],
    [["Il me reste du saumon d'avant-hier"], /reste d'un autre jour/],
    [["Il me reste du saumon d'avant-hier", "je peux le servir ?"], /reste d'un autre jour/],
    [["Il reste des clients d'hier"], /^(?!Un produit)/],
    [["Des clients fument en terrasse", "j'ai le droit de l'interdire ?"], /Fumer/],
    [["Une serveuse pleure"], /équipe va mal/],
    [["Mes ventes s'effondrent"], /^(?!Une personne)/],
    [["On a oublié de facturer un client"], /pas facturé/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
});

describe("retours de la relecture (CA15-226, 228 et 229)", () => {
  it.each([
    [["Quel est le produit le plus ancien en stock ?"], /produit le plus ancien/],
    [["Quelle bouteille est la plus ancienne en cave ?"], /produit le plus ancien/],
    [["Qui est le salarié le plus ancien ?"], /^Ancienneté/],
    [["Un client ne peut pas payer, il a oublié sa carte"], /ne peut pas payer/],
    [["Un client a oublié sa carte chez lui"], /ne peut pas payer/],
    [["Une cliente a oublié sa carte à table"], /carte bancaire d'un client oubliée/],
    [["Le voyant est rouge après la coupure"], /voyant rouge/],
    [["Le voyant du frigo est rouge après la coupure de courant"], /Coupure de courant|voyant rouge/],
    [["Il y a eu une coupure cette nuit"], /Coupure de courant/],
    [["Le temps partiel, combien de coupures ?"], /temps partiel/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
});

describe("une personne prise ou écrasée (CA15-230)", () => {
  it.each([
    "Une personne prise dans une machine",
    "La trancheuse a pris la manche de Léa",
    "Léa est happée par la machine à pâtes",
    "Le hachoir a pris son foulard",
    "Il a la main coincée dans la trancheuse",
    "Le monte-charge a pris Lina",
  ])("%s", async (q) => expect((await dire(q)).titre).toBe("Une personne prise dans une machine"));
  it.each([
    "Quelqu'un est écrasé sous une étagère",
    "Une étagère est tombée sur Karim",
    "Le frigo est tombé sur un livreur",
    "Une palette est tombée sur Karim, il est coincé dessous",
    "Une étagère est tombée sur Karim ce matin",
    "Le four a basculé sur le commis et il est bloqué",
    "Un commis est bloqué sous une palette",
    "Je suis bloqué sous une palette",
    "Un client s'est fait écraser par une étagère",
  ])("%s", async (q) => expect((await dire(q)).titre).toBe("Une personne écrasée ou coincée sous un objet"));
  it.each([
    "La trancheuse est tombée en panne",
    "Un carton est tombé sur le sol",
    "La porte du four est bloquée",
    "Une photo prise dans la cuisine",
    "On est coincés entre deux services",
    "Je suis écrasé par les charges",
    "Le contrôle est tombé sur moi",
    "La machine prend de la place",
    "Le four a pris feu",
    "Ma veste est restée dans la machine à laver",
  ])("sans accident : %s", async (q) => expect((await dire(q)).titre).not.toMatch(/Une personne/));
  it("garde le midi et le soir d'un jour précis", async () =>
    expect((await dire("ticket moyen le midi contre le soir le samedi en novembre")).titre).toMatch(/soir/));
});

describe("réponses gardées après la reprise de main", () => {
  it.each([
    [["combien de personnel pour samedi"], /Proposition de planning/],
    [["CA vacances de février"], /Chiffre d'affaires/],
    [["mon assurance est payée ce mois-ci ?"], /^Charges|^Assurance/],
    [["combien il reste à la fin du mois"], /Résultat/],
    [["Je prévois quel CA en mars à la brasserie ?", "ce sera mieux que cette année ?"], /Prévision/],
    [["Ça va mieux que l'année dernière ?"], /^Chiffre d'affaires/],
    [["Un verre est cassé, tout est par terre"], /^(?!Une personne)/],
    [["Un client casse tout"], /Une personne violente/],
    [["Il casse tout dans la salle"], /Une personne violente/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
  it("garde une prévision pour un mois à venir", () =>
    expect(lireQuestion("CA en mars prochain").intentions).toEqual(["prevision_ca"]));
});

describe("tour 129", () => {
  it.each([
    [["Échéances de janvier"], /Prochaines dates à payer/],
    [["Mon cuisinier fait trop de gaspillage"], /Réduire le gaspillage/],
    [["Il reste combien de jours de congés à Karim ?", "il peut les poser en janvier ?"], /dates de congés/],
    [["Un serveur ne veut pas couper ses cheveux"], /Cheveux/],
    [["Je peux faire travailler quelqu'un le 25 décembre ?"], /jour férié/],
    [["Un livreur me demande de signer sans vérifier"], /Signer une livraison/],
    [["Quelle est ma marge sur les boissons ?", "et sur la cuisine ?"], /Marge d'une famille/],
    [["Il faut que je change mes prix quand ?"], /Quand changer ses prix/],
    [["Mon apprenti a 17 ans, il peut finir à minuit ?", "et à 18 ans ?"], /18 ans/],
    [["Comment je peux faire venir plus de monde le mardi ?"], /Remplir un service/],
    [["Un salarié m'a menti sur son CV"], /mensonge/],
    [["Le chef veut une augmentation de 200 euros", "ça me coûte combien par an ?"], /augmentation/],
    [["Mon assureur demande la facture du four"], /Retrouver une facture/],
    [["On peut ouvrir demain si on n'est que trois ?"], /équipe réduite/],
    [["Je peux imposer une tenue à mes serveurs ?"], /Imposer une tenue/],
    [["Un client veut privatiser la terrasse samedi", "je lui demande combien d'acompte ?"], /groupe|privatisation/i],
    [["Un client a trouvé un cheveu"], /trouvé quelque chose/],
    [["La prime de fin d'année"], /^(?!Primes versées)/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
  it("compte les primes notées, et non les ventes", async () => {
    const vide = await dire("Combien j'ai donné de primes l'an dernier ?");
    expect([vide.titre, vide.certitude]).toEqual(["Primes versées", "absente"]);
    const [e] = await db.select().from(schema.employees).limit(1);
    await db.insert(schema.payrollBonuses).values({
      organizationId: T.org.id,
      establishmentId: e!.establishmentId!,
      employeeId: e!.id,
      date: "2026-12-10",
      label: "Prime de service",
      amountGross: "150.50",
      createdBy: T.ctx.userId,
    });
    const b = await dire("Combien j'ai donné de primes cette année ?");
    expect(b.texte).toMatch(/1 prime notée pour 1 personne : 150,50/);
  });
});

describe("tour 130", () => {
  it.each([
    [["Une caisse de vin est tombée sur le pied de Karim"], /personne blessée/],
    [["Le frigo est tombé sur la jambe de Paul"], /personne blessée/],
    [["Un carton est tombé sur la tête de Léa"], /personne blessée/],
    [["La trappe est retombée sur les doigts de Marie"], /personne blessée/],
    [["Une étagère est tombée sur Karim"], /écrasée ou coincée/],
    [["Le frigo est tombé en panne"], /froid en panne/],
    [["De l'eau tombe sur la tête des clients"], /fuite d'eau/],
    [["La nappe est tombée sur les genoux du client"], /^(?!.*blessée)/],
    [["Peut-on ouvrir à 2 en salle le midi"], /équipe réduite/],
    [["Un salarié qui ment sur son CV"], /mensonge/],
    [["Quel est le plat que personne ne commande ?"], /moins vendus/],
    [["Mon serveur a cassé dix assiettes aujourd'hui"], /vaisselle cassée/],
    [["On m'a livré du bœuf au lieu du veau", "je garde ou je renvoie ?"], /livraison qui ne correspond pas/],
    [["Combien de pauses pour un shift de 7 heures ?"], /^Pause$/],
    [["Le comptable me réclame les relevés de banque"], /relevés de banque/],
    [["J'ai besoin d'un plongeur ce soir"], /service proche/],
    [["Un inspecteur du travail arrive demain", "qu'est-ce qu'il va regarder ?"], /Contrôle du travail/],
    [["Mon commis ne sait pas couper les légumes"], /geste de métier/],
    [["Le pain coûte trop cher", "je le fais moi-même ?"], /Faire son pain/],
    [["Le lave-vaisselle ne chauffe plus", "on fait comment ce soir ?"], /vaisselle/],
    [["Qui a fait la caisse hier ?"], /Qui a fait la caisse/],
    [["Je dois garder les bons de livraison combien de temps ?"], /bons de livraison/],
    [["Je dois garder les bons de livraison combien de temps ?", "et les tickets de caisse ?"], /Garder les factures/],
    [["Peut-on resservir le pain non mangé ?"], /revient de table/],
    [["Quel plat faire avec mes restes de poulet ?"], /Cuisiner les restes/],
    [["Comment je fais pour savoir si mon équipe est contente ?"], /équipe va bien/],
    [["Quel est le salaire du chef ?", "et du second ?"], /Salaire d'une personne/],
    [["Combien de factures j'ai reçues ce mois-ci ?", "et payées ?"], /Factures à payer/],
    [["Je veux donner une prime de Noël", "combien ça me coûte pour 300 euros ?"], /Coût d'une prime/],
    [["Dois-je mettre l'origine de la viande sur la carte ?"], /origine des viandes/],
    [["Dois-je mettre l'origine de la viande sur la carte ?", "et pour le poisson ?"], /origine du poisson/],
    [["Mon poulet vient de quel pays ?"], /^(?!L'origine des viandes)/],
    [["Faut-il un contrat pour un stagiaire de 3 jours ?"], /convention de stage/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
});

describe("tour 131", () => {
  it.each([
    [["Mes ventes d'alcool montent ou baissent ?", "et les softs ?"], /boissons sans alcool/],
    [["Combien de salariés ont plus de 35 heures cette semaine ?"], /Heures de travail/],
    [["Combien de salariés ont plus de 35 heures cette semaine ?", "c'est qui ?"], /Heures de travail/],
    [["Mon fournisseur de légumes est trop cher", "tu connais un moins cher ?"], /Changer de fournisseur/],
    [["Le personnel me coûte trop cher", "je peux baisser les heures ?"], /Changer le salaire ou les horaires/],
    [["Un salarié est arrivé 30 minutes en retard", "et s'il recommence ?"], /se répètent/],
    [["Quel est mon ticket moyen ?", "de combien il a bougé depuis janvier ?"], /Ticket moyen, mois par mois/],
    [["Une caution pour un local, c'est combien de mois ?"], /dépôt de garantie/],
    [["Un client dit qu'il a été malade après avoir mangé chez nous", "je garde quoi comme preuve ?"], /malade/],
    [["Je peux ouvrir jusqu'à quelle heure ?", "et la terrasse ?"], /terrasse/],
    [["Mon apprenti rate les cours", "l'école m'a appelé"], /apprenti absent/],
    [["Combien coûte mon plat du jour ?", "je le vends combien ?"], /Calculer le prix/],
    [["Je veux faire une carte plus courte"], /longueur de la carte/],
    [["Je veux faire une carte plus courte", "j'enlève quoi ?"], /moins vendus/],
    [["Ma terrasse est vide"], /terrasse vide/],
    [["Je dois mettre combien de côté pour les impôts ?"], /Impôt sur les bénéfices/],
    [["Un salarié veut passer à temps partiel", "je suis obligé d'accepter ?"], /Refuser un temps partiel/],
    [["Une table est partie sans payer", "je fais payer le serveur ?"], /Casse ou perte par un salarié/],
    [["On m'a facturé deux fois", "je paie quand même ?"], /facture qui ne correspond pas/],
    [["Je dois faire quoi à la fin de l'année ?"], /fin de l'année/],
    [["Un client en fauteuil roulant veut réserver"], /handicapée/],
    [["Combien j'ai de personnes en CDI ?", "et en CDD ?"], /Effectif/],
    [["Combien j'ai de personnes en CDI ?", "et en CDD ?", "qui finit bientôt ?"], /Contrats qui se terminent/],
    [["On me propose une borne de commande"], /borne de commande/],
    [["Quelles sont les règles pour les toilettes ?"], /Toilettes du restaurant/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
  it("garde le jour demandé pour dire si l'équipe suffit", async () => {
    const b = await dire("Qui est en repos demain ?", "et après-demain ?", "on est assez ?");
    expect(JSON.stringify(b)).toMatch(/26 décembre|2026-12-26/);
  });
});

describe("tour 132", () => {
  it.each([
    [["Je veux mettre à pied un serveur"], /mise à pied/],
    [["Je veux mettre à pied un serveur", "je dois le payer ?"], /mise à pied/],
    [["Mes frais bancaires sont trop élevés", "comment les réduire ?"], /frais bancaires|commissions/i],
    [["Mon chef veut commander du homard"], /produit de luxe/],
    [["Le plongeur a un certificat médical de 3 jours"], /arrêt de travail reçu/],
    [["Une chaise a cassé sous un client"], /chaise qui casse/],
    [["Un voisin veut que je ferme à 22h"], /plus tôt/i],
    [["Quelles ventes je fais entre 15h et 18h ?", "ça vaut le coup de rester ouvert ?"], /heures d'ouverture/],
    [["Une entreprise veut 20 repas par jour"], /repas réguliers/],
    [["Une entreprise veut 20 repas par jour", "je fais un prix ?"], /prix à un gros client/],
    [["On a servi un plat pas cuit"], /pas assez cuit/],
    [["Je peux mettre du parmesan dans un plat végétarien ?"], /végétariens/],
    [["Le livreur Uber n'est pas venu", "qui rembourse ?"], /livreur de la plateforme/],
    [["Je veux arrêter Uber Eats"], /Quitter une plateforme/],
    [["La police veut voir mes caméras"], /police demande les images/],
    [["Est-ce que je peux interdire le téléphone en service ?", "et le confisquer ?"], /téléphone pendant le service/],
    [["Je veux repeindre la salle", "je peux rester ouvert pendant ?"], /travaux dans le restaurant/],
    [["Les clients volent les verres"], /emportent la vaisselle/],
    [["Un inspecteur veut goûter un plat"], /prélève un plat/],
    [["Un fournisseur me propose 3 % de remise si je paie comptant", "j'accepte ?"], /payer plus tôt/],
    [["Je dois rembourser une addition", "comment je fais dans la caisse ?"], /addition en caisse/],
    [["Un salarié veut changer d'horaire tous les vendredis"], /autres horaires/],
    [["Mon expert-comptable est en vacances"], /comptable n'est pas joignable/],
    [["Le frigo à boissons est à 9 degrés", "c'est grave pour des bières ?"], /frigo à boissons/],
    [["Une table se plaint de l'attente", "j'offre quoi ?"], /attend depuis trop longtemps/],
    [["On a trop de réservations samedi", "je refuse du monde ?"], /Refuser du monde un soir complet/],
    [["Quelle quantité de viande j'ai achetée ce mois-ci ?"], /viande/],
    [["Combien d'additions annulées hier ?"], /Annulations en caisse/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
  it("remonte d'une semaine après un week-end", async () => {
    const b = await dire("Combien de vin j'ai vendu le week-end dernier ?", "et le week-end d'avant ?");
    expect(JSON.stringify(b)).toMatch(/12 (?:au|et)|2026-12-12/);
  });
  it("lit les deux prix d'un produit dans les deux ordres, au taux d'un vin pour une bouteille", async () => {
    for (const q of [
      "Combien je gagne sur une bouteille à 30 euros achetée 9 ?",
      "Marge d'une bouteille achetée 9 et vendue 30",
    ])
      expect((await dire(q)).texte).toMatch(/16,00\s€ HT par portion/);
    expect((await dire("Combien je gagne sur une bouteille d'eau à 5 euros achetée 1 ?")).texte).toMatch(/3,55\s€/);
  });
  it("ne confond pas une personne de l'équipe avec un fournisseur", async () => {
    expect((await dire("Combien j'ai payé Karim en novembre ?")).texte).toMatch(/personne de l'équipe/);
  });
});

describe("tour 133", () => {
  it.each([
    [["Un fournisseur a changé de RIB"], /change de RIB/],
    [["Un fournisseur a changé de RIB", "je fais quoi pour vérifier ?"], /change de RIB/],
    [["Une influenceuse demande un repas gratuit", "je dis oui ?"], /influenceur/],
    [["Je veux offrir un apéro à l'équipe"], /verre avec l'équipe/],
    [["Mon plongeur ne parle pas français", "je lui explique l'hygiène comment ?"], /ne parle pas bien français/],
    [["Combien de clients viennent le mardi soir ?", "ça vaut le coup d'ouvrir ?"], /Soirs de la semaine/],
    [["Mon bail se termine l'année prochaine", "je dois prévenir quand ?"], /fin d'un bail/],
    [["Quand se termine mon bail ?"], /bail/i],
    [["Un serveur a eu un accident en venant travailler", "je déclare quoi ?"], /accident de trajet/],
    [["Combien de bouteilles de champagne il me reste ?", "j'en commande combien pour le réveillon ?"], /Quantité/],
    [["Je veux ouvrir le 25 décembre", "je dois payer l'équipe plus ?"], /Jour férié/],
    [["Je veux ouvrir le 25 décembre"], /pendant les fêtes/],
    [["Combien on a fait samedi soir ?", "et par personne ?"], /ticket moyen|soir/i],
    [["La hotte est sale", "c'est obligatoire de la nettoyer ?"], /Nettoyer la hotte/],
    [["Je veux donner une prime de Noël", "c'est déclaré ?"], /prime est-elle déclarée/],
    [["L'huile de friture je la change quand ?"], /Huile de friture/],
    [["L'huile de friture je la change quand ?", "je la jette où ?"], /usagées/],
    [["Combien de temps un salarié peut travailler sans pause ?", "et un mineur ?"], /moins de 18 ans/],
    [["Je veux arrêter le service du midi"], /Arrêter un service/],
    [["Je veux arrêter le service du midi", "je perds combien ?"], /Ventes : le midi/],
    [
      ["Combien j'ai encaissé en ticket resto ce mois-ci ?", "ça me coûte combien de commission ?"],
      /commission des titres/,
    ],
    [["Mon loyer va augmenter de 5 %", "ça fait combien par an ?"], /\+5/],
    [["Je veux être fermé deux semaines en août", "je préviens l'équipe quand ?"], /Annoncer une fermeture/],
    [["Un client a commandé et il est parti"], /sans payer/],
    [["Mon cuisinier s'est coupé", "il peut reprendre ?"], /après une petite coupure/],
    [["Comment avoir plus de clients le midi ?"], /Remplir un service/],
    [["Il me faut un nouveau four", "je loue ou j'achète ?"], /Louer ou acheter/],
    [["J'ai trop de stock de vin", "je le vends comment ?"], /stock trop gros/],
    // Remarques de la relecture, CA15-237 à CA15-239.
    [["Une étagère a lâché sur l'épaule de Léa"], /bless/i],
    [["Un salarié de 17 ans peut porter combien ?"], /moins de 18 ans et les charges/],
    [["Un mineur de 17 ans peut porter un fût ?"], /moins de 18 ans et les charges/],
    [["Combien je paye de loyer ?", "c'est trop ?"], /Charges/],
    [["Combien ont coûté les travaux ?"], /coût de vos travaux/],
    [["J'achète le saumon 18 € je le vends 32"], /Marge d'un plat/],
    [["Je paye comptant j'ai 2 %"], /payer plus tôt/],
    [["Pierre veut finir plus tôt chaque mardi"], /autres horaires/],
    [["Il y a un nid de guêpes en terrasse"], /nid de guêpes/],
    [["Une cliente enceinte peut manger du fromage au lait cru ?"], /cliente enceinte/],
    // Des questions voisines gardent leur réponse.
    [["Est-ce que je peux m'acheter un four à 8000 euros ?", "et en trois fois ?"], /3 fois/],
    [["Huile de friture changée quand ?"], /^Huile de friture/],
    [["Le jour de l'an je suis ouvert ?"], /Ouvert ou fermé/],
    [["Mon serveur a fait une erreur de caisse", "je peux lui demander de rembourser ?"], /Casse ou perte/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
  it("juge le loyer par sa part des ventes, et compte une bouteille comme du vin", async () => {
    expect(relireApresUneRegle("c est trop", "combien je paye de loyer")).toBe("mon loyer est trop cher");
    expect((await dire("J'achète une bouteille 6 et je la revends 24")).texte).toMatch(/14,00\s€ HT/);
  });
  it("lit « et le 1er ? » au mois d'après, à la suite d'un planning de fin de mois", async () => {
    expect(JSON.stringify(await dire("Qui travaille le 31 ?", "et le 1er ?"))).toMatch(/1er janvier|2027-01-01/);
  });
  it.each([
    "Mon cuisinier s'est coupé jusqu'à l'os",
    "Mon commis s'est coupé un tendon",
    "Le serveur s'est coupé, il faut des points de suture",
    "Il s'est coupé le bout du doigt",
    "Mon chef s'est coupé, ça ne s'arrête pas",
    "Elle s'est coupée, ça coule beaucoup",
    "Mon commis s'est coupé profondément",
    "Mon cuisinier s'est coupé et ça saigne beaucoup",
    "Mon cuisinier s'est brûlé avec l'huile",
    "Mon commis s'est brûlé, il a des cloques",
  ])("%s : les secours d'abord, et jamais « il peut reprendre » sans un médecin (CA15-240, CA15-241)", async (dite) => {
    const seule = await dire(dite);
    expect(seule.titre).toMatch(/coupure grave|brûlure|saigne beaucoup/i);
    expect(seule.texte).toMatch(/le 15/);
    for (const suite of ["il peut reprendre ?", "elle peut continuer à travailler ?"])
      expect((await dire(dite, suite)).texte).not.toMatch(/^(?:Oui|Seulement si la plaie est petite)/);
  });
  it("ne prend pas une coupure d'eau ou de cheveux pour une blessure", async () => {
    for (const q of ["L'eau s'est coupée, ça ne coule plus", "Mon serveur s'est coupé les cheveux"])
      expect((await dire(q)).titre).not.toMatch(/coupure grave/);
  });
});

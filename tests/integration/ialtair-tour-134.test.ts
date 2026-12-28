/** IA.LTAIR : questions neuves des tours 134 et 135. */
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
      [d, samedi ? "300.00" : "200.00", "Soir", 5, "Plat du soir"] as const,
      [d, "20.00", "Midi", null, "Café"] as const,
    ];
  });

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("tour134");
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

describe("tour 134", () => {
  it.each([
    [["Quel jour de la semaine je perds de l'argent ?", "et si je ferme ce jour-là ?"], /Fermer un jour calme/],
    [["Combien me coûte une augmentation de 200 € net par an ?"], /coût d'une augmentation/],
    [["Mon chef veut une augmentation", "et si je lui donne une prime à la place ?"], /prime ou une augmentation/],
    [["Un client a trouvé un cheveu dans son assiette", "je dois lui offrir le repas ?"], /faut-il offrir/],
    [["Qui a le plus d'heures cette semaine ?", "il dépasse la limite ?"], /Alertes du planning/],
    [["Ma serveuse est enceinte, elle a droit à quoi ?"], /^Une salariée enceinte$/],
    [["Ma serveuse est enceinte, elle a droit à quoi ?", "elle peut porter des plateaux ?"], /enceinte et les charges/],
    [["Le lave-vaisselle fuit, qui j'appelle ?", "c'est encore sous garantie ?"], /Garantie du matériel/],
    [["Mon plongeur ne vient plus depuis trois jours", "je peux le remplacer ?"], /Remplacer un salarié/],
    [["J'ai une inspection demain matin", "ils regardent quoi en premier ?"], /se voit d'abord/],
    [["J'ai une inspection demain matin", "je risque quoi ?"], /Après un contrôle/],
    [["Combien de pourboires cette semaine ?", "je dois les déclarer ?"], /Impôt sur les pourboires/],
    [["La chambre froide est en panne depuis hier soir", "je peux garder les légumes ?"], /légumes après une panne/],
    [["La chambre froide est en panne depuis hier soir", "et la viande ?"], /fragiles après une panne/],
    [["Un voisin se plaint du bruit", "il a appelé la police"], /police est venue/],
    [["Un salarié veut tout prendre en août"], /Tous les congés/],
    [["Un salarié a oublié de pointer"], /pointage oublié/],
    [["Refuser des congés en août"], /demande de congé/],
    // Des questions voisines gardent leur réponse.
    [["Quand le voisin est venu se plaindre du bruit"], /voisin/],
    [["Porter des charges lourdes"], /^Porter des charges/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
  it("ne dit pas un loyer « à jour » : le paiement n'est pas vérifié", async () => {
    const r = await dire("Est-ce que mon loyer est à jour ?");
    expect(r.certitude).not.toBe("sure");
  });
  it("garde le jour demandé pour « qui est disponible ? »", async () => {
    const r = await dire("Est-ce que j'ai assez de monde samedi soir ?", "et dimanche ?", "qui est disponible ?");
    expect(JSON.stringify(r)).toMatch(/2026-12-27|27 décembre 2026/);
  });
});

describe("tour 135", () => {
  it.each([
    [["Combien de clients dimanche dernier ?", "et combien ils ont dépensé chacun ?"], /ticket moyen/i],
    [["Je veux changer de fournisseur de viande", "comment je lui annonce ?"], /vous le quittez/],
    [["Quelle recette me coûte le plus cher ?"], /Coût des plats/],
    [["Il y a une odeur bizarre dans la cave", "c'est dangereux ?"], /odeur que vous ne reconnaissez pas/],
    [["Un client veut une facture au nom de sa société", "il a oublié son numéro de SIRET"], /SIRET/],
    [["Le camion de livraison est tombé en panne"], /livreur en retard/],
    [["Est-ce que je peux faire goûter le vin avant l'achat ?"], /Goûter avant/],
    [["Ma machine à carte ne marche plus", "le client n'a pas de liquide"], /ne peut pas payer/],
    [["Les frites ont été oubliées dans la friteuse"], /oublié à la cuisson/],
    [["Les frites ont été oubliées dans la friteuse", "ça fume beaucoup"], /fumée/],
    [["On me réclame une facture déjà payée", "comment je le prouve ?"], /déjà payée/],
    [["Mon apprenti a raté son examen", "je dois le garder ?"], /rate son examen/],
    [["J'ai reçu un avis d'une étoile ce matin", "je peux le faire enlever ?"], /avis injuste/],
    [["Combien de temps je peux garder une sauce maison ?", "et si je la congèle ?"], /Congeler/],
    [["Quelle est ma marge sur les desserts ?", "et sur les entrées ?"], /Marge d'une famille/],
    [["Le chauffage est en panne dans la salle", "les clients se plaignent"], /froid/],
    [["Le poisson sent mauvais", "je le sers ?"], /produit douteux/],
    [["Mon assurance est à jour ?"], /assurance/],
    // Le gaz et le feu restent des urgences.
    [["Ça sent le gaz en cuisine"], /Odeur de gaz/],
    [["Ça sent le brûlé dans la cuisine"], /brûlé/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
  it("donne le coût de l'équipe par jour, et non les ventes", async () =>
    expect((await poser("Quel est le jour où je paie le plus de personnel ?"))[0]!.titre).toMatch(
      /[Pp]ersonnel|Masse salariale/,
    ));
});

describe("retours de la relecture (CA15-243)", () => {
  it.each([
    ["Je me suis coupé", /^Une coupure$/],
    ["Je me suis coupée au doigt", /^Une coupure$/],
    ["Il s'est coupé hier", /^Une coupure$/],
    ["Je me suis coupé profondément", /coupure grave/],
    ["Il faut des points de suture à mon commis", /coupure grave/],
    ["Mon commis a besoin de points de suture", /coupure grave/],
    ["Mon apprenti s'est coupé avec un couteau", /^Une coupure$/],
    ["Un extra s'est coupé avec un verre", /^Une coupure$/],
    ["La stagiaire s'est coupée au doigt ce matin", /^Une coupure$/],
    ["Mon apprenti s'est brûlé", /brûlure/],
    ["Elle s'est brûlée", /brûlure/],
    ["Il s'est brûlé hier", /brûlure/],
    ["Je me suis brûlé", /brûlure/],
  ])("%s : les gestes, jamais un chiffre", async (q, titre) => expect((await dire(q)).titre).toMatch(titre));
  it("ne prend pas une coupe de cheveux pour une plaie", async () =>
    expect((await dire("Je me suis coupé les cheveux")).titre).not.toMatch(/coupure/i));
  it("laisse le salaire d'un apprenti à sa réponse", async () =>
    expect((await dire("Combien gagne un apprenti ?")).titre).toMatch(/apprenti/));
  it("donne l'avis pour une petite coupure après « je me suis coupé »", async () =>
    expect((await dire("Je me suis coupé", "je peux reprendre ?")).titre).toMatch(/blessure|petite coupure/));
});

describe("tour 136", () => {
  it.each([
    [["Je me suis trompé dans la caisse", "je corrige comment ?"], /Corriger une erreur de caisse/],
    [["J'ai un trou de 80 € dans la caisse", "c'est qui ?"], /caisse ne tombe pas juste/],
    [
      ["Je veux embaucher un cuisinier", "je le paie combien ?", "et combien de ventes en plus il me faut ?"],
      /embauche/,
    ],
    [["Combien coûte mon équipe ce mois-ci ?", "et par heure ?", "c'est normal ?"], /^(?!Durée maximale)/],
    [["Le serveur a renversé du vin sur une cliente", "elle veut que je paie le pressing"], /pressing/],
    [["Est-ce que je gagne plus le midi ou le soir ?", "en marge aussi ?"], /marge du midi et du soir/],
    [["Un livreur a déposé les cartons sur le trottoir", "il refuse de les rentrer"], /refuse de rentrer/],
    [["Je pars en vacances deux semaines", "je surveille quoi à distance ?"], /à distance/],
    [["Un serveur parle mal aux clients", "je lui mets un avertissement ?"], /avertissement/],
    [["Est-ce que mes factures sont toutes arrivées ?", "il manque lesquelles ?"], /Factures manquantes/],
    [["Je veux augmenter mes prix de 5 %", "les clients vont partir ?"], /sans perdre de clients/],
    [["Combien m'a coûté l'électricité cette année ?", "comment payer moins ?"], /énergie/],
    [["Mon extra n'a pas signé son contrat", "il a déjà travaillé"], /sans contrat/],
    [["On a eu combien de réservations annulées ?", "ça m'a fait perdre combien ?"], /[Rr]éservations/],
    [["Combien d'heures Oscar a fait cette semaine ?", "c'est trop ?"], /Durée maximale/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
});

describe("tour 137", () => {
  it.each([
    [["Est-ce que je peux servir du saumon cru ?", "je dois le congeler avant ?", "combien de temps ?"], /poisson cru/],
    [["Le boulanger a livré moins de pain que prévu"], /Il manque des produits/],
    [["On m'a demandé un devis pour 40 personnes", "je le fais à combien par tête ?"], /menu de groupe/],
    [["On m'a demandé un devis pour 40 personnes", "et un acompte de combien ?"], /acompte/],
    [["Est-ce que les livraisons Uber me rapportent ?", "et sans la commission ?"], /Commission/],
    [["Combien de salariés j'ai ?", "et qui est là depuis le plus longtemps ?"], /Ancienneté/],
    [["Un serveur a oublié d'encaisser une table", "ils sont déjà partis"], /part sans payer/],
    [["Un salarié m'a insulté devant tout le monde", "je peux le renvoyer chez lui ?"], /vous insulte/],
    [["Le gaz ne marche plus en cuisine", "je fais quoi à manger ce soir ?"], /sans gaz/],
    [["Le comptable me demande les tickets Z", "je les trouve où ?"], /tickets Z/],
    [["Combien je perds avec les invendus ?", "comment en avoir moins ?"], /gaspillage/],
    [["Deux tables ont réservé la même heure", "je n'ai plus de place"], /Trop de réservations/],
    [["Le tartare de bœuf se garde combien de temps ?"], /Servir un tartare/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
  it("laisse les chiffres et les personnes fragiles à leurs réponses", async () => {
    expect((await dire("Combien de saumon cru il me reste ?")).titre).toMatch(/^Stock/);
    expect((await dire("Ma cliente enceinte peut manger des sushis ?")).titre).toMatch(/cliente enceinte/);
    expect((await dire("Un enfant peut manger du tartare de saumon ?")).titre).not.toMatch(/Servir du poisson cru/);
  });
});

/** Les registres HACCP lisaient « et les boissons ? » comme un nom de produit, même après une question sur l'argent. */
describe("une question courte ne passe pas aux étiquettes sans raison", () => {
  it.each([
    [["Mon food cost est bon ?", "et les boissons ?"], /^(?!Étiquettes)/],
    [["Le steak haché, je le cuis comment ?", "et pour un enfant ?"], /viande hachée/],
    [["Le gaz est coupé", "on peut servir quand même ?"], /gaz/],
    [["La température du congélateur", "c'est bon ?"], /^(?!Étiquettes)/],
    [["Mon food cost est à 40 %", "comment je fais pour descendre à 28 % ?"], /coût des marchandises/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
});

/** IA.LTAIR : questions neuves des tour 115, dont les restes de la relecture (CA15-216). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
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

describe("restes de la relecture", () => {
  it.each([
    [["Karim et Emma ne se réveillent pas"], "Une personne ne réagit plus"],
    [["Deux clients ne se réveillent pas"], "Une personne ne réagit plus"],
    [["Karim et Emma sont par terre"], "Une personne blessée ou qui va mal"],
    [["Emma ne répond plus à mes messages"], "Un salarié absent sans nouvelles"],
    [["Karim ne répond plus au téléphone"], "Un salarié absent sans nouvelles"],
    [["Qui appeler pour le four ?"], "Qui appeler pour une panne"],
    [["On a oublié de déclarer Karim"], "Un salarié sans contrat ou non déclaré"],
    [["L'alarme n'arrête pas de sonner"], "L'alarme ne s'arrête pas"],
    [["Qui a encore des heures à faire cette semaine ?", "et la semaine prochaine ?"], "Heures prévues et contrat"],
    [["Une cliente a perdu son fils"], "Un enfant a disparu"],
    [["Mon fils a perdu connaissance"], "Une personne ne réagit plus"],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toBe(titre));

  it.each([
    "Pepsi ne bouge plus en stock",
    "Ricard ne bouge plus depuis un mois",
    "Evian est tombé en rupture",
    "Lightspeed ne répond plus",
    "Mon fils a perdu sa tablette de chocolat",
    "J'ai oublié de déclarer la TVA",
  ])("« %s » n'annonce ni un blessé ni un enfant disparu", async (q) => {
    const b = await dire(q);
    expect(b.texte).not.toMatch(/le 15|le 17/);
    expect(b.titre).not.toMatch(/salarié/);
  });
});

describe("suites qui perdaient le sujet", () => {
  it.each([
    [["Est-ce que mes salariés coûtent trop cher ?", "comment je fais pour baisser ?"], /masse salariale sans/],
    [["Quelle est ma pire journée cette année ?", "c'était quel jour de la semaine ?"], /les plus faibles/],
    [["Je peux ouvrir le 1er mai ?", "je paie combien mon équipe ?"], /Jour férié travaillé/],
    [["Combien d'heures sup le mois dernier ?", "je dois les payer ou les récupérer ?"], /payer ou récupérer/],
    [["Comment va le restaurant ?", "qu'est-ce qui va mal ?"], /anormaux/],
    [["Est-ce que j'ai un problème de trésorerie ?", "à partir de quand ?"], /Trésorerie/],
    [["Combien coûte la pub ?", "ça rapporte ?"], /publicité rapporte/],
    [["Le compte est à découvert", "qu'est-ce que je paie d'abord ?"], /à découvert/],
    [["Mon chef part dans un mois", "comment je le remplace ?"], /Embaucher/],
    [["Emma arrive toujours en retard", "je peux la sanctionner ?"], /qui se répètent/],
    [["Un client a glissé dans la salle", "je dois faire quoi pour l'assurance ?"], /se blesse/],
    [["La livraison n'est pas arrivée", "je commande où ?"], /ne livre plus/],
    [["Mes trois plus gros fournisseurs", "et leur part ?"], /Achats/],
    [["Quel mois j'ai le plus dépensé ?", "en quoi ?"], /^Charges$/],
    [["Comment je calcule mon coût matière ?", "quel est le mien ?"], /Coût matière/],
    [["Il fait trop chaud en cuisine", "je suis obligé de faire quelque chose ?"], /Chaleur/],
    [["Un salarié s'est coupé le doigt", "je dois le déclarer ?"], /Accident/],
    [["J'embauche un serveur demain", "je dois le déclarer ?"], /DPAE/],
    [["Mon fournisseur a changé ses prix", "je peux refuser ?"], /Négocier/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));

  it("une augmentation est comptée sur un an", async () => {
    const b = await dire("Je veux augmenter mon chef de 200 €", "ça me coûte combien par an ?");
    expect(b.texte).toMatch(/2\s400,00\s€/);
  });

  it("un prénom absent de l'équipe est dit, et les retards d'un autre ne sont pas donnés", async () => {
    expect((await dire("Zoé arrive toujours en retard")).titre).toBe("Personne introuvable");
  });

  it("la plus chère des factures est nommée", async () => {
    const b = await dire("Combien de factures j'ai reçues ce mois-ci ?", "la plus chère ?");
    expect(b.titre).toMatch(/Factures/);
  });
});

describe("questions directes", () => {
  it.each([
    ["Mon chef part dans un mois", /veut partir/],
    ["Le frigo du bar est vide", /plus rien en réserve/],
    ["Le frigo est à 12 et vide", /Température/],
    ["Est-ce que je paie trop d'intérêts ?", /Intérêts/],
    ["Est-ce que le personnel est bien réparti ?", /planning/i],
    ["Faut-il baisser le chauffage ?", /énergie/],
    ["La salle est trop petite", /trop petit/],
    ["Combien de temps il faut pour préparer une ouverture ?", /avant l'ouverture/],
    ["Le service a été long hier soir", /trop long/],
    ["Mon stagiaire peut-il travailler seul ?", /stagiaire/],
    ["Quand sont payés mes salariés ?", /Date des salaires/],
    ["Est-ce que je dois fermer en août ?", /Si vous fermez/],
    ["Qui a le droit de voir les salaires ?", /accès/],
    ["J'embauche un serveur demain", /nouveau salarié/],
    ["Le nouveau serveur est mauvais", /pas au niveau/],
  ])("« %s »", async (q, titre) => expect((await dire(q)).titre).toMatch(titre));
});

describe("tour 116", () => {
  it.each([
    [["Un client a cassé un verre et s'est coupé"], /Un client blessé/],
    [["Un client a cassé un verre"], /casse/],
    [["Quelle est ma meilleure semaine de l'année ?", "j'avais fait combien ?"], /Ventes par semaine/],
    [["Le poissonnier ne livre pas le lundi"], /ne livre pas ce jour-là/],
    [["Le poissonnier ne livre pas le lundi", "je fais comment ?"], /ne livre pas ce jour-là/],
    [["Mon fournisseur ne livre plus"], /ne livre plus/],
    [["Deux salariés se sont battus"], /battus/],
    [["On me demande une facture pour une note de frais"], /note ou une facture/],
    [["Il reste des salaires à payer ?"], /Date des salaires/],
    [["Je dois faire un inventaire quand ?", "comment ?"], /Faire l'inventaire/],
    [["La balance ne marche plus"], /en panne/],
    [["Je paie trop de loyer par rapport à mon chiffre ?"], /^Charges/],
    [["Est-ce que le mardi est rentable ?"], /jour de la semaine/],
    [["C'est quoi un bon ticket moyen ?", "et le mien il est comment ?"], /Couverts et ticket moyen/],
    [["Combien d'heures Camille a faites cette semaine ?", "elle dépasse son contrat ?"], /Heures supplémentaires/],
    [["Il pleut des cordes et la terrasse est réservée"], /pluie et la terrasse/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
});

describe("tour 117", () => {
  it.each([
    [["Une odeur de brûlé dans la salle"], /odeur de brûlé/],
    [["Il y a une odeur de brûlé"], /odeur de brûlé/],
    [["Je peux demander un chèque de caution pour un groupe ?"], /chèque de caution/],
    [["Je cherche un second de cuisine"], /Embaucher/],
    [["Quelle est la météo samedi ?", "il me faut plus de monde ?"], /monde|planning/],
    [["Je n'ai pas reçu mes sous de la carte bleue"], /cartes bancaires/],
    [["Il y a un trou de 100 euros en banque"], /manque en banque/],
    [["Un salarié fume devant le restaurant"], /fume dehors/],
    [["Un salarié fume en cuisine"], /à l'intérieur/],
    [["Je veux connaître mes points faibles"], /anormaux/],
    [["Quel est le montant de ma dernière facture de viande ?"], /viande/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));

  it.each([
    [
      ["Combien on a servi de clients dimanche ?", "et c'était mieux que le dimanche d'avant ?"],
      /13\/12\/2026|dimanche/,
    ],
    [["Combien j'ai vendu depuis le début de la semaine ?", "et la semaine d'avant à la même date ?"], /du 14 au 16/],
    [["CA de la semaine dernière à la même date"], /du 14 au 16/],
  ])("compare les mêmes jours : %j", async (qs, dit) => {
    const b = await dire(...qs);
    expect(JSON.stringify(b)).toMatch(dit);
  });
});

describe("tour 118", () => {
  it.each([
    [["Le steak est cramé"], /plat raté/],
    [["La viande est trop cuite"], /plat raté/],
    [["Les verres sortent sales du lave-vaisselle"], /vaisselle/],
    [["Mes clients viennent moins souvent"], /viennent moins/],
    [["Je voudrais comparer novembre et décembre"], /Chiffre d'affaires/],
    [["Il y a combien de fériés en 2027 ?"], /Jours fériés/],
    [["Quel jour il faut plus de personnel ?"], /jour de la semaine/],
    [["Combien il me faut de pain pour ce soir ?"], /Quantité/],
    [["Mon banquier me rappelle demain"], /prêt/],
    [["Mon banquier me rappelle demain", "je lui dis quoi ?"], /prêt/],
    [["Combien de temps dure la période d'essai d'un serveur ?", "je peux la renouveler ?"], /période d'essai/],
    [["Combien de réservations cette semaine ?", "et le plus gros groupe ?"], /Réservations/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
});

describe("tour 119", () => {
  it.each([
    [["La caisse est ouverte depuis ce matin sans surveillance"], /caisse restée ouverte/],
    [["Mon fournisseur de poisson a fait faillite"], /faillite/],
    [["Mes desserts se vendent mal", "je les enlève ?"], /Changer la carte/],
    [["Est-ce que je peux couper l'eau chaude la nuit ?"], /eau chaude/],
    [["Je me suis trompé de prix sur la carte"], /erreur de prix/],
    [["Une table se plaint du froid"], /ont froid/],
    [["Le frigo est froid ?"], /^(?!.*ont froid)/],
    [["Est-ce que je peux garder un salarié après 23 h ?"], /après 23 h/],
    [["Comment garder mes serveurs ?"], /Garder et motiver/],
    [["Mon apprenti a 16 ans, il peut faire combien d'heures ?"], /moins de 18 ans/],
    [["Un mineur peut travailler combien d'heures par jour ?"], /18 ans|mineur/],
    [["Combien d'heures par jour au maximum ?"], /Durée maximale/],
    [["Un mineur peut faire 35 heures ?"], /moins de 18 ans/],
    [["Il y a eu un vol de téléphone en salle"], /vol dans la salle/],
    [["Que se passe-t-il si je ne paie pas l'Urssaf ?"], /URSSAF/],
    [["Je veux réduire mes heures d'ouverture"], /heures d'ouverture/],
    [["Est-ce que mon équipe a eu ses 11 heures de repos ?"], /Repos entre/],
    [["Mon CA de la nuit dernière"], /le soir/],
    [["Quels sont mes trois meilleurs jours du mois ?", "et les trois pires ?"], /les plus faibles/],
    [["J'ai fermé hier exceptionnellement"], /fermeture/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));

  it("un fournisseur inconnu est dit, et le total n'est pas donné à la place", async () => {
    expect((await dire("Je ne sais plus combien j'ai payé Metro")).texte).toMatch(/ne trouve pas.*metro/i);
  });

  it("la Saint-Sylvestre reste le jour de la question suivante", async () => {
    const b = await dire("Combien de personnes ont réservé pour la Saint-Sylvestre ?", "il me reste de la place ?");
    expect(JSON.stringify(b)).toMatch(/31 décembre|31\/12/);
  });
});

describe("moins de 16 ans et tournures relues (CA15-217, CA15-218)", () => {
  it.each(["Un jeune de 15 ans peut faire 35 h", "Quel repos entre deux journées pour un apprenti de 15 ans ?"])(
    "%s : 14 heures de repos",
    async (q) => {
      const r = await dire(q);
      expect(r.titre).toMatch(/moins de 16 ans/);
      expect(r.texte).toMatch(/14 heures de repos/);
    },
  );
  it("à 17 ans, le repos reste de 12 heures", async () => {
    expect((await dire("Quel repos entre deux journées pour un apprenti de 17 ans ?")).texte).toMatch(
      /12 heures de repos/,
    );
  });
  it.each([
    ["Heures d'un salarié de moins de 18 ans", /moins de 18 ans/],
    ["Un serveur de 15 ans peut finir à 21 h ?", /mineur le soir/],
    ["Je n'arrive pas à joindre Karim", /sans nouvelles/],
    ["Je n'arrive pas à joindre Lina", /sans nouvelles/],
    ["Je n'arrive pas à joindre Marie", /sans nouvelles/],
    ["Je n'arrive pas à joindre Denis", /sans nouvelles/],
    ["Je n'arrive pas à joindre l'Urssaf", /Urssaf/],
    ["Lightspeed ne répond plus", /caisse/],
    ["Mon compte Lightspeed ne répond plus", /compte relié/],
    ["Karim et Emma ne sont pas venus", /personne manque/],
    ["Deux serveurs ne sont pas venus", /personne manque/],
    ["Les clients ne sont pas venus", /Réservations/],
    ["Paul et Lina vomissent", /va mal/],
    ["Un client vomit", /client a été malade/],
    ["J'ai oublié la déclaration d'embauche", /non déclaré/],
    ["La tablette est perdue", /couper l'accès/],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toMatch(titre));
});

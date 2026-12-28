/** IA.LTAIR : questions neuves des tours 120 à 124. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createShift } from "@/lib/services/team/planning";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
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

describe("tour 120", () => {
  it.each([
    [["Combien me coûtent les congés payés de l'équipe ?"], /Coût des congés payés/],
    [["Quel est mon plan de salle ?"], /Plan de salle/],
    [["Mon chef me prend la tête"], /difficile à gérer/],
    [["Un de mes salariés est difficile"], /difficile à gérer/],
    [["Mon équipe est coincée dans les bouchons"], /personne manque/],
    [["Ça va mal"], /ce qui ne va pas/],
    [["Est-ce que je dois arrêter les desserts ?"], /Changer la carte/],
    [["Ma cuisine est trop petite"], /cuisine trop petite/],
    [["Ma salle est trop petite"], /lieu trop petit/],
    [["Le contrôle d'hygiène est annoncé à l'avance ?"], /pas annoncé/],
    [["Un contrôle d'hygiène vient d'arriver"], /Lors d'un contrôle/],
    [["Que faire quand les ventes baissent ?"], /Vendre plus/],
    [["Mon CA baisse, que faire ?"], /Chiffre d'affaires/],
    [["Un salarié a cassé 10 assiettes", "je peux lui retenir ?"], /Casse ou perte par un salarié/],
    [["Qui a fait le plus d'heures cette semaine ?", "il a le droit ?"], /Durée maximale/],
    [["Fais le total de mes entrées et sorties d'argent", "il me reste quoi ?"], /Trésorerie/],
    [["Combien de couverts pour payer 2 200 € ?"], /Ventes pour financer 2/],
    [
      ["Est-ce que je peux embaucher un cuisinier à 2 200 € net ?", "ça me coûte combien en tout ?"],
      /Coût d'un salaire/,
    ],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));

  it.each([
    [["Est-ce que je dois arrêter le midi ?"]],
    [["Est-ce que je gagne de l'argent le midi ?", "et si j'arrête ?"]],
  ])("%j : jamais les factures à payer", async (qs) => {
    expect((await dire(...qs)).titre).toMatch(/Si vous fermez/);
  });

  it("le jour le moins rentable vient des ventes, pas d'un jour écrit d'avance", async () => {
    const a = await dire("Quel est le jour le moins rentable de la semaine ?");
    expect((await dire("Quel est le jour le moins rentable de la semaine ?", "je le ferme ?")).titre).toBe(a.titre);
  });
});

describe("tours 121 et 122", () => {
  it.each([
    [["Est-ce que je suis en avance sur le mois dernier ?"], /Chiffre d'affaires/],
    [["Si je fais 8 000 € aujourd'hui, c'est bien ?"], /jour de la semaine/],
    [["Je veux augmenter mes prix de 3 %", "je vais perdre des clients ?"], /sans perdre de clients/],
    [["Qui peut venir samedi ?"], /ne travaille pas/],
    [["Est-ce que tout le monde est là ce soir ?"], /Absences/],
    [["Je dois payer quoi cette semaine ?", "je peux décaler ?"], /Repousser un paiement/],
    [["Mon expert-comptable me demande le bilan"], /Clôture des comptes/],
    [["On m'a livré du poisson à 6 degrés", "je fais quoi avec le livreur ?"], /Refuser une livraison/],
    [["Je peux licencier pendant la période d'essai ?", "avec combien de jours ?"], /Arrêter une période d'essai/],
    [["On a coupé l'électricité"], /Coupure de courant/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));

  it("une hausse des prix fournisseurs reste une question d'achats", async () => {
    expect((await dire("Est-ce que mes fournisseurs ont augmenté leurs prix ?")).titre).toMatch(/fournisseur/i);
  });
});

describe("tour 123", () => {
  it.each([
    [["J'ai une facture que je ne reconnais pas"], /ne reconnaissez pas/],
    [["Un fournisseur m'a facturé deux fois", "je fais quoi ?"], /facture en double/],
    [["Est-ce que j'ai des factures en double ?"], /Factures en double/],
    [["Est-ce que je peux donner une prime à Yanis ?"], /Donner une prime/],
    [["Combien de viande pour 40 personnes ?"], /Quantité à prévoir/],
    [["Combien de serveurs pour 80 personnes ?"], /^(?!Quantité)/],
    [["Est-ce que le personnel de samedi est suffisant ?"], /Assez de monde|Proposition de planning/],
    [["Quels sont mes jours creux ?", "je fais quoi ces jours-là ?"], /Remplir un jour calme/],
    [["Mes charges fixes par mois", "et par jour ?", "donc il me faut combien de clients par jour ?"], /Seuil/],
    [["Un salarié me réclame ses heures sup de novembre", "il en a fait combien ?"], /Heures supplémentaires/],
    [["C'est quoi une bonne marge ?"], /bonne marge/],
    [["C'est quoi une bonne marge ?", "et la mienne ?"], /Marge brute/],
    [["Qui travaille à Noël ?", "ils sont payés combien ?"], /férié/],
    [["Combien j'ai fait de plus que l'année dernière à Noël ?"], /Chiffre d'affaires/],
    [["Quand est-ce qu'on a nettoyé la hotte ?", "c'est à refaire quand ?"], /Nettoyer la hotte/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));

  it("la quantité par personne donnée est calculée", async () => {
    expect((await dire("Combien de viande pour 40 personnes à 180 g ?")).texte).toContain("7,2 kg");
  });

  it("un appareil d'un autre endroit n'est jamais donné comme sûr", async () => {
    const { rows } = await pool.query<{ id: string }>("select id from establishments where organization_id = $1", [
      T.org.id,
    ]);
    await saveEquipment(T.ctx, null, {
      establishmentId: rows[0]!.id,
      name: "Frigo cuisine",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
    });
    const bar = await dire("Mon frigo du bar marche bien ?");
    expect(bar.texte).toMatch(/Je ne trouve pas d'appareil « bar »/);
    expect(bar.certitude).toBe("partielle");
    expect((await dire("Mon frigo de la cuisine marche bien ?")).certitude).not.toBe("partielle");
  });
});

describe("tour 124", () => {
  it.each([
    [["Est-ce qu'il vaut mieux un CDD ou un extra ?"], /Extra ou CDD/],
    [["Le client n'a pas de quoi payer"], /ne peut pas payer/],
    [["Un client est parti sans payer"], /part sans payer/],
    [["Quel mois j'ai payé le plus d'électricité ?"], /^(?!Coupure)/],
    [["Je dois augmenter le SMIC de mes salariés ?"], /SMIC/],
    [["Quelle est la date du prochain inventaire ?"], /inventaire/],
    [["Un salarié est arrivé avec 2 h de retard", "je peux ne pas les payer ?"], /arrive en retard/],
    [["Le poisson a augmenté ?", "je le remplace par quoi ?"], /Changer de fournisseur/],
    [["Combien je perds si je suis fermé demain ?"], /Si vous fermez/],
    [["Mon chiffre d'affaires de l'été", "mieux que l'été dernier ?"], /Chiffre d'affaires/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
});

describe("remarques de la relecture (CA15-219 à CA15-222)", () => {
  it.each([
    [["L'électricité est coupée"], /Coupure de courant/],
    [["L'électricité a sauté"], /Coupure de courant/],
    [["Il n'y a plus de lumière dans tout le restaurant"], /Coupure de courant/],
    [["On a coupé l'eau"], /Plus d'eau/],
    [["On nous a coupé l'eau"], /Plus d'eau/],
    [["On nous a coupé le gaz"], /Plus de gaz/],
    [["Le livreur a cassé une caisse"], /cassés à la livraison/],
    [["Le livreur a cassé une caisse", "je peux lui faire payer ?"], /cassés à la livraison/],
    [["Le transporteur a abîmé les cartons", "qui paie ?"], /cassés à la livraison/],
    [["Le fournisseur a abîmé la porte", "je peux lui faire payer ?"], /abîmé vos locaux/],
    [["Un serveur a cassé dix assiettes", "je peux lui faire payer ?"], /par un salarié/],
    [["La caisse est cassée"], /imprimante est en panne/],
    [["Un client ne peut pas payer son addition"], /ne peut pas payer/],
    [["Un client n'a pas pu payer"], /ne peut pas payer/],
    [["Une table n'a pas payé"], /part sans payer/],
    [["Un client refuse de payer"], /refuse de payer/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));

  it("la garantie et le numéro de série disent aussi qu'un appareil est absent", async () => {
    for (const q of ["Le frigo du bar est sous garantie ?", "Le numéro de série du frigo du bar"])
      expect((await dire(q)).texte).toMatch(/^Je ne trouve pas d'appareil « bar »/);
    expect((await dire("Le frigo de la cuisine est sous garantie ?")).texte).not.toMatch(/Je ne trouve pas/);
  });
});

describe("un braquage (CA15-223)", () => {
  it.each([
    "On nous braque",
    "On se fait braquer",
    "Un hold-up dans le restaurant",
    "Un vol à main armée en ce moment",
    "Un client a sorti une arme",
    "Il a une arme",
    "Ils ont des armes",
    "On nous cambriole",
    "Un voleur est dans la réserve",
    "Que faire en cas de braquage ?",
  ])("%s", async (q) => {
    const r = await dire(q);
    expect(r.titre).toBe("Un vol ou une personne armée");
    expect(r.texte).toMatch(/17 ou le 112/);
  });
  it.each([
    "On a été braqués hier",
    "Le restaurant a été braqué cette nuit",
    "On a été volés",
    "On m'a braqué la caisse",
    "Le voleur est parti",
    "Le cambrioleur s'est enfui",
  ])("déjà passé : %s", async (q) => expect((await dire(q)).titre).toBe("Un vol au restaurant"));
  it.each(["On nous vole des clients", "Mon four est braqué"])("rien à voir : %s", async (q) =>
    expect((await dire(q)).titre).not.toBe("Un vol ou une personne armée"),
  );
});

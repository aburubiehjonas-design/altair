/** IA.LTAIR : questions neuves des tours 120 à 122. */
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

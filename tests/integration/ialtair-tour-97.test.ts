/** IA.LTAIR : questions neuves du tour 97 (C15-1323 à 1337). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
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
      rowHash: `tour97-${nom}-${n}`,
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
  T = await makeTenant("tour97");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 97", () => {
  it.each([
    ["Durée du congé paternité", "Le congé paternité"],
    ["Un salarié devient papa, il a droit à quoi ?", "Le congé paternité"],
    ["Combien de jours pour un mariage ?", "Le congé pour un mariage ou un Pacs"],
    ["Il manque quoi pour être en règle ?", "Documents et échéances"],
    ["Il y a une erreur sur la page des congés", "Un problème dans ALTAIR"],
    ["Le chiffre du mois dernier est faux", "Des ventes fausses ou absentes"],
    ["Le client dit que l'addition est fausse", "Une erreur dans l'addition"],
    ["Mon extraction est sale", "La hotte fait du bruit ou aspire mal"],
    ["Les horaires affichés sont obligatoires ?", "Afficher les horaires de l'équipe"],
    ["Ventes par service ce week-end", "Ventes par service"],
    ["Coupure de courant, les frigos sont bons ?", "Coupure de courant et produits froids"],
    ["Le dessert le plus rentable", "Rentabilité des plats"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it.each([
    ["Il y a une odeur de gaz", "Je rouvre quand ?", "Rouvrir après une odeur de gaz"],
    ["On a eu une coupure de courant cette nuit", "Les frigos sont bons ?", "Coupure de courant et produits froids"],
    ["Mon chef est en arrêt depuis hier", "Je dois faire quoi pour la sécu ?", "Déclarer un arrêt de travail"],
    ["Mon apprenti a 17 ans, il peut travailler jusqu'à quelle heure ?", "Et le dimanche ?", "Un apprenti le dimanche"],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await dire(avant, suite)).titre).toBe(titre);
  });

  it("compare la semaine en cours à la même semaine de l'an dernier", async () => {
    const r = await dire("Est-ce que la semaine a été bonne ?", "Et par rapport à la même semaine l'an dernier ?");
    expect(r.titre).toBe("Chiffre d'affaires");
    expect(r.texte).toContain("un an avant");
  });

  it("garde le jour ou les dates de la question d'avant", async () => {
    const jour = await dire("Est-ce que je perds de l'argent le lundi ?", "Je ferme ce jour-là ?");
    expect(jour.texte).toContain("Le lundi");
    const service = await dire("Combien de couverts ce week-end ?", "Par service ?");
    expect(service.titre).toBe("Ventes par service");
    expect(JSON.stringify(service)).toContain("2026-12-19");
  });

  it("lit l'équipe prévue ce soir, et non les réservations", async () => {
    expect((await dire("J'ai trop de personnel ce soir ?")).sujet).toBe("planning_propose");
  });

  it("ne prend pas une réservation de mariage pour un congé", async () => {
    for (const q of ["On a un mariage de 80 personnes en juin", "Un client veut réserver pour un mariage"])
      expect((await dire(q)).titre).not.toContain("congé");
  });
});

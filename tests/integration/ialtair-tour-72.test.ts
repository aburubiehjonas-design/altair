/** IA.LTAIR : questions neuves du tour 72 (CA15-124, CA15-125, C15-693 à 704). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { lirePeriode } from "@/lib/ialtair/periode";
import { simulationDemandee } from "@/lib/ialtair/precision";
import { joursDuProduit } from "@/lib/ialtair/services-des-jours";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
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
const dire = async (...questions: string[]) => (await poserA(A, ...questions))[0]!;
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
      rowHash: `tour72-${nom}-${n}`,
    })),
  );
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
  A = await makeTenant("Tour72");
  B = await makeTenant("Tour72b");
  await adresse(A, "Brasserie Essai", ventes(false));
  await adresse(B, "Bistrot Essai", ventes(true));
});
afterAll(async () => {
  await pool.end();
});

describe("les ventes d'un produit, certains jours", () => {
  it.each([
    [
      "Combien de formules midi je vends en semaine ?",
      "1 par jour en moyenne du lundi au vendredi. En tout : 40 vendus",
    ],
    ["Combien de cafés je vends le week-end ?", "1 par jour en moyenne le week-end. En tout : 16 vendus"],
  ])("%s", async (question, attendu) => {
    const b = (await poserA(B, question))[0]!;
    expect(plat(b.texte)).toContain(attendu);
    expect(b.certitude).toBe("sure");
  });
  it("un jour de la semaine, sur le mois écrit", async () => {
    const b = await dire("Mes ventes de formule midi le vendredi en novembre");
    expect(plat(b.texte)).toContain("En tout : 4 vendus en 4 jours, 400,00 € HT");
  });
  it("la question suivante garde le produit", async () => {
    const b = (await poserA(B, "Combien de cafés je vends par jour ?", "et en semaine ?"))[0]!;
    expect(plat(b.texte)).toContain("En tout : 40 vendus en 40 jours");
  });
  it("un seul samedi, un classement ou deux jours n'en sont pas", () => {
    expect(joursDuProduit("combien de cafes samedi", false)).toBeNull();
    expect(joursDuProduit("quel jour je vends le plus de vin le week end", false)).toBeNull();
    expect(joursDuProduit("cafes le samedi contre le dimanche en novembre", true)).toBeNull();
  });
});

describe("les couverts à prévoir", () => {
  it("vendredi soir : les réservations, puis l'habitude de ces soirs-là", async () => {
    const xs = await poserA(A, "Combien de couverts je dois prévoir vendredi soir ?");
    expect(xs.map((b) => b.titre)).toEqual(["Réservations", "Couverts d'habitude"]);
    expect(plat(xs[1]!.texte)).toContain("5 couverts en moyenne le vendredi soir");
    expect(xs[1]!.certitude).toBe("partielle");
  });
  it("« réservés » ne parle que des réservations", async () => {
    expect(await poserA(A, "Combien de couverts réservés samedi ?")).toHaveLength(1);
  });
});

describe("le prix d'un seul produit, en pourcentage ou à un nouveau prix", () => {
  it.each([
    [
      "Si j'augmente le prix de la formule midi de 10 % ?",
      "Avec 10 % de plus (de 100,00 € à 110,00 € TTC), vous auriez fait 280,00 € HT de plus",
    ],
    [
      "Si je passe la formule midi à 90 euros ?",
      "Avec 10,00 € de moins (de 100,00 € à 90,00 € TTC), vous auriez fait 280,00 € HT de moins",
    ],
    ["Si je mets la formule midi à 100 euros ?", "rien ne change"],
  ])("%s", async (question, attendu) => {
    expect(plat((await dire(question)).texte)).toContain(attendu);
  });
  it("un produit absent des ventes : aucun montant, surtout pas celui de la carte (CA15-124)", async () => {
    const b = await dire("Si j'augmente le prix du burger de 10 % ?");
    expect(b.certitude).toBe("absente");
    expect(b.texte).toContain("Je ne trouve pas « burger »");
    expect(plat(JSON.stringify(b))).not.toMatch(/\d €/);
  });
  it("toute la carte, les ventes ou les heures restent ce qu'elles étaient", () => {
    expect(simulationDemandee("si j augmente mes prix de 5 %")?.genre).toBe("prix");
    expect(simulationDemandee("si je vends 10 % de plus")?.genre).toBe("ventes");
    expect(simulationDemandee("si je passe a 25 euros de ticket moyen")?.genre).not.toBe("prix_plat");
    expect(simulationDemandee("si je passe mes serveurs a 35 euros")).toBeNull();
  });
});

describe("autres tournures", () => {
  it("décembre dernier, en décembre, est celui de l'an dernier", async () => {
    expect(lirePeriode("decembre dernier", "2026-12-24")?.entiere.from).toBe("2025-12-01");
    expect(lirePeriode("novembre dernier", "2026-12-24")?.entiere.from).toBe("2026-11-01");
    expect(lirePeriode("samedi soir prochain", "2026-12-24")?.entiere.from).toBe("2026-12-26");
    const b = await dire("Est-ce que décembre est meilleur que novembre ?", "et que décembre dernier ?");
    expect(b.texte).toContain("décembre 2025");
  });
  it.each([
    ["Qui offre le plus de cafés ?", "Remises par personne"],
    ["Combien de clients viennent sans réserver ?", "Clients sans réservation"],
    ["Combien j'ai de tables ?", "Tables de la salle"],
    ["Le SMIC augmente en janvier ?", "Le SMIC au 01/01/2027"],
    ["Je peux payer en espèces mon fournisseur ?", "Payer un fournisseur en espèces"],
    ["Combien coûte l'équipe de demain ?", "Masse salariale"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("les dépenses qui arrivent sont celles à payer, et non celles du mois", async () => {
    expect((await dire("Quelles grosses dépenses arrivent ?")).sujet).toBe("tresorerie");
  });
});

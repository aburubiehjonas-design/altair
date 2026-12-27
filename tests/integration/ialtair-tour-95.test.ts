/** IA.LTAIR : questions neuves du tour 95 (C15-1273 à 1298). */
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
      rowHash: `tour95-${nom}-${n}`,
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
  T = await makeTenant("tour95");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 95", () => {
  it.each([
    ["Température du plat chaud à 58", "Température d'un plat chaud"],
    ["Le plat est à 58", "Température d'un plat chaud"],
    ["La salade bar est à 12 degrés", "Température d'un appareil"],
    ["Combien de gants il me reste ?", "Stock : gants"],
    ["Combien de serviettes il me reste ?", "Stock : serviettes"],
    ["Combien de budget il me reste ?", "Objectif du mois"],
    ["Je ferme entre Noël et le jour de l'an, je dois payer l'équipe ?", "Fermer et payer l'équipe"],
    ["On ferme deux semaines en août, les salariés sont payés ?", "Fermer et payer l'équipe"],
    ["Je ferme le 25 décembre, je paie l'équipe ?", "Fermer un jour férié et payer l'équipe"],
    ["J'ai perdu le ticket d'une dépense", "Un justificatif de dépense perdu"],
    ["Comment renouveler un CDD ?", "Renouveler un CDD"],
    ["Je veux vendre à emporter", "Se lancer dans la vente à emporter"],
    ["Combien d'argent j'ai perdu avec les pertes ?", "Pertes et gaspillage"],
    ["Coût des pertes ce mois-ci", "Pertes et gaspillage"],
    ["Combien on a perdu avec la casse ce mois-ci ?", "Pertes et gaspillage"],
    ["Montre-moi les ventes d'hier heure par heure", "Ventes par heure"],
    ["Le vin rouge se vend bien ?", "Ventes : vin rouge"],
    ["J'ai une réservation de 8 personnes ce soir, ma salle est prête ?", "Réservations"],
    ["Donner un accès à mon comptable", "Donner un accès à votre comptable ou à un associé"],
    ["Quantité de lait achetée ce mois-ci", "Achats « lait »"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it("ne dit jamais bon un plat chaud annoncé trop froid", async () => {
    for (const q of ["Température du plat chaud à 58", "Température du bain-marie à 55"]) {
      const b = await dire(q);
      expect(b.texte).toContain("63 °C au moins");
      expect(b.texte).not.toContain("dans les limites");
    }
  });

  it.each([
    [["Température du plat chaud à 58", "je le jette ?"], "Température d'un plat chaud"],
    [["Mon frigo fait un bruit bizarre", "je le débranche ?"], "Débrancher un appareil froid"],
    [["Combien de temps je peux garder du riz cuit ?", "au chaud ?"], "Température à respecter"],
    [["Un salarié est arrivé ivre", "je peux le renvoyer chez lui ?"], "Renvoyer chez lui un salarié ivre"],
    [["La machine à café est en panne", "ça va coûter combien ?"], "Le prix d'une réparation"],
    [["Je veux vendre à emporter", "quelle TVA ?"], "Taux de TVA"],
    [["On ouvre le 1er janvier ?", "ça me coûte plus cher en personnel ?"], "Jour férié travaillé"],
    [["Quel plat se vend mal ?", "je l'enlève de la carte ?"], "Retirer un plat de la carte"],
    [["Combien de factures à payer cette semaine ?", "je peux la payer plus tard ?"], "Payer une facture en retard"],
  ] as const)("garde le sujet : %j", async (questions, titre) => {
    expect((await dire(...questions)).titre).toBe(titre);
  });

  it("lit une plage en cours cette année, et non celle de l'an dernier", async () => {
    expect((await dire("CA du 16 au 31 décembre")).portee).toContain("du 16 au 23 décembre 2026");
    expect((await dire("CA du 1er novembre au 31 décembre")).portee).toContain("décembre 2026");
    // Une plage qui passe l'année, ou écrite avec son année, garde ses dates.
    expect((await dire("CA du 20 décembre au 5 janvier")).portee).toContain("20 décembre 2025");
    expect((await dire("CA du 16 au 31 décembre 2025")).portee).toContain("2025");
  });

  it("garde la quinzaine, le mois comparé et le jour prévu", async () => {
    expect((await dire("Mon CA de la première quinzaine de novembre", "et la deuxième ?")).portee).toContain(
      "du 16 au 30 novembre 2026",
    );
    expect(
      (await dire("Mes clients dépensent combien en moyenne ?", "c'est mieux que le mois dernier ?")).texte,
    ).toContain("par rapport au mois dernier");
    expect((await dire("Prévision pour la Saint-Valentin", "il faut combien de serveurs ?")).portee).toContain(
      "14 février 2027",
    );
  });

  it("garde le classement des trimestres quand on change d'année", async () => {
    expect((await dire("Le trimestre le plus rentable de 2026", "et en 2025 ?")).titre).toBe(
      "Résultat estimé, trimestre par trimestre",
    );
  });
});

/** IA.LTAIR : questions neuves du tour 96 (C15-1299 à 1322). */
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
      rowHash: `tour96-${nom}-${n}`,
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
  T = await makeTenant("tour96");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 96", () => {
  it.each([
    ["Ma recette d'hier en liquide", "Moyens de paiement"],
    ["Le chiffre en liquide de la semaine", "Moyens de paiement"],
    ["Un touriste peut payer combien en liquide ?", "Être payé en espèces"],
    ["Un contrôleur est là, il veut voir les températures", "Lors d'un contrôle d'hygiène"],
    ["L'inspectrice d'hygiène demande les relevés de température", "Lors d'un contrôle d'hygiène"],
    ["J'ai reçu une livraison incomplète", "Il manque des produits dans une livraison"],
    ["Un client diabétique veut un dessert", "Un client avec une allergie ou un régime"],
    ["Quand est-ce que je touche les bénéfices ?", "Toucher les bénéfices"],
    ["Combien de temps il me reste avant le service ?", "L'heure"],
    ["On passe de 10 à 12 tables, ça rapporte combien ?", "Changer le nombre de tables"],
    ["Le chef veut 200 euros de plus par mois", "Une augmentation demandée"],
    ["Je dois sortir les poubelles quand ?", "Le jour des poubelles"],
    ["Mon four met trop de temps à chauffer", "Un appareil qui chauffe mal"],
    ["Un livreur Uber attend depuis 20 minutes", "Un livreur qui attend"],
    ["Combien de bouteilles de champagne commander pour le 31 ?", "Quantité à prévoir"],
    ["La pâtisserie, ça marche ?", "Ventes : patisserie"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it("dit de vérifier avant de servir un client allergique", async () => {
    const b = await dire("Un client allergique aux arachides, je lui sers quoi ?");
    expect(b.texte).toContain("Vérifiez chaque ingrédient");
    expect(b.certitude).not.toBe("sure");
  });

  it.each([
    [["J'ai reçu une livraison incomplète", "je paie quand même ?"], "Payer une livraison incomplète"],
    [["On m'a livré moins que commandé", "je dois payer la totalité ?"], "Payer une livraison incomplète"],
    [["Une cliente est tombée dans l'escalier", "c'est à moi de payer ?"], "Un client blessé : qui paie ?"],
    [["Comment calculer mon prix de vente ?", "pour un plat qui coûte 4 euros ?"], "Prix de vente au repère"],
    [["Quel est mon jour le plus calme ?", "je pourrais faire quoi ce jour-là ?"], "Remplir un jour calme"],
    [["Quel jour j'ai fait le plus gros chiffre cette année ?", "et le plus petit ?"], "Journées les plus faibles"],
    [["Le chef veut 200 euros de plus par mois", "ça me coûte combien par an ?"], "Une augmentation demandée"],
    [["Les charges de novembre sans les salaires", "et avec ?"], "Charges"],
  ] as const)("garde le sujet : %j", async (questions, titre) => {
    expect((await dire(...questions)).titre).toBe(titre);
  });

  it("prévoit la fête citée à la question d'avant", async () => {
    const b = await dire("Combien j'ai fait de couverts à Noël l'an dernier ?", "et cette année je prévois combien ?");
    expect(b.portee).toContain("25 décembre 2026");
  });
});

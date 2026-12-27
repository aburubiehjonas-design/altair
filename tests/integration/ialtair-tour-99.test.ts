/** IA.LTAIR : questions neuves du tour 99 (C15-1361 à 1383). */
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
      rowHash: `tour98-${nom}-${n}`,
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
  T = await makeTenant("tour99");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 99", () => {
  it.each([
    ["Combien coûte un apprenti de 18 ans ?", "Embaucher un apprenti"],
    ["Un voisin se plaint du bruit de l'extraction", "Un voisin se plaint du bruit"],
    ["Quelle est ma plus grosse dépense après les salaires ?", "Charges hors salaires"],
    ["Comment je fais pour virer quelqu'un qui vole ?", "Un salarié qui vole"],
    ["Est-ce que le personnel mange gratuit ?", "Les repas de l'équipe"],
    ["Combien vaut mon restaurant si je le vends ?", "Valeur du restaurant"],
    ["Un serveur est en CDD, je peux le garder ?", "Garder un salarié en CDD"],
    ["Je veux passer un CDD en CDI", "Garder un salarié en CDD"],
    ["Mon chef a démissionné", "Un salarié vient de démissionner"],
    ["Le livreur a cassé des bouteilles", "Des produits cassés à la livraison"],
    ["Donne-moi les heures de tout le monde la semaine dernière", "Heures de travail"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it.each([
    ["Le lave-vaisselle ne chauffe plus", "Je peux laver à la main ?", "Laver la vaisselle à la main"],
    ["On m'a livré 3 cartons au lieu de 5", "Je paye quand même les 5 ?", "Payer ce qui n'a pas été livré"],
    ["Faut-il un permis pour vendre de l'alcool ?", "Ça coûte combien ?", "Le permis d'exploitation"],
    ["Faut-il un permis pour vendre de l'alcool ?", "Et ça dure combien de temps ?", "Durée du permis d'exploitation"],
    ["Comment virer quelqu'un qui vole ?", "Il faut des preuves ?", "Un salarié qui vole"],
    ["Combien de temps je garde une sauce tomate maison ?", "Et si elle est sous vide ?", "Conserver un produit"],
    ["Mon cuisinier a démissionné hier", "Il doit rester combien de temps ?", "Le préavis d'une démission"],
    ["Quand est-ce que je dois payer la TVA ?", "Combien environ ?", "TVA des ventes"],
    ["Combien je dois à mes fournisseurs ?", "Lequel je paie en premier ?", "Factures à payer"],
    ["Les ventes du mois dernier jour par jour", "Le plus faible c'était lequel ?", "Journées les plus faibles"],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await dire(avant, suite)).titre).toBe(titre);
  });

  it.each([
    ["Lait à 7 degrés à la livraison", "8 °C au plus. À 7 °C, c'est dans la limite"],
    ["Livraison de poisson 7 degrés", "2 °C au plus. À 7 °C, c'est trop chaud. Refusez"],
    ["Poulet -5 degrés à la livraison", "Frais ou surgelé ?"],
  ])("%s : la limite à la réception (CA15-191)", async (question, dit) => {
    expect((await dire(question)).texte).toContain(dit);
  });

  it("reprend le degré annoncé pour un autre aliment", async () => {
    const r = await dire("Le poisson livré ce matin est à 6 degrés, je le prends ?", "Et la viande ?");
    expect(r.texte).toContain("4 °C au plus. À 6 °C, c'est trop chaud. Refusez");
  });

  it("dit lequel des deux jours est le meilleur", async () => {
    const r = await dire("Combien j'ai fait samedi ?", "Et vendredi ?", "Lequel était le meilleur ?");
    expect(r.texte).toMatch(/^Le plus haut/);
  });

  it("garde le service dit au départ quand deux jours sont comparés", async () => {
    const r = await dire("Combien j'ai fait hier soir ?", "Et avant-hier ?", "Lequel était le meilleur ?");
    expect(r.titre).toBe("Ventes : le soir");
    const seul = await dire("Combien j'ai fait avant-hier soir ?");
    const montant = /^[\d\s,]+€/.exec(seul.texte)?.[0];
    expect(montant).toBeTruthy();
    // La réponse compare les deux soirs : elle ne redonne pas le premier seul, face à la semaine d'avant.
    expect(r.texte).toContain(montant!);
    expect(r.texte).not.toContain("la période d'avant");
  });

  it("compare le midi et le soir du même jour, pas deux jours", async () => {
    const r = await dire("Combien on a fait hier midi ?", "Et hier soir ?", "Lequel des deux est le mieux ?");
    expect(r.titre).toBe("Ventes par service");
    expect(r.texte).toContain("Midi");
    expect(r.texte).toContain("Soir");
  });

  it("garde le compte des CDD et des démissions passées", async () => {
    expect((await dire("Combien de CDD j'ai ?")).titre).toBe("Effectif");
    expect((await dire("Combien de personnes ont démissionné cette année ?")).sujet).not.toBe("definition");
  });
});

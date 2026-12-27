/** IA.LTAIR : questions neuves du tour 100 (C15-1384 à 1406). */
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
  T = await makeTenant("tour100");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 100", () => {
  it.each([
    ["Donne-moi une idée de plat du jour", "Choisir le plat du jour"],
    ["Quelle est la date limite pour le yaourt ouvert ?", "Conserver un produit"],
    ["J'ai oublié de faire la clôture hier", "Une clôture de caisse oubliée"],
    ["Hier j'ai pas fait la caisse", "Une clôture de caisse oubliée"],
    ["Est-ce que je suis en retard sur mes impôts ?", "Retard d'impôts ou de cotisations"],
    ["Depuis quand j'achète chez Cave du Port ?", "Ancienneté d'un fournisseur"],
    ["Le client veut payer en chèque", "Paiement par chèque"],
    ["Combien coûte une formation hygiène ?", "Le prix d'une formation hygiène"],
    ["Est-ce rentable de faire de la livraison ?", "Se lancer dans la livraison"],
    ["Le poisson est arrivé avec 2 heures de retard", "Une livraison arrivée en retard"],
    ["Ma terrasse me rapporte combien ?", "Ventes : terrasse"],
    ["Pourquoi novembre est si bas ?", "Chiffre d'affaires"],
    ["La formation HACCP est obligatoire ?", "La formation à l'hygiène"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it.each([
    ["J'ai le droit de refuser un client ?", "Même s'il est poli ?", "Refuser un client"],
    ["Mon commis arrive toujours en retard", "Je peux le sanctionner ?", "Des retards ou absences qui se répètent"],
    ["La caisse est en panne", "Comment j'encaisse ?", "La caisse ou son imprimante est en panne"],
    ["Je peux embaucher un étudiant ?", "Combien d'heures maximum ?", "Heures d'un étudiant"],
    ["J'ai deux arrêts maladie cette semaine", "Je peux prendre un extra ?", "Prendre un extra"],
    ["Combien coûte une formation hygiène ?", "C'est obligatoire ?", "La formation à l'hygiène"],
    ["Je veux changer de fournisseur de viande", "Comment je compare ?", "Changer de fournisseur"],
    [
      "Quel fournisseur me coûte le plus cher ?",
      "Depuis combien de temps je travaille avec lui ?",
      "Ancienneté d'un fournisseur",
    ],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await dire(avant, suite)).titre).toBe(titre);
  });

  it("calcule la mensualité du crédit dit juste avant", async () => {
    const r = await dire("J'ai besoin d'un crédit de 30000 euros", "Sur 5 ans ça fait combien par mois ?");
    expect(r.titre).toBe("Mensualité d'un crédit");
    expect(r.texte).toMatch(/^500,00\s€ par mois/);
  });

  it.each([
    ["Surgelés à 4 degrés", "−18 °C au plus. À 4 °C, c'est trop chaud"],
    ["Glace à 2", "Si vous parlez de 2 °C"],
    ["Poisson décongelé à 5", "2 °C au plus. À 5 °C, c'est trop chaud"],
    ["Température surgelés", "Surgelés : −18 °C au plus"],
    ["Température du poisson", "2 °C au plus"],
  ])("%s : juge le degré ou donne la limite", async (question, dit) => {
    expect((await dire(question)).texte).toContain(dit);
  });

  it.each([
    ["Un livreur s'est renversé avec son scooter devant le resto", "Une personne blessée ou qui va mal"],
    ["Le monte-charge a écrasé la jambe du livreur", "Une personne blessée ou qui va mal"],
    ["Le bar à salades est à 7", "Température d'un appareil"],
    ["Quels papiers pour embaucher un extra ce soir ?", "Les papiers d'un extra"],
  ])("%s : une règle plus précise garde la main", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it("propose un planning quand un jour est nommé pour l'extra", async () => {
    expect((await dire("Je peux embaucher un extra pour samedi ?")).sujet).toBe("planning_propose");
    expect((await dire("Je peux prendre un extra ?", "Ça me coûte combien ?")).titre).toBe("Coût d'un extra");
  });

  it("lit « en ce moment » comme le mois en cours", async () => {
    expect((await dire("Quelle est ma marge en ce moment ?")).portee).toContain("du 1er au 23 décembre 2026");
  });
});

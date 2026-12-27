/** IA.LTAIR : questions neuves du tour 102 (C15-1422 à 1431). */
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
      rowHash: `tour102-${nom}-${n}`,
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
  T = await makeTenant("tour102");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 102", () => {
  it.each([
    ["L'huile de friture, je la change tous les combien ?", "Tous les combien changer l'huile"],
    ["J'ai oublié de commander le pain", "Une commande oubliée"],
    ["Le nouveau commence lundi, il me faut quoi ?", "L'arrivée d'un nouveau salarié"],
    ["La prime d'activité c'est combien ?", "La prime d'activité"],
    ["Je peux embaucher à temps partiel ?", "Embaucher à temps partiel"],
    ["Que faire d'un plat qui ne rapporte pas ?", "Un plat qui rapporte peu"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it.each([
    ["J'ai un doute sur l'huile de friture", "Je la change tous les combien ?", "Tous les combien changer l'huile"],
    ["La salle est vide ce soir", "Je renvoie quelqu'un chez lui ?", "Laisser partir quelqu'un un soir calme"],
    ["Quel est le plat qui rapporte le moins ?", "Je fais quoi avec ?", "Un plat qui rapporte peu"],
    ["Combien d'argent est rentré cette semaine ?", "Et sorti ?", "Argent sorti de la banque"],
    ["Combien de TVA sur le vin ?", "Et sur un café ?", "Taux de TVA"],
    ["Est-ce que je peux embaucher ?", "À temps partiel plutôt", "Embaucher à temps partiel"],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await dire(avant, suite)).titre).toBe(titre);
  });

  it("donne le taux du café, et non celui de l'alcool", async () => {
    expect((await dire("Combien de TVA sur le vin ?", "Et sur un café ?")).texte).toContain("10 %");
  });

  it("garde le calcul quand un salaire est dit avant le mi-temps", async () => {
    expect((await dire("Combien coûte un salarié à 1 800 € brut ?", "Et à mi-temps ?")).titre).not.toBe(
      "Embaucher à temps partiel",
    );
  });

  it("laisse les registres et les comptes répondre", async () => {
    // Un contrôle non conforme déjà noté passe avant la règle générale.
    expect((await dire("Quand changer l'huile de friture ?")).sujet).toBe("haccp");
    expect((await dire("Dernier contrôle de l'huile")).sujet).toBe("haccp");
    expect((await dire("Quand a-t-on changé l'huile de la friteuse ?")).sujet).toBe("haccp");
    expect((await dire("Quand est-ce qu'on a changé l'huile de friture ?")).sujet).toBe("haccp");
    expect((await dire("L'huile a été changée quand ?")).sujet).toBe("haccp");
    expect((await dire("Combien de salariés à temps partiel ?")).sujet).not.toBe("definition");
  });
});

/** IA.LTAIR : questions neuves du tour 98 (C15-1338 à 1360). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { relireSuite } from "@/lib/ialtair/suites";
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
  T = await makeTenant("tour98");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 98", () => {
  it.each([
    ["Rupture d'un CDD avant la fin", "Arrêter un CDD ou un extra avant la fin"],
    ["Je veux arrêter le contrat d'un extra", "Arrêter un CDD ou un extra avant la fin"],
    ["Une table de 12 arrive dans 10 minutes", "Un groupe arrive maintenant"],
    ["Un groupe arrive sans réserver", "Un groupe arrive maintenant"],
    ["Je veux faire un brunch le dimanche", "Lancer un brunch"],
    ["Je peux baisser la TVA ?", "Payer moins de TVA"],
    ["Est-ce que je dois faire un inventaire ?", "Quand faire l'inventaire"],
    ["Je paie trop de charges ?", "Charges"],
    ["Combien rapporte un dimanche en moyenne ?", "Chiffre d'affaires moyen le dimanche"],
    ["Quel produit je rachète le plus souvent ?", "Produits les plus achetés"],
    ["On a jeté 5 kilos de viande", "Noter une perte ou une casse"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it.each([
    ["Le congélateur affiche -12", "Je peux garder les glaces ?", "Garder des surgelés après un écart"],
    ["Un salarié démissionne", "Il part quand ?", "Le préavis d'une démission"],
    ["Un salarié démissionne", "Il a droit au chômage ?", "Le chômage après une démission"],
    ["Un inspecteur du travail est là", "Il peut voir quoi ?", "Contrôle du travail"],
    ["Je veux faire un brunch le dimanche", "Ça peut rapporter combien ?", "Lancer un brunch"],
    ["Quels produits périment bientôt ?", "J'en fais quoi ?", "Un produit bientôt périmé"],
    ["Je peux acheter un four à 8000 euros ?", "En plusieurs fois ?", "Payer un matériel en plusieurs fois"],
    ["On a jeté 5 kilos de viande", "Ça me coûte combien ?", "Pertes et gaspillage"],
    ["Quel jour il y a le plus de monde ?", "À quelle heure ?", "Ventes par heure"],
    ["Il me faut combien de monde samedi soir ?", "Et si on a 80 couverts ?", "Nombre de personnes pour un service"],
    ["Quel plat du soir se vend le mieux ?", "Et le moins bien ?", "Produits les moins vendus"],
    ["Il y a combien de contrats qui se terminent bientôt ?", "Lesquels ?", "Contrats de l'équipe"],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await dire(avant, suite)).titre).toBe(titre);
  });

  it.each([
    ["Température plat chaud 63", "Température d'un plat chaud", "juste le minimum"],
    ["Température plat chaud 58", "Température d'un plat chaud", "pas assez"],
    ["Température de la blanquette 55", "Température d'un plat chaud", "pas assez"],
    ["Température du bourguignon 50 degrés", "Température d'un plat chaud", "pas assez"],
    ["Température du poisson à 9", "Température d'un produit", "trop chaud"],
    ["Température poisson 9", "Température d'un produit", "trop chaud"],
    ["Température de la purée 30", "Température d'un plat chaud", "pas assez"],
    ["Température du tiramisu 14", "Température d'un plat", "ni assez froid"],
  ])("%s : lit le degré annoncé (CA15-189)", async (question, titre, dit) => {
    const r = await dire(question);
    expect(r.titre).toBe(titre);
    expect(r.texte).toContain(dit);
  });

  it.each([
    "Température glace -20",
    "Température glace : -20",
    "Température glace −20 °C",
    "Glace -20 degrés",
    "Température de la glace - 20",
    "Température surgelés -20",
    "Glace -20",
    "Congélateur : -20",
  ])("%s : garde le signe moins (CA15-190)", async (question) => {
    const r = await dire(question);
    expect(r.texte).toContain("−20 °C, c'est dans la limite");
    expect(r.texte).not.toContain("trop chaud");
  });

  it.each([
    ["Le poisson surgelé est à -8", "trop chaud"],
    ["Viande surgelée à -10", "trop chaud"],
    ["Steaks hachés congelés -5", "trop chaud"],
    ["Les poissons surgelés sont arrivés à -12 degrés", "Refusez le produit"],
    ["Frites surgelées reçues à -10", "Refusez le produit"],
    ["La viande du congélateur est à -8", "trop chaud"],
    ["Le poisson surgelé est à -20", "dans la limite"],
    ["Quelle température pour des steaks hachés surgelés ?", "−18 °C au plus"],
  ])("%s : la limite du surgelé, quel que soit l'aliment (CA15-193)", async (question, dit) => {
    const r = await dire(question);
    expect(r.texte).toContain("Surgelés : −18 °C au plus");
    expect(r.texte).toContain(dit);
  });

  it("donne les deux limites pour un degré négatif sans dire surgelé (CA15-193)", async () => {
    const r = await dire("Poisson à -8");
    expect(r.texte).toContain("Surgelé : −18 °C au plus. À −8 °C, c'est trop chaud");
    expect(r.texte).toContain("Frais : 2 °C au plus");
    expect(r.certitude).toBe("partielle");
    expect((await dire("Le poisson décongelé est à 3 degrés")).texte).toContain("2 °C au plus");
  });

  it("garde le relevé pour un appareil", async () => {
    for (const q of ["Température du frigo 2", "Température de la cave 12", "Température du bar 4"])
      expect((await dire(q)).sujet).not.toBe("definition");
  });

  it.each([
    "On ferme entre Noël et le jour de l'an, je fais quoi des salaires ?",
    "Si je ferme deux semaines, il se passe quoi pour l'équipe ?",
  ])("%s (CA15-188)", async (question) => {
    expect((await dire(question)).titre).toBe("Fermer et payer l'équipe");
  });

  it("suit chaque jour nommé dans une moyenne", async () => {
    const r = await dire("Combien rapporte un samedi ?", "Et un mardi ?", "Et le dimanche ?");
    expect(r.titre).toBe("Chiffre d'affaires moyen le dimanche");
  });

  it("compare l'électricité à l'an dernier, et non toutes les charges", () => {
    const avant = {
      sujets: ["charges"] as const,
      quand: "",
      unAnAvant: null,
      avantCelle: null,
      contre: null,
      derniere: "combien me coute l electricite",
      question: "combien me coute l electricite",
      produit: null,
      nommeUnJour: false,
    };
    expect(relireSuite("par rapport a l an dernier", avant)).toBe(
      "charges d electricite du mois dernier par rapport a l an dernier",
    );
  });
});

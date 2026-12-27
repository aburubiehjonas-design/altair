/** IA.LTAIR : questions neuves du tour 101 (C15-1407 à 1421) et CA15-192. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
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
let site: string;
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
      rowHash: `tour101-${nom}-${n}`,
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
  T = await makeTenant("tour101");
  site = await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 101", () => {
  it.each([
    ["Un contrôle hygiène vient d'arriver", "Lors d'un contrôle d'hygiène"],
    ["La DDPP est là", "Lors d'un contrôle d'hygiène"],
    ["Le pain est arrivé mouillé", "Un produit arrivé en mauvais état"],
    ["Les cartons de livraison sont trempés", "Un produit arrivé en mauvais état"],
    ["Mon commis a 16 ans", "Embaucher un mineur"],
    ["La viande hachée je peux la garder combien de jours ?", "Conserver un produit"],
    ["Le lave-main n'a plus de savon", "Un lave-mains sans savon"],
    ["J'ai un groupe de 40 personnes samedi", "Un groupe à recevoir"],
    ["Quand prévenir un salarié de la fin de son CDD ?", "Prévenir de la fin d'un CDD"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it.each([
    ["Quel est mon ticket moyen le midi ?", "Comment je l'augmente ?", "Faire monter le ticket moyen"],
    ["Un contrôle hygiène vient d'arriver", "Je montre quoi en premier ?", "Lors d'un contrôle d'hygiène"],
    ["Quels contrats finissent bientôt ?", "Je dois les prévenir quand ?", "Prévenir de la fin d'un CDD"],
    ["Le four est tombé en panne", "Je fais quoi du menu ?", "Un appareil de cuisine en panne"],
    ["Le poulet sent bizarre", "Il était livré hier", "Un produit douteux"],
    ["Mon commis a 16 ans", "Il peut finir à minuit ?", "Travail d'un mineur le soir"],
    ["J'ai un groupe de 40 personnes samedi", "Combien de personnel en plus ?", "L'équipe pour un groupe"],
    ["Mes ventes baissent depuis un mois", "Qu'est-ce que je peux faire ?", "Vendre plus"],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await dire(avant, suite)).titre).toBe(titre);
  });

  it("cherche un remplaçant pour le jour de l'absence", async () => {
    const r = await dire("Qui est absent demain ?", "Qui peut le remplacer ?");
    expect(r.portee).toContain("25 décembre 2026");
    expect((await dire("Mon chef est malade", "Je le remplace par qui ?")).portee).toContain("24 décembre 2026");
  });

  it("calcule la hausse de prix voulue, et la redonne à la question suivante", async () => {
    const r = await dire("Je veux augmenter mes prix de 3 %");
    expect(r.titre).toBe("Simulation");
    expect((await dire("Je veux augmenter mes prix de 3 %", "Ça rapporterait combien par mois ?")).texte).toBe(r.texte);
  });

  it("dit quoi faire devant l'agent, puis quoi montrer", async () => {
    expect((await dire("Un contrôle hygiène vient d'arriver")).texte).toContain("carte de l'agent");
    expect((await dire("Que préparer pour un contrôle d'hygiène ?")).texte).toMatch(/^Montrez le plan/);
  });

  it("garde les règles voisines", async () => {
    expect((await dire("L'hygiène peut venir sans prévenir ?")).titre).toBe(
      "Un contrôle d'hygiène peut arriver sans prévenir",
    );
    expect((await dire("Le contrôleur demande les relevés de température")).titre).toBe("Lors d'un contrôle d'hygiène");
    expect((await dire("Le monte-charge a écrasé la jambe du livreur")).titre).toBe(
      "Une personne blessée ou qui va mal",
    );
    expect((await dire("Le livreur a cassé des bouteilles")).titre).toBe("Des produits cassés à la livraison");
  });
});

describe("registres HACCP (CA15-192)", () => {
  beforeAll(async () => {
    const zone = await saveZone(T.ctx, null, { establishmentId: site, name: "Cuisine" });
    await saveCleaningTask(T.ctx, null, { zoneId: zone.id, name: "Hotte", frequency: "jour", method: null });
    const ecart = { organizationId: T.org.id, establishmentId: site, source: "manuel" };
    await db.insert(schema.haccpCorrectiveActions).values([
      { ...ecart, title: "Joint abîmé", detectedAt: new Date("2026-10-05T10:00:00Z") },
      { ...ecart, title: "Frigo trop chaud", detectedAt: new Date("2026-11-10T10:00:00Z") },
      {
        ...ecart,
        title: "Bac sans date",
        detectedAt: new Date("2026-11-12T10:00:00Z"),
        closedAt: new Date("2026-11-13T10:00:00Z"),
        actionTaken: "Bac jeté et étiquette refaite",
        closedBy: T.userId,
      },
    ]);
  });

  it("lit les écarts de la période demandée, clos compris, sans ceux d'avant", async () => {
    const r = await dire("Montre les non-conformités de novembre");
    expect(r.texte).toMatch(/^2 écarts notés/);
    expect(r.texte).toContain("1 reste à traiter");
    expect(r.tableau!.lignes.flat().join(" ")).not.toContain("Joint abîmé");
    expect((await dire("Quelles sont les non-conformités ?")).texte).toMatch(/^2 écarts sont encore ouverts/);
  });

  it("dit la même chose des deux façons de demander le nettoyage, ouvert puis fermé", async () => {
    for (const q of ["Le nettoyage est fait ?", "Il reste quoi à nettoyer ?"])
      expect((await dire(q)).texte).toMatch(/^Pas encore : 1 nettoyage/);
    await db
      .insert(schema.haccpDaySettings)
      .values({ organizationId: T.org.id, establishmentId: site, closedWeekdays: [3] })
      .onConflictDoUpdate({ target: schema.haccpDaySettings.establishmentId, set: { closedWeekdays: [3] } });
    for (const q of ["Le nettoyage est fait ?", "Il reste quoi à nettoyer ?"])
      expect((await dire(q)).texte).toBe("Établissement fermé aujourd'hui : aucun nettoyage n'est à faire.");
  });
});

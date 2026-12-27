/** IA.LTAIR : questions neuves des tours 111 et 112, dont les heures prévues face au contrat (C15-1590 à C15-1641). */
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
      rowHash: `tour111-${nom}-${n}`,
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
  T = await makeTenant("tour111");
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

describe("heures prévues et contrat", () => {
  it("dit qui a encore des heures à faire, et l'écart de chacun", async () => {
    const b = await dire("Qui a encore des heures à faire cette semaine ?");
    expect(b.titre).toBe("Heures prévues et contrat");
    expect(b.texte).toContain("1 personne a moins d'heures prévues que son contrat");
    expect(b.texte).toContain("Nadia Fictif");
    const [nadia, oscar] = b.tableau!.lignes;
    expect(nadia).toEqual(["Nadia Fictif", "16 h", "35 h", "−19 h"]);
    expect(oscar).toEqual(["Oscar Fictif", "40 h", "35 h", "+5 h"]);
    expect(b.portee).toContain("du 21 au 27 décembre 2026");
  });

  it("ne compare rien quand aucun horaire n'est posé", async () => {
    const b = await dire("Qui n'a pas assez d'heures la semaine prochaine ?");
    expect(b.certitude).toBe("absente");
    expect(b.tableau).toBeUndefined();
  });

  it("puis dit qui en a trop", async () => {
    expect((await dire("Qui a encore des heures à faire cette semaine ?", "qui en a trop ?")).titre).toBe(
      "Alertes du planning",
    );
  });
});

describe("la suite garde le sujet et le jour", () => {
  it.each([
    [["Demain c'est férié", "qui travaille ?"], "Qui travaille"],
    [["Combien de couverts demain midi ?", "qui est prévu ?"], "Qui travaille"],
  ])("%j", async (qs, titre) => {
    const b = await dire(...qs);
    expect(b.titre).toBe(titre);
    expect(b.portee).toContain("vendredi 25 décembre 2026");
  });

  it("additionne la journée dont on parle", async () => {
    const b = await dire("Mon chiffre d'hier soir", "et à midi ?", "total de la journée ?");
    expect(b.titre).toBe("Chiffre d'affaires");
    expect(b.portee).toContain("mercredi 23 décembre 2026");
  });

  it("calcule le nouveau prix du plat dont on parle", async () => {
    expect((await dire("Le burger est rentable ?", "et si je le passe à 18 euros ?")).titre).toBe(
      "Changer un prix : burger",
    );
  });

  it("ne laisse jamais servir un produit périmé", async () => {
    const b = await dire("Le lait est périmé depuis hier", "je peux le servir en cuisson ?");
    expect(b.titre).toBe("DLC dépassée");
    expect(b.texte).toMatch(/^Jetez-le/);
  });

  it.each([
    [["Mes factures à payer", "je peux payer quand ?"], "Délai pour payer un fournisseur"],
    [["On m'a volé la caisse", "l'assurance paie ?"], "Ce que couvre votre assurance"],
    [["Un salarié démissionne", "je lui dois quoi ?"], "Quand un salarié part"],
    [
      ["Le terminal de paiement ne marche plus", "les clients paient comment ?"],
      "Le terminal de paiement est en panne",
    ],
    [["Mes clients se plaignent de l'attente", "qu'est-ce que je change ?"], "Réduire l'attente"],
    [["Des clients attendent depuis 30 minutes", "je fais quoi ?"], "Un client attend depuis trop longtemps"],
    [["Combien je perds avec les invendus ?", "comment réduire ?"], "Réduire le gaspillage"],
    [["Un salarié travaille le 1er janvier", "je le paie double ?"], "Jour férié travaillé"],
    [["Un livreur a cassé ma porte", "qui paie ?"], "Un livreur a abîmé vos locaux"],
    [["J'ai besoin d'un extra pour le 31", "je le déclare comment ?"], "DPAE"],
    [["J'ai besoin d'un extra pour le 31", "je le déclare comment ?", "je le paie combien ?"], "Coût d'un extra"],
    [["Je dois faire l'inventaire quand ?", "comment je fais ?"], "Faire l'inventaire"],
    [["Un fournisseur veut que je paie à la livraison", "c'est normal ?"], "Un fournisseur veut être payé d'avance"],
    [["Je veux augmenter mon panier moyen de 2 euros", "ça rapporte combien par mois ?"], "Simulation"],
  ])("%j", async (qs, titre) => {
    expect((await dire(...qs)).titre).toBe(titre);
  });

  it("reprend les produits de la même semaine, dans les deux sens", async () => {
    const plus = await dire("Mes ventes de la semaine sont bonnes ?", "qu'est-ce qui a le mieux marché ?");
    expect(plus.titre).toBe("Produits les plus vendus");
    expect(plus.portee).toContain("du 21 au 23 décembre 2026");
    expect(
      (await dire("Mes ventes de la semaine sont bonnes ?", "qu'est-ce qui a le mieux marché ?", "et le moins bien ?"))
        .titre,
    ).toBe("Produits les moins vendus");
  });
});

describe("questions qui restaient sans réponse", () => {
  it.each([
    ["Je n'arrive pas à arrêter l'alarme", "L'alarme ne s'arrête pas"],
    ["Un client a oublié un enfant", "Un enfant seul au restaurant"],
    ["Un client a oublié son téléphone", "Un objet oublié"],
    ["Un salarié a perdu son téléphone avec l'application", "Un téléphone perdu par un salarié"],
    ["Quels papiers pour un prêt bancaire ?", "Le dossier pour un prêt"],
    ["Combien de vacances je peux prendre en tant que patron ?", "Les vacances du patron"],
    ["Pourquoi il y a un creux à 15h ?", "Le creux de l'après-midi"],
    ["Les jeunes ne veulent plus travailler", "Du mal à recruter"],
    ["Je veux mettre un QR code pour la carte", "La carte par QR code"],
    ["Combien de poubelles je dois trier ?", "Trier les déchets du restaurant"],
    ["Un salarié gagne combien en net au SMIC ?", "Salaire net estimé"],
    ["Combien d'heures d'ouverture par semaine je fais ?", "Vos heures d'ouverture"],
    ["Quelle table rapporte le plus ?", "Les ventes par table"],
    ["Mon four met trop longtemps à chauffer", "Un appareil qui chauffe mal"],
    ["Le contrôle d'hygiène peut venir sans prévenir ?", "Un contrôle d'hygiène peut arriver sans prévenir"],
    ["Un contrôle d'hygiène peut arriver quand ?", "Contrôle officiel"],
    ["La salle est vide ce midi", "Un service qui s'annonce vide"],
    ["J'ai une dette à l'URSSAF", "Payer un impôt ou l'URSSAF en plusieurs fois"],
  ])("%s", async (q, titre) => {
    expect((await dire(q)).titre).toBe(titre);
  });

  it("fait sortir tout le monde avant de chercher à couper une alarme incendie", async () => {
    expect((await dire("Je n'arrive pas à arrêter l'alarme")).texte).toMatch(/Faites sortir tout le monde d'abord/);
  });
});

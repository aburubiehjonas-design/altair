/** IA.LTAIR : questions neuves du tour 77 (C15-789 à 812). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createEmployee } from "@/lib/services/team/team";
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
const dire = async (...questions: string[]) => (await poserA(B, ...questions))[0]!;
const seul = async (...questions: string[]) => (await poserA(A, ...questions))[0]!;
const tous = async (...questions: string[]) => await poserA(B, ...questions);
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
      rowHash: `tour77-${nom}-${n}`,
    })),
  );
  return establishmentId;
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
  A = await makeTenant("Tour77");
  B = await makeTenant("Tour77b");
  await adresse(A, "Brasserie Essai", ventes(false));
  const est = await adresse(B, "Bistrot Essai", ventes(true));
  const cremerie = (await createSupplier(B.ctx, { name: "Crèmerie Essai" })).id;
  for (const [invoiceDate, beurre] of [
    ["2026-06-10", "7.00"],
    ["2026-09-08", "8.00"],
    ["2026-12-01", "10.00"],
    ["2026-12-15", "10.00"],
  ] as const)
    await createInvoice(B.ctx, {
      establishmentId: est,
      supplierId: cremerie,
      invoiceNumber: `F-${invoiceDate}`,
      invoiceDate,
      lines: [
        ["Beurre doux", beurre],
        ["Farine", "1.00"],
      ].map(([label, unitPriceHt]) => ({
        label: label!,
        category: "food" as const,
        quantity: "10",
        unit: "kg",
        unitPriceHt: unitPriceHt!,
        vatRate: "5.5",
        trackPrice: true,
      })),
    });
  const equipe: string[] = [];
  for (const [firstName, weeklyHours, team, position] of [
    ["Lou", "24", "Salle", "Serveuse"],
    ["Yanis", "35", "Cuisine", "Commis de cuisine"],
    ["Camille", "39", "Cuisine", "Chef de cuisine"],
  ] as const)
    equipe.push(
      (
        await createEmployee(B.ctx, {
          establishmentId: est,
          team,
          firstName,
          birthName: "Fictif",
          contract: { kind: "cdi", startDate: "2025-11-03", position, weeklyHours, hourlyRateGross: "13" },
        })
      ).id,
    );
  await db.insert(schema.planningAbsences).values(
    [
      [equipe[0]!, "2026-03-03", "conge_paye"],
      [equipe[0]!, "2026-03-04", "conge_paye"],
      [equipe[1]!, "2026-04-07", "conge_paye"],
      [equipe[2]!, "2026-04-08", "maladie"],
      // Posé, mais pas encore pris.
      [equipe[2]!, "2026-12-30", "conge_paye"],
    ].map(([employeeId, date, kind]) => ({
      organizationId: B.org.id,
      employeeId: employeeId!,
      date: date!,
      kind: kind as "conge_paye" | "maladie",
      part: "journee" as const,
      createdBy: B.userId,
    })),
  );
  // Lou travaille deux dimanches et un mardi de décembre.
  await db.insert(schema.shifts).values(
    ["2026-12-06", "2026-12-13", "2026-12-15"].map((date) => ({
      organizationId: B.org.id,
      establishmentId: est,
      employeeId: equipe[0]!,
      date,
      team: "Salle",
      startTime: "18:00",
      endTime: "23:00",
      createdBy: B.userId,
    })),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("la prévision du mois face à l'an dernier", () => {
  it("compare le mois entier, et non les jours déjà passés", async () => {
    const b = await seul("Je serai à combien à la fin du mois ?", "c'est mieux que l'an dernier ?");
    expect(b.sujet).toBe("prevision_ca");
    // Sans un an d'historique, aucune comparaison ; avec, jamais une période coupée.
    expect(plat(JSON.stringify(b))).not.toMatch(/que un an avant|que un an|\(du 2 au/);
  });
});

describe("la conversation", () => {
  it("deux semaines, puis « ça fait combien d'écart ? »", async () => {
    const b = await seul("chiffre du 12 au 18 decembre", "et la semaine d'avant", "ça fait combien d'écart ?");
    expect(b.titre).toBe("Chiffre d'affaires");
    expect(b.portee).toContain("du 5 au 11 décembre 2026");
  });
  it.each([
    [["Quel serveur vend le plus ?", "et le moins ?"], "Ventes par serveur"],
    [["Combien d'heures sup ce mois-ci ?", "ça coûte combien ?"], "Masse salariale"],
    [["Combien de salariés j'ai ?", "combien en CDI ?"], "Effectif"],
    [["Quelles sont mes plus grosses dépenses ?", "et par rapport au mois dernier ?"], "Charges"],
    [["Mon restaurant gagne de l'argent ?", "par rapport à novembre ?"], "Résultat estimé"],
  ])("%s", async (questions, titre) => expect((await seul(...questions)).titre).toBe(titre));
});

describe("la grille de la convention", () => {
  it("un niveau et un échelon", async () =>
    expect(plat((await dire("Salaire minimum niveau 3 échelon 2")).texte)).toContain(
      "niveau III : échelon 2, 13,81 €",
    ));
  it("un minimum sous le SMIC est relevé au SMIC", async () => {
    const b = await dire("Grille des salaires HCR");
    expect(plat(b.texte)).toContain("niveau I : échelon 1, 12,51 €");
    expect(plat(b.texte)).toContain("niveau V : échelon 1, 18,80 €");
  });
  it("à Mayotte, le SMIC est différent", async () =>
    expect(plat((await dire("Le SMIC à Mayotte")).texte)).toContain("10,03 €"));
});

describe("deux produits, deux mois, deux personnes", () => {
  it.each([
    ["Café ou thé, lequel marche le mieux ?", "Ventes : café", "Ventes : thé"],
    ["Formule midi ou plat du soir en décembre", "Ventes : formule midi", "Ventes : plat du soir"],
  ])("%s", async (q, a, b) => expect((await tous(q)).map((x) => x.titre)).toEqual([a, b]));
  it.each(["Entre novembre et décembre lequel est le meilleur", "novembre ou décembre, quel mois a été le meilleur"])(
    "%s",
    async (q) => {
      const b = await dire(q);
      expect(b.titre).toBe("Chiffre d'affaires");
      expect(plat(JSON.stringify(b))).toContain("novembre 2026");
    },
  );
  it.each(["Qui de Lou ou Camille a fait le plus d'heures ce mois-ci", "entre Lou et Camille qui a le plus travaillé"])(
    "%s",
    async (q) => expect((await dire(q)).titre).toBe("Heures de travail"),
  );
});

describe("chaque question reçoit sa réponse, sa règle ou sa limite", () => {
  it.each([
    ["Qu'est-ce qui a changé par rapport à la semaine dernière ?", "Chiffre d'affaires"],
    ["Qu'est-ce qui a changé par rapport au mois dernier ?", "Chiffre d'affaires"],
    ["Combien je peux sortir de l'entreprise sans risque ?", "Votre rémunération"],
    ["Je peux faire travailler quelqu'un le 1er mai ?", "Jour férié travaillé"],
    ["J'ai le droit de refuser un paiement par carte sous 10 euros ?", "Un minimum pour payer par carte"],
    ["Répare la machine à café", "Je ne fais aucune action à votre place"],
    ["Une bouteille est cassée, je la note où ?", "Déclarer une perte ou une casse"],
    ["Quand est-ce que j'ai été rentable ce mois-ci ?", "Seuil de rentabilité"],
    ["Quel est le salaire minimum d'un chef de rang ?", "SMIC"],
    ["Un client laisse un avis d'une étoile, je réponds quoi ?", "Répondre à un mauvais avis"],
    ["Quelles factures client restent impayées ?", "Factures de vos clients"],
    ["Est-ce que je dois une facture à un client ?", "Donner une note ou une facture"],
    ["Dernière livraison de viande", "Livraisons reçues"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it("combien encaissé en carte : un chiffre, et non la règle", async () =>
    expect((await dire("Combien j'ai encaissé en carte de moins de 20 euros ?")).sujet).toBe("paiements"));
  it("combien préparer pour vendredi : ce qui se vend ce jour-là", async () =>
    expect((await dire("Combien de formules midi je prépare vendredi ?")).titre).toContain("Ventes : formules midi"));
  it("la visite de la hotte : une échéance, jamais une prévision de ventes", async () =>
    expect((await dire("Quand est prévue la prochaine visite de la hotte ?")).sujet).toBe("documents"));
});

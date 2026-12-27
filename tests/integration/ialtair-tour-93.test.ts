/** IA.LTAIR : questions neuves du tour 93 (C15-1219 à 1244). */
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
      rowHash: `tour93-${nom}-${n}`,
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
  T = await makeTenant("tour93");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 93", () => {
  it.each([
    ["On m'a rendu un plat froid", "Un plat servi froid"],
    ["Le service était nul hier soir", "Un service qui s'est mal passé"],
    ["Le total de mes salaires nets", "Salaires nets"],
    ["Combien je verse en salaire net", "Salaires nets"],
    ["Qui a pointé en dernier ?", "Dernier pointage"],
    ["Derniers pointages", "Dernier pointage"],
    ["Combien de commandes en ligne aujourd'hui ?", "Ventes en ligne"],
    ["Ventes en click and collect", "Ventes en ligne"],
    ["Combien de commandes en livraison aujourd'hui ?", "Ventes par canal"],
    ["Quels produits je n'ai pas commandés depuis un mois ?", "Produits plus commandés"],
    ["C'est quand le prochain contrôle du matériel ?", "Entretiens à prévoir"],
    ["Durée du congé maternité", "Durée du congé maternité"],
    ["Tu es sûr de ce chiffre ?", "Peut-on se fier à un chiffre ?"],
  ])("« %s » : %s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it.each([
    [["Un contrôle de l'inspection du travail demain", "je prépare quoi ?"], "Contrôle du travail", "sure"],
    [["Je veux donner une prime à Lou", "c'est soumis aux charges ?"], "Noter une prime", "partielle"],
    [["Je veux baisser le prix du menu à 18 euros", "ça change quoi ?"], "Changer un prix de la carte", "partielle"],
    [["J'ai oublié de faire les relevés hier", "c'est grave ?"], "Un relevé oublié", "partielle"],
    [["Mon TPE ne marche plus", "et en attendant ?"], "Le terminal de paiement est en panne", "sure"],
    [["Je veux licencier quelqu'un", "combien de temps ça prend ?"], "Fin de contrat", "absente"],
    [["La friteuse est en panne", "qui j'appelle ?"], "Qui appeler pour une panne", "sure"],
    [
      ["Est-ce qu'il faut un permis pour vendre de l'alcool ?", "ça dure combien de temps ?"],
      "Durée du permis d'exploitation",
      "sure",
    ],
    [["Une serveuse est enceinte", "elle doit arrêter quand ?"], "Durée du congé maternité", "sure"],
    [["Est-ce que Lou peut faire 45 heures ?", "et payées comment ?"], "Heures supplémentaires", "sure"],
  ] as const)("reste sur la règle qui vient d'être dite : %j", async (questions, titre, certitude) => {
    const b = await dire(...questions);
    expect([b.titre, b.certitude]).toEqual([titre, certitude]);
  });

  it.each([
    [["Le meilleur jour pour fermer ?", "et le moins cher ?"], "ventes_detail"],
    [["Quel jour les livraisons arrivent ?", "et le poisson ?"], "livraisons"],
    [["Combien de vin j'ai en stock ?", "ça vaut combien ?"], "stock"],
    [["Le CA de la semaine dernière", "ça fait combien par personne ?"], "couverts"],
    [["Combien me coûte un serveur ?", "et par heure ?"], "personnel"],
    [["Combien de couverts samedi soir ?", "c'est plus que d'habitude ?"], "couverts"],
    [["Je veux licencier quelqu'un", "on a fait combien hier ?"], "ca"],
    [["J'ai oublié de faire les relevés hier", "et mon chiffre d'hier ?"], "ca"],
  ] as const)("garde le sujet : %j", async (questions, sujet) => {
    expect((await dire(...questions)).sujet).toBe(sujet);
  });

  it("explique d'où vient le chiffre quand on demande s'il est fiable", async () => {
    for (const q of ["Est-ce que je peux faire confiance à ce chiffre ?", "comment tu l'as calculé ?"])
      expect((await dire("Le CA de la semaine dernière", q)).titre).toContain("D'où vient ce chiffre");
  });

  it("ne dit jamais sûre une hausse qui ignore le produit cité", async () => {
    const b = await dire("Mon fournisseur de viande a augmenté ses prix", "de combien ?");
    expect(b.certitude).not.toBe("sure");
  });
});

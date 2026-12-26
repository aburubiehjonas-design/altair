/** IA.LTAIR : questions neuves du tour 76 (C15-765 à 788, CA15-133). */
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
      rowHash: `tour76-${nom}-${n}`,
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
  A = await makeTenant("Tour76");
  B = await makeTenant("Tour76b");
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

describe("deux produits, lequel (CA15-133)", () => {
  it.each([
    ["entre le café et le plat du soir lequel rapporte le plus", "Ventes : café"],
    ["la formule midi ou le café, qu'est-ce qui se vend le plus ?", "Ventes : formule midi"],
    ["lequel marche le mieux, la formule midi ou le café ?", "Ventes : formule midi"],
  ])("%s", async (q, titre) => {
    const blocs = await tous(q);
    expect(blocs).toHaveLength(2);
    expect(blocs[0]!.titre).toBe(titre);
    expect(blocs[0]!.texte).toMatch(/^Le plus vendu en euros/);
  });
});

describe("la conversation", () => {
  it("six mois, puis « quel est le pire ? » : un de ces six mois", async () => {
    const b = await seul("Montre-moi l'évolution du chiffre sur 6 mois", "quel est le pire ?");
    expect(b.titre).toBe("Ventes par mois");
    expect(b.tableau?.lignes).toHaveLength(6);
  });
  it("deux mois comparés, puis « de combien en pourcentage ? »", async () =>
    expect(
      plat(
        (await seul("Est-ce que le mois de décembre est meilleur que novembre ?", "de combien en pourcentage ?")).texte,
      ),
    ).toContain("par rapport à novembre 2026"));
  it("samedi soir, puis « mieux que le samedi d'avant ? » : toujours samedi soir", async () => {
    const b = await seul("combien on a fait samedi soir ?", "et c'était mieux que le samedi d'avant ?");
    expect(b.portee).toContain("19 décembre 2026");
    expect(plat(b.texte)).toContain("450,00 € HT le soir");
  });
});

describe("les jours travaillés d'une personne", () => {
  it("compte les dimanches, et dit sur combien de jours connus", async () => {
    const b = await dire("Combien de dimanches a travaillé Lou ?");
    expect(plat(b.texte)).toBe("Lou Fictif : 2 dimanches sur 3 jours travaillés connus.");
  });
  it("aucune heure sur la période : rien n'est compté", async () =>
    expect((await dire("Lou a fait combien de samedis en novembre ?")).certitude).toBe("absente"));
});

describe("le SMIC à une autre date (CA15-134)", () => {
  it.each(["Le SMIC en 2027", "Le smic au 1er janvier", "Le smic va augmenter en janvier ?", "Le SMIC l'an prochain"])(
    "%s : pas de hausse, avec la source",
    async (q) => {
      const b = await dire(q);
      expect(plat(b.texte)).toMatch(/^Pas de hausse au 01\/01\/2027 : il reste à 12,51 € brut/);
      expect((b.sources ?? []).join(" ")).toContain("Conseil des ministres du 17/12/2026");
    },
  );
  it("une année connue donne ses montants, une année lointaine n'invente rien", async () => {
    expect(plat((await dire("Le SMIC en 2025")).texte)).toContain("11,88 € depuis le 01/11/2024");
    expect((await dire("Le SMIC en 2029")).certitude).toBe("partielle");
  });
});

describe("un prix de vente à partir d'un coût", () => {
  it.each([
    ["Quel prix pour un plat qui coûte 4,50 ?", "15,00 € HT, soit 16,50 € TTC"],
    ["Une entrecôte achetée 7 euros, je la vends combien ?", "23,33 € HT, soit 25,67 € TTC"],
    ["Une bouteille achetée 8 €, je la vends combien ?", "26,67 € HT, soit 32,00 € TTC"],
  ])("%s", async (q, dit) => expect(plat((await dire(q)).texte)).toContain(dit));
});

describe("chaque question reçoit sa réponse, sa règle ou sa limite", () => {
  it.each([
    ["On a dépassé notre record ?", "Meilleures journées"],
    ["Combien de temps Camille travaille demain ?", "Heures de travail"],
    ["Est-ce que Camille a trop travaillé ?", "Heures supplémentaires"],
    ["Un fournisseur m'a livré en retard, que faire ?", "Une livraison arrivée en retard"],
    ["Mon apprenti a quel droit aux vacances ?", "Les congés d'un apprenti"],
    ["Si je prends un serveur de plus ça me coûte combien ?", "Simuler une embauche"],
    ["Combien de couverts en plus pour payer un salarié ?", "Simuler une embauche"],
    ["Est-ce que le réveillon va bien marcher ?", "Prévision du chiffre d'affaires"],
    ["Combien je perds avec les invendus ?", "Pertes et gaspillage"],
    ["Qui a accès à mes chiffres ?", "Qui a accès à vos chiffres"],
    ["Combien me rapporte un couvert ?", "Couverts et ticket moyen"],
    ["Il reste combien de jours pour faire l'inventaire ?", "Dernier inventaire"],
    ["Est-ce que je dois déclarer Camille ?", "DPAE"],
    ["Où acheter moins cher ?", "Comparer les prix des fournisseurs"],
    ["Combien j'ai économisé sur mes achats ?", "Économies sur les achats"],
    ["Mes salariés mangent gratuitement ?", "Les repas de l'équipe"],
    ["Le taux horaire minimum", "SMIC"],
    ["Le SMIC a augmenté ?", "SMIC"],
    ["Le SMIC en 2024", "Le SMIC en 2024"],
    ["Je veux virer quelqu'un", "Fin de contrat"],
    ["Je peux refuser un client ?", "Refuser un client"],
    ["Un inspecteur peut fermer mon restaurant ?", "Après un contrôle d'hygiène"],
    ["La formation hygiène est obligatoire ?", "La formation à l'hygiène"],
    ["Qui a une formation HACCP ?", "Formations de l'équipe"],
    ["Est-ce que je peux baisser un salaire ?", "Changer le salaire ou les horaires d'un salarié"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it("le prix payé la dernière fois : ce produit", async () => {
    const b = await dire("Combien j'ai payé le beurre la dernière fois ?");
    expect(b.titre).toBe("Prix : beurre");
    expect(plat(b.texte)).toContain("10,00 €");
  });
  it("« il est trop haut ? » juge le coût matière", async () =>
    expect((await dire("Quel est mon coût matière ce mois-ci ?", "il est trop haut ?")).sujet).toBe("matiere"));
});

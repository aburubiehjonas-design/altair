/** IA.LTAIR : questions neuves du tour 75 (C15-743 à 764, CA15-132). */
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
      rowHash: `tour75-${nom}-${n}`,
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
  A = await makeTenant("Tour75");
  B = await makeTenant("Tour75b");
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
  // Deux jours de la semaine du 14 : la salle 5 h par jour, la cuisine 8 h puis 6 h.
  await db.insert(schema.shifts).values(
    [
      [equipe[0]!, "Salle", "18:00", "23:00"],
      [equipe[1]!, "Cuisine", "09:00", "15:00"],
      [equipe[2]!, "Cuisine", "08:00", "16:00"],
    ].flatMap(([employeeId, team, startTime, endTime]) =>
      ["2026-12-15", "2026-12-16", "2026-12-25"].map((date) => ({
        organizationId: B.org.id,
        establishmentId: est,
        employeeId: employeeId!,
        date,
        team: team!,
        startTime: startTime!,
        endTime: endTime!,
        createdBy: B.userId,
      })),
    ),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("deux produits comparés (CA15-132)", () => {
  it("« marche mieux que » donne les ventes des deux, et non du premier seul", async () => {
    const [a, b] = await tous("la formule midi marche mieux que le plat du soir ?");
    expect(a!.titre).toBe("Ventes : formule midi");
    expect(b!.titre).toBe("Ventes : plat du soir");
    // Du 1er au 23 décembre : 23 midis à 100 €, 20 soirs entre 200 et 450 €.
    expect(plat(a!.texte)).toMatch(
      /^Le plus vendu en euros : plat du soir\. En nombre : formule midi\. Formule midi : 23 vendus/,
    );
  });
  it("un produit jamais vendu : pas de gagnant inventé", async () => {
    const [a, b] = await tous("le café se vend plus que la bière en novembre ?");
    expect(plat(a!.texte)).toMatch(/^Café|^Cafe : 30 vendus/);
    expect(a!.texte).not.toContain("Le plus vendu");
    expect(b!.certitude).toBe("absente");
  });
});

describe("les heures d'une équipe ou d'un poste", () => {
  it("« quel serveur » : la salle seulement", async () => {
    const b = await dire("Quel serveur a fait le plus d'heures la semaine dernière ?");
    expect(b.titre).toBe("Heures de travail : équipe salle");
    expect(plat(b.texte)).toMatch(/^Lou Fictif : 10 h.* sur 2 jours/);
  });
  it("« qui en cuisine » : la cuisine, le nom d'abord", async () => {
    const b = await dire("Qui en cuisine a fait le plus d'heures la semaine dernière ?");
    expect(plat(b.texte)).toContain("Le plus : Camille Fictif");
    expect(b.tableau?.lignes).toHaveLength(2);
  });
  it("un poste absent de l'équipe est dit, et la suite change de poste", async () => {
    expect((await dire("combien d'heures a fait le sommelier la semaine dernière ?")).certitude).toBe("absente");
    const b = await dire("combien d'heures a fait le commis la semaine dernière ?", "et les serveurs ?");
    expect(plat(b.texte)).toMatch(/^Lou Fictif : 10 h.* sur 2 jours/);
  });
});

describe("la conversation garde le jour et la période", () => {
  it("le planning de demain, puis la cuisine : toujours demain", async () => {
    const b = await dire("Le planning de demain", "qui est en cuisine ?");
    expect(b.portee).toContain("25 décembre 2026");
    expect(plat(b.texte)).toContain("2 personnes prévues (cuisine)");
  });
  it("un soir, puis la salle : toujours le soir", async () =>
    expect(plat((await dire("Qui travaille demain soir ?", "et en salle ?")).texte)).toContain("(soir, salle)"));
  it("jour par jour, puis la meilleure : une date de cette semaine", async () => {
    const b = await seul("mes ventes jour par jour la semaine dernière", "quelle est la meilleure ?");
    expect(b.titre).toBe("Meilleures journées");
    expect(plat(b.texte)).toContain("samedi 19/12/2026");
  });
  it("« et hier à la même heure ? » : la journée entière n'est pas donnée pour sûre", async () => {
    const b = await dire("mon chiffre d'aujourd'hui", "et hier à la même heure ?");
    expect(b.certitude).not.toBe("sure");
    expect(b.texte).toContain("meme heure");
  });
});

describe("l'argent qui entre et qui sort", () => {
  it("les deux sens, chacun à part", async () => {
    const blocs = await tous("Combien d'argent entre et sort cette semaine ?");
    expect(blocs.map((b) => b.titre)).toEqual(["Rentrées d'argent prévues", "Sorties d'argent prévues"]);
  });
});

describe("les règles, avec leur source", () => {
  it.each([
    ["À quel âge on peut servir de l'alcool ?", "L'âge et l'alcool", /18 ans.*agrément du préfet/],
    ["À 17 ans on peut être barman ?", "Mineur et alcool", /^Non, pas avant 18 ans/],
    ["Quel préavis pour un serveur qui démissionne ?", "Le préavis d'une démission", /8 jours avant 6 mois/],
    ["Combien de temps je peux garder une vidéo de surveillance ?", "Garder les images des caméras", /Un mois au plus/],
    ["C'est quoi l'excédent brut ?", "Excédent brut d'exploitation (EBE)", /amortissements/],
  ])("%s", async (q, titre, dit) => {
    const b = await dire(q);
    expect(b.titre).toBe(titre);
    expect(b.texte).toMatch(dit);
  });
  it("un licenciement reste un sujet de professionnel", async () =>
    expect((await dire("quel préavis pour licencier un serveur ?")).certitude).toBe("absente"));
});

describe("des questions comprises de travers", () => {
  it.each([
    ["Quel est le dernier fournisseur livré ?", "Livraisons reçues"],
    ["Quelqu'un a demandé un congé ?", "Demandes d'absence"],
    ["Combien je peux dépenser en salaires ce mois-ci ?", "Masse salariale à 35 % du CA"],
    ["Combien d'habitués j'ai ?", "Clients fidèles"],
    ["Un produit rappelé me concerne ?", "Rappels de produits"],
    ["Combien d'euros par salarié ?", "Coût moyen d'un salarié"],
    ["Combien de plats j'ai à la carte ?", "Taille de votre carte"],
    ["Combien j'ai perdu à l'inventaire ?", "Écart d'inventaire"],
    ["Combien je ferais avec 20 couverts de plus par jour ?", "Simulation"],
    ["Est-ce que janvier est calme d'habitude ?", "Ventes par mois"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it("combien me coûte un café : la recette, et non le prix d'achat des grains", async () =>
    expect((await dire("Combien me coûte un café ?")).sujet).toBe("plats"));
  it("un aliment reçu : la réponse dit qu'elle ne le voit pas", async () => {
    const b = await dire("Est-ce que j'ai reçu du poisson hier ?");
    expect(b.certitude).not.toBe("sure");
    expect((await dire("est-ce que j'ai reçu la livraison hier ?")).texte).not.toContain("« livraison »");
  });
});

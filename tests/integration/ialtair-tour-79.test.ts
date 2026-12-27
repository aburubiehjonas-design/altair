/** IA.LTAIR : questions neuves du tour 79 (CA15-137 à 139, C15-841 à 868). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { memeCalcul } from "@/lib/ialtair/savoir";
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
      rowHash: `tour79-${nom}-${n}`,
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
  A = await makeTenant("Tour79");
  B = await makeTenant("Tour79b");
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
  await db.insert(schema.reservations).values(
    [6, 2].map((covers) => ({
      organizationId: B.org.id,
      establishmentId: est,
      day: "2026-12-24",
      time: "20:00",
      startsAt: new Date("2026-12-24T19:00:00Z"),
      endsAt: new Date("2026-12-24T21:00:00Z"),
      covers,
      name: "Essai",
      phone: "0100000000",
      createdBy: B.userId,
      status: "confirmee" as const,
    })),
  );
  // Lou travaille deux dimanches, un mardi et un samedi de décembre, de 18 h à 23 h.
  await db.insert(schema.shifts).values(
    ["2026-12-06", "2026-12-13", "2026-12-15", "2026-12-26"].map((date) => ({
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

describe("la relecture du tour 78", () => {
  it.each([
    ["Que m'a vendu la crèmerie en décembre ?", "Achats chez Crèmerie Essai"],
    ["Qu'est-ce que la crèmerie m'a vendu ce mois-ci ?", "Achats chez Crèmerie Essai"],
    ["Combien nous a coûté la crèmerie en décembre ?", "Achats chez Crèmerie Essai"],
  ])("%s : les achats, et non les ventes (CA15-137)", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it("un fournisseur inconnu n'est pas remplacé par un total", async () =>
    expect((await dire("Que m'a vendu Metro en novembre ?")).certitude).toBe("absente"));
  it.each([
    "Un employé peut refuser de travailler dimanche ?",
    "Mon salarié veut pas travailler le dimanche",
    "Je peux obliger mon serveur à venir dimanche ?",
  ])("%s : le contrat d'abord (CA15-138)", async (q) => {
    const b = await dire(q);
    expect(b.titre).toBe("Travailler le dimanche");
    expect(b.certitude).toBe("partielle");
  });
  it("la plus grosse facture se classe sur le montant annoncé (CA15-139)", async () => {
    const b = await dire("Ma plus grosse facture de l'année");
    const ht = (b.tableau?.lignes ?? []).map((l) => parseFloat(plat(l[2]!).replace(/ /g, "").replace(",", ".")));
    expect(ht.length).toBeGreaterThan(1);
    expect(ht).toEqual([...ht].sort((x, y) => y - x));
  });
});

describe("une question au futur regarde devant", () => {
  it("combien je ferai de CA en mars", async () => {
    const b = await seul("Combien je ferai de CA en mars ?");
    expect(b.sujet).toBe("prevision_ca");
    expect(b.portee).toContain("mars 2027");
  });
  it("dans le rouge en février : une estimation, jamais le résultat du passé", async () => {
    const b = await seul("Est-ce que je serai dans le rouge en février ?");
    expect(b.titre).toBe("Résultat d'une période à venir");
    expect(b.portee).toContain("février 2027");
    expect(b.certitude).not.toBe("sure");
  });
  it("cet été, au futur et au passé", async () => {
    expect((await seul("Est-ce que je serai bénéficiaire cet été ?")).portee).toContain("2027");
    expect((await seul("Combien de clients cet été ?")).portee).toContain("2026");
  });
});

describe("la conversation garde le sujet", () => {
  it("deux mois, puis « donc c'est mieux ? » : l'un face à l'autre", async () => {
    const b = await seul("CA de novembre", "et octobre ?", "donc c'est mieux ?");
    expect(plat(b.texte)).toContain("par rapport à novembre 2026");
  });
  it("l'année, l'an dernier, puis « c'est mieux ? »", async () => {
    const b = await seul("CA de cette année", "et l'an dernier ?", "c'est mieux ?");
    expect(b.portee).toContain("2026");
    expect(plat(b.texte)).toContain("par rapport à l'année 2025");
  });
  it("midi et soir, puis « lequel progresse ? »", async () => {
    const b = await seul("Le CA du midi et du soir en novembre", "lequel progresse ?");
    expect(plat(b.texte)).toMatch(
      /Évolution : le midi, .+ par rapport à octobre 2026 ; le soir, .+ par rapport à octobre 2026/,
    );
  });
  it("les ventes d'une date, puis « et du 31 ? » : même mois, même année", async () => {
    const b = await seul("Les ventes du 24 décembre 2025", "et du 31 ?");
    expect(b.portee).toContain("31 décembre 2025");
  });
  it("le moins vendu, puis un autre mois : toujours le moins vendu", async () =>
    expect((await seul("Quel plat marche le moins ?", "et en novembre ?")).titre).toBe("Produits les moins vendus"));
  it("chez qui j'achète le plus, puis combien par mois : les achats", async () =>
    expect((await dire("Chez qui j'achète le plus ?", "combien par mois ?")).sujet).toBe("achats"));
  it("70 % de marge, puis « et avec 75 ? »", () => {
    const q = "je veux 70 % de marge sur un plat qui coute 4 euros";
    expect(memeCalcul(q, "et avec 75")).toBe(memeCalcul(q, "et avec 75 %"));
    expect(memeCalcul(q, "et avec 75")).not.toBeNull();
  });
});

describe("l'équipe", () => {
  it("qui est le chef de cuisine", async () =>
    expect((await dire("Qui est le chef de cuisine ?")).texte).toMatch(/^Camille Fictif \(Chef de cuisine\)/));
  it("un poste absent est dit", async () => expect((await dire("Qui est mon plongeur ?")).certitude).toBe("absente"));
  it("serveur ce soir : la salle, et non tout le monde", async () =>
    expect((await dire("Qui est serveur le 26 décembre ?")).texte).toContain("salle"));
  it("le plus et le moins de congés à prendre", async () => {
    expect((await dire("Qui a le plus de congés à prendre ?")).texte).toMatch(/^Le plus : /);
    expect((await dire("Qui a le moins de congés à prendre ?")).texte).toMatch(/^Le moins : /);
  });
});

describe("chaque question reçoit sa réponse, sa règle ou sa limite", () => {
  it.each([
    ["Ça fait combien de temps que Lou travaille ici ?", "Ancienneté"],
    ["Combien de salariés sont partis cette année ?", "Départs de l'équipe"],
    ["Un salarié a perdu son badge", "Un badge perdu"],
    ["Un apprenti peut travailler jusqu'à quelle heure ?", "Travail d'un apprenti le soir"],
    ["Mes fournisseurs livrent quel jour ?", "Jours de livraison"],
    ["Quels jours livre la crèmerie ?", "Jours de livraison"],
    ["Ventes de l'après-midi", "Ventes de 14 h à 18 h"],
    ["Est-ce que ça vaut le coup d'ouvrir l'après-midi ?", "Ventes de 14 h à 18 h"],
    ["Quand part le dernier client ?", "Départ du dernier client"],
    ["Table de 8 ce soir, c'est possible ?", "Table disponible"],
    ["Est-ce que je dois augmenter le prix du café ?", "Prix de vente : café"],
    ["Je dois racheter de l'huile ?", "Stock : huile"],
    ["Combien de kilos de farine j'ai achetés ?", "Achats « farine »"],
    ["Est-ce que le beurre est plus cher qu'avant ?", "Prix : beurre"],
  ])("%s → %s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it("les tables ne sont pas des couverts : c'est dit", async () => {
    const b = await dire("Combien de tables on fait le soir ?");
    expect(b.sujet).toBe("couverts");
    expect(b.texte).toContain("tables");
    expect(b.certitude).toBe("partielle");
  });
  it("les réservations non venues", async () =>
    expect((await dire("Qui n'est pas venu hier parmi les réservations ?")).texte).toContain("non venue"));
  it("un panier moyen en livraison ne parle pas des fournisseurs", async () => {
    const r = await poserA(B, "Mon panier moyen en livraison");
    expect(r.map((x) => x.sujet)).toEqual(["couverts"]);
  });
});

/** IA.LTAIR : questions neuves du tour 73 (C15-705 à 723). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { servicesDesJours } from "@/lib/ialtair/services-des-jours";
import type { Permission } from "@/lib/auth/permissions";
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
      rowHash: `tour73-${nom}-${n}`,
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
  A = await makeTenant("Tour73");
  B = await makeTenant("Tour73b");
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
  for (const [firstName, weeklyHours, team] of [
    ["Lou", "24", "Salle"],
    ["Yanis", "35", "Cuisine"],
    ["Camille", "39", "Cuisine"],
  ] as const)
    equipe.push(
      (
        await createEmployee(B.ctx, {
          establishmentId: est,
          team,
          firstName,
          birthName: "Fictif",
          contract: { kind: "cdi", startDate: "2025-11-03", position: team, weeklyHours, hourlyRateGross: "13" },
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
  const [frigo] = await db
    .insert(schema.equipment)
    .values({
      organizationId: B.org.id,
      establishmentId: est,
      name: "Congélateur",
      kind: "congelateur",
      tempMin: "-30",
      tempMax: "-18",
      createdBy: B.userId,
    })
    .returning({ id: schema.equipment.id });
  await db.insert(schema.temperatureReadings).values({
    organizationId: B.org.id,
    establishmentId: est,
    equipmentId: frigo!.id,
    readAt: new Date("2026-12-23T17:00:00Z"),
    temperature: "-20",
    tempMin: "-30",
    tempMax: "-18",
    conform: true,
    recordedBy: B.userId,
  });
});
afterAll(async () => {
  await pool.end();
});

describe("les couverts du midi et du soir", () => {
  it.each([
    "Est-ce que je fais plus de couverts le midi ou le soir ?",
    "Combien de couverts par service ?",
    "Combien de clients le midi et combien le soir ?",
  ])("%s", async (question) => {
    const b = await seul(question);
    expect(b.titre).toBe("Le midi, le soir");
    expect(plat(b.texte)).toContain("Le soir fait plus : 5 couverts en moyenne, contre 4 couverts le midi");
  });
  it("la question suivante passe des euros aux couverts", async () => {
    const b = await seul("Est-ce que je fais plus de chiffre le midi ou le soir ?", "et en nombre de couverts ?");
    expect(b.sujet).toBe("couverts");
    expect(b.titre).toBe("Le midi, le soir");
  });
  it("un jour ou une semaine précise n'est pas remplacé par huit semaines", () => {
    expect(servicesDesJours("couverts hier midi et hier soir", false)).toBeNull();
    expect(servicesDesJours("couverts du midi et du soir la semaine derniere", false)).toBeNull();
    expect(servicesDesJours("ca du midi et du soir", false)).toBeNull();
  });
});

describe("la hausse d'un prix d'achat", () => {
  it.each([
    ["Mon beurre a pris combien depuis septembre ?", "En hausse de 25 % depuis l'achat du 08/09/2026"],
    ["De combien le beurre a augmenté en 6 mois ?", "En hausse de 25 % depuis l'achat du 08/09/2026"],
    ["De combien le beurre a augmenté cette année ?", "En hausse de 42,86 % depuis l'achat du 10/06/2026"],
    ["Est-ce que le prix du beurre a augmenté ?", "Prix inchangé depuis l'achat du 01/12/2026"],
  ])("%s", async (question, attendu) => expect(plat((await dire(question)).texte)).toContain(attendu));
  it("« et la farine ? » garde la même date de départ", async () =>
    expect((await dire("Mon beurre a pris combien depuis septembre ?", "et la farine ?")).texte).toContain(
      "Prix inchangé depuis l'achat du 08/09/2026",
    ));
});

describe("l'équipe", () => {
  it.each([
    ["Qui a pris le plus de congés cette année ?", "Le plus : Lou Fictif, 2 j de congé payé."],
    [
      "Qui n'a pas pris de congés cette année ?",
      "1 personne n'a aucun congé payé noté sur cette période : Camille Fictif.",
    ],
    ["Combien de salariés à temps partiel ?", "1 personne à temps partiel"],
    ["Effectif de l'équipe", "3 personnes dans votre équipe"],
  ])("%s", async (question, attendu) => expect((await dire(question)).texte).toContain(attendu));
  it("le motif des absences reste réservé aux comptes qui en ont le droit", async () => {
    const permissions = new Set<Permission>(["dashboard.view", "team.view"]);
    const r = await repondre(
      { ...B.ctx, role: "staff", permissions },
      "Qui a pris le plus de congés ?",
      vue,
      null,
      new Date("2026-12-24T11:00:00Z"),
    );
    expect(r.blocs[0]!.certitude).toBe("absente");
    expect(JSON.stringify(r.blocs)).not.toContain("Lou");
  });
  it("« combien j'ai payé Lou » : le salaire d'une personne n'est jamais donné", async () =>
    expect((await dire("Combien j'ai payé Lou en novembre ?")).titre).toBe("Salaire d'une personne"));
  it.each([
    "On était combien en cuisine samedi dernier ?",
    "Qui a ouvert ce matin ?",
    "Qui commence en premier demain ?",
  ])("%s", async (question) => expect((await dire(question)).titre).toBe("Qui travaille"));
});

describe("autres tournures", () => {
  it("la température d'un appareil, hier soir", async () => {
    const b = await dire("Le congélateur était à combien hier soir ?");
    expect(b.sujet).toBe("haccp");
    expect(b.texte).toContain("Congélateur : -20,0 °C, un seul relevé sur cette période. C'est dans les limites.");
  });
  it("un plat à mettre en avant demain se choisit sur les ventes récentes", async () => {
    const b = await dire("Quel dessert mettre en avant demain ?");
    expect(b.titre).toBe("Rentabilité des plats : desserts");
    expect(b.portee).toContain("2026");
    expect(b.portee).not.toContain("25 décembre");
  });
  it("« de qui ? » donne les fournisseurs, sauf si la réponse nomme déjà le sien", async () => {
    expect((await dire("Combien de factures j'ai reçues ce mois-ci ?", "de qui ?")).texte).toContain("Crèmerie Essai");
    expect((await dire("Ma plus grosse facture ce mois-ci ?", "de qui ?")).titre).toBe("Factures d'achat");
  });
  it("« c'était quand ? » redonne la date", async () =>
    expect((await dire("Quelle est ma meilleure journée de l'année ?", "c'était quand ?")).titre).toBe(
      "Meilleures journées",
    ));
  it("« ça fait combien par jour ? » garde le produit", async () =>
    expect(
      (await dire("Combien j'ai vendu de cafés la semaine dernière ?", "ça fait combien par jour ?")).texte,
    ).toContain("par jour ouvert"));
  it.each([
    ["Compare mes deux derniers mois", "octobre 2026"],
    ["Donne-moi trois idées pour vendre plus le lundi", "Trois pistes"],
  ])("%s", async (question, attendu) => expect((await dire(question)).texte).toContain(attendu));
  it("une masse salariale trop haute : les pistes, et non le réglage d'une limite", async () =>
    expect((await dire("Ma masse salariale est trop haute, je fais quoi ?")).sujet).toBe("rentabilite"));
});

describe("restes de la relecture du tour 72", () => {
  it("« plat du soir » est un produit des ventes, et non le service (CA15-127)", async () => {
    const b = await seul("Plat du soir vendu combien de fois le week-end ?");
    expect(b.titre).toBe("Ventes : plat du soir, le week-end");
    expect(plat(b.texte)).toContain("En tout : 8 vendus");
    expect((await seul("Ventes du soir en novembre")).titre).toBe("Ventes : le soir");
  });
  it.each([
    ["Puis-je payer 1500 € en liquide à un fournisseur ?", "Non"],
    ["Je peux payer 1 500 euros en espèces mon fournisseur ?", "Non"],
    ["Je peux payer 800 euros en espèces mon fournisseur ?", "Oui"],
    ["Je peux payer 1000 € en espèces mon fournisseur ?", "Oui"],
    ["Je peux payer en espèces mon fournisseur ?", "Oui"],
  ])("%s %s (CA15-128)", async (question, debut) => {
    const b = await dire(question);
    expect(b.titre).toBe("Payer un fournisseur en espèces");
    expect(b.texte.startsWith(debut)).toBe(true);
  });
});

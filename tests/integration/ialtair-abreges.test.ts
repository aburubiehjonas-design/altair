/** IA.LTAIR : une période abrégée est lue, un mot inconnu est dit, et une question ne reçoit pas la réponse d'une autre. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer } from "@/lib/services/reservations/customers";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const poser = async (q: string, avant: Parameters<typeof repondre>[3] = null, ctx = A.ctx) => {
  const r = await repondre(ctx, q, vue, avant, NOW);
  const b = r.blocs[0]!;
  return { ...b, texte: plat(b.texte), n: r.blocs.length, contexte: r.contexte };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Abrégés");
  B = await makeTenant("Voisin");
  await createEstablishment(B.ctx, {
    companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
    name: "Chez le voisin",
  });
  const o = A.ctx.organizationId;
  const companyId = (await createCompany(A.ctx, { legalName: "Abrégés SAS" })).id;
  const est = (await createEstablishment(A.ctx, { companyId, name: "Café Abrégé" })).id;
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: o,
      establishmentId: est,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "abreges",
      rowCount: 1,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2025-11-08",
      periodTo: "2026-12-23",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  // Un seul jour de vente par période : un montant différent dit laquelle a été lue.
  await db.insert(schema.salesEntries).values(
    (
      [
        ["2025-11-08", "1100.00"],
        ["2025-12-05", "1200.00"],
        ["2026-11-10", "2100.00"],
        ["2026-11-25", "2500.00"],
        ["2026-12-19", "3100.00"],
        ["2026-12-23", "3300.00"],
      ] as const
    ).map(([businessDate, amount]) => ({
      organizationId: o,
      establishmentId: est,
      batchId: batch!.id,
      businessDate,
      ticketRef: `T${businessDate}`,
      formatVersion: 2,
      product: "Plat du jour",
      category: "Cuisine",
      quantity: "10",
      amountHt: amount,
      vatRate: "0.1000",
      vatAmount: "0.00",
      amountTtc: amount,
      covers: 50,
      rowHash: `abreges-${businessDate}`,
    })),
  );
  await db.insert(schema.reservations).values({
    organizationId: o,
    establishmentId: est,
    day: "2026-12-30",
    time: "20:00",
    startsAt: new Date("2026-12-30T20:00:00+01:00"),
    endsAt: new Date("2026-12-30T22:00:00+01:00"),
    covers: 5,
    name: "Fournier",
    status: "confirmee",
    createdBy: A.ctx.userId,
  } as never);
  for (const lastName of ["Fournier", "Petit"]) await createCustomer(A.ctx, { lastName } as never);
  const [compte] = await db
    .insert(schema.bankAccounts)
    .values({
      organizationId: o,
      establishmentId: est,
      name: "Compte courant",
      openingBalance: "1000",
      openingDate: "2026-12-01",
      createdBy: A.ctx.userId,
    })
    .returning({ id: schema.bankAccounts.id });
  await db.insert(schema.bankTransactions).values(
    (
      [
        ["2026-12-22", "REMISE CARTE", "400.50"],
        ["2026-12-23", "VIR CLIENT", "250.00"],
        ["2026-12-23", "PRLV ENERGIE", "-90.00"],
      ] as const
    ).map(([bookingDate, label, amount], i) => ({
      organizationId: o,
      establishmentId: est,
      accountId: compte!.id,
      bookingDate,
      label,
      amount,
      rowHash: `abreges-${i}`,
    })),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("période abrégée", () => {
  it.each([
    ["CA nov", "4 600,00 € HT"],
    ["CA nov 2025", "1 100,00 € HT"],
    ["CA 2025-11", "1 100,00 € HT"],
    ["CA 11/2025", "1 100,00 € HT"],
    ["CA novembre 25", "1 100,00 € HT"],
    ["CA S48", "2 500,00 € HT"],
    ["CA weekend dernier", "3 100,00 € HT"],
    ["CA J-1", "3 300,00 € HT"],
  ])("%s", async (q, montant) => {
    const b = await poser(q);
    expect(b.texte.startsWith(montant)).toBe(true);
    expect(b.texte).not.toContain("pas compris");
  });
});

describe("ce qui n'est pas compris est dit", () => {
  it("cite le mot, et la réponse ne se dit plus sûre", async () => {
    const b = await poser("CA hier zblorg");
    expect(b.texte).toContain("3 300,00 € HT");
    expect(b.texte).toContain("je n'ai pas compris « zblorg »");
    expect(b.certitude).toBe("partielle");
  });
  it.each(["CA terrasse", "CA comptoir"])("%s : ce lieu ne s'isole pas", async (q) =>
    expect((await poser(q)).texte).toMatch(/ne (?:peux|sais) pas isoler « (?:terrasse|comptoir) »/),
  );
});

describe("une question, sa réponse", () => {
  it.each([
    ["réservation de Dupont", "reservations", "Aucune réservation au nom de « Dupont » dans les 90 jours à venir."],
    ["réservation de Fournier", "reservations", "1 réservation pour 5 couverts."],
    ["combien de clients dans mon fichier", "clients", "2 fiches clients dans votre fichier."],
    ["combien de fiches clients", "clients", "2 fiches clients dans votre fichier."],
    ["virements reçus hier", "tresorerie", "250,00 € reçus en banque."],
    ["prélèvements de décembre", "tresorerie", "90,00 € sortis de la banque."],
    ["mouvements bancaires de décembre", "tresorerie", "650,50 € reçus et 90,00 € sortis de la banque."],
    ["virements reçus en octobre", "tresorerie", "Aucune opération bancaire n'est connue sur cette période."],
    ["ça va ?", "politesse", "Bonjour. Que voulez-vous savoir sur votre restaurant ?"],
    ["qui est en congé", "absences", "Aucune absence notée le 24/12/2026."],
  ])("%s", async (q, sujet, texte) => {
    const b = await poser(q);
    expect([b.sujet, b.texte, b.n]).toEqual([sujet, texte, 1]);
  });
  it("« et sans les livraisons ? » après un CA parle toujours des ventes", async () => {
    const b = await poser("et sans les livraisons ?", (await poser("CA de novembre")).contexte);
    expect(b.sujet).toBe("ca");
    expect(b.texte).toContain("je ne sais pas isoler « livraison »");
  });
  it.each([
    ["mutuelle de l'équipe", "Mutuelle"],
    ["groupe de 20 personnes", "Place pour un groupe"],
    ["qui es-tu", "Ce que je sais faire"],
    ["quels papiers sont périmés", "Documents à renouveler"],
    ["combien d'extras ce mois-ci", "Effectif"],
  ])("%s", async (q, titre) => {
    const b = await poser(q);
    expect([b.titre, b.n]).toEqual([titre, 1]);
  });
});

it("ne lit rien d'une autre organisation", async () => {
  expect((await poser("combien de fiches clients", null, B.ctx)).texte).toBe("Votre fichier clients est vide.");
  expect((await poser("virements reçus hier", null, B.ctx)).texte).not.toContain("250");
  expect((await poser("réservation de Fournier", null, B.ctx)).texte).not.toContain("1 réservation");
});

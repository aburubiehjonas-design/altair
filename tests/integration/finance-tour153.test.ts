/** Audit 360°, chantier 19, tour 153 : suites sur la TVA, trésorerie face aux factures, charges (C19-398 à C19-403). */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { Money, formatEUR } from "@/lib/finance";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

// Données fictives uniquement ; Pennylane simulé.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
let T: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return { ...r.blocs[0]!, texte: plat(r.blocs[0]!.texte), contexte: r.contexte };
};

beforeAll(async () => {
  vi.stubEnv("ALTAIR_PENNYLANE_TRANSPORT", "mock");
  await resetTestDatabase();
  T = await makeTenant("Tour153");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour153 SAS" })).id;
  const establishmentId = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  await savePennylaneToken(T.ctx, establishmentId, "pl_test_0123456789abcdefWXYZ");
  const R = schema.pennylaneRecords;
  await db.delete(R).where(and(eq(R.establishmentId, establishmentId), eq(R.kind, "supplier_invoice")));
  const facture = (id: string, montant: string, payDecision: string | null = null) => ({
    organizationId: T.org.id,
    establishmentId,
    kind: "supplier_invoice" as const,
    externalId: id,
    thirdParty: `Fournisseur ${id}`,
    number: id,
    date: "2026-12-10",
    dueDate: "2027-01-10",
    paymentStatus: "unpaid",
    amount: montant,
    remaining: montant,
    payDecision,
    raw: {},
  });
  await db.insert(R).values([facture("a1", "100"), facture("a2", "250.50"), facture("a3", "40", "hold")]);
  for (const [category, amountHt] of [
    ["rent", "2000.00"],
    ["insurance", "150.00"],
    ["energy", "600.00"],
  ] as const)
    await createExpense(T.ctx, {
      establishmentId,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-20",
      dataStatus: "real_unvalidated",
      category,
      label: category,
      amountHt,
      vatRate: "0",
    });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await pool.end();
});

describe("Le solde après les factures (C19-400)", () => {
  it.each([
    [["Combien il me reste si je paie toutes mes factures ?"]],
    [["Combien j'ai en banque ?", "Et si je paie toutes mes factures ?"]],
  ])("%j", async (questions) => {
    const r = await poser(...questions);
    const solde = Money.of(r.chiffres![0]!.figure.value!);
    expect(r.sujet).toBe("tresorerie");
    expect(r.texte).toContain(
      plat(`Il resterait ${formatEUR(solde.sub(Money.of("350.50")))} après avoir payé 350,50 € TTC pour 2 factures.`),
    );
    expect(r.aSavoir?.map(plat).join(" ")).toContain("1 facture en attente (40,00 € TTC)");
    expect(r.certitude).toBe("partielle");
  });
});

describe("Charges (C19-399, C19-402)", () => {
  it("une charge en moins va au bénéfice, et ce n'est pas un prix de la carte", async () => {
    const r = await poser("Si je baisse mon loyer de 500 €");
    expect(plat(r.titre)).toBe("Économiser 500,00 € par mois");
    expect(r.texte).toContain("500,00 € de bénéfice avant impôt en plus par mois, soit 6 000,00 € sur un an.");
    expect(r.texte).not.toContain("tenir compte");
  });
  it("les plus petites d'abord, aussi en suite", async () => {
    expect((await poser("Mes plus petites charges")).texte).toMatch(/La plus petite : assurances?, 150,00 €/);
    const r = await poser("Mes charges", "Et les 2 plus petites ?");
    expect(r.texte).toMatch(/Dans l'ordre : Assurances? \(150,00 €\) et .*nergie.*\(600,00 €\)/);
    expect((await poser("Mes plus grosses charges")).texte).toMatch(/La plus grosse : loyer/);
  });
});

describe("Suites (C19-398, C19-401, C19-403)", () => {
  it("la TVA garde son trimestre après la date", async () => {
    const r = await poser("TVA du trimestre", "Je la paie quand ?");
    expect(r.contexte?.periodeAvant).toBeTruthy();
    const total = await poser("TVA du trimestre", "Je la paie quand ?", "Combien ?");
    expect(total.contexte?.periode).toContain("trimestre");
  });
  it("masse salariale, puis « combien il faudrait » : le repère du métier", async () => {
    expect((await poser("Masse salariale", "Combien il faudrait ?")).titre).toBe("La part habituelle des salaires");
  });
  it("un impôt, puis sa date", async () => {
    expect((await poser("Combien de CFE je dois payer ?", "Je la paie quand ?")).texte).toContain("15/12/2027");
    expect((await poser("C'est quoi la taxe foncière ?", "C'est quand ?")).titre).toBe("Date de la taxe foncière");
  });
});

/**
 * Audit 360°, chantier 19, tours 133 à 135 : factures Pennylane au reste inconnu dites dans la prévision de trésorerie et la
 * page Pennylane, suites de questions d'argent (C19-366 à C19-371).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cashPosition } from "@/lib/services/finance/cash-position";
import { pennylaneOverview } from "@/lib/services/finance/pennylane-apercu";
import { createExpense } from "@/lib/services/finance/expenses";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement ; Pennylane simulé.
const TODAY = "2026-11-30";
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
let T: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const poser = async (q: string, avant: Contexte | null = null) => {
  const r = await repondre(T.ctx, q, vue, avant, new Date(`${TODAY}T11:00:00Z`));
  return { ...r.blocs[0]!, texte: plat(r.blocs[0]!.texte), contexte: r.contexte };
};

beforeAll(async () => {
  vi.stubEnv("ALTAIR_PENNYLANE_TRANSPORT", "mock");
  await resetTestDatabase();
  T = await makeTenant("Tour134");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour134 SAS" })).id;
  est = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  await savePennylaneToken(T.ctx, est, "pl_test_0123456789abcdefWXYZ");
  const R = schema.pennylaneRecords;
  await db.delete(R).where(and(eq(R.establishmentId, est), inArray(R.kind, ["supplier_invoice", "customer_invoice"])));
  const base = {
    organizationId: T.org.id,
    establishmentId: est,
    date: "2026-11-20",
    dueDate: "2026-12-10",
    raw: {},
  };
  await db.insert(R).values([
    {
      ...base,
      kind: "supplier_invoice",
      externalId: "f1",
      thirdParty: "Un",
      number: "1",
      paymentStatus: "unpaid",
      amount: "100",
      remaining: "100",
    },
    {
      ...base,
      kind: "supplier_invoice",
      externalId: "f2",
      thirdParty: "Deux",
      number: "2",
      paymentStatus: "unpaid",
      amount: null,
      remaining: null,
    },
    {
      ...base,
      kind: "supplier_invoice",
      externalId: "f3",
      thirdParty: "Trois",
      number: "3",
      paymentStatus: "partial",
      amount: "60",
      remaining: null,
    },
    {
      ...base,
      kind: "customer_invoice",
      externalId: "c1",
      thirdParty: "Client A",
      number: "A",
      paymentStatus: "unpaid",
      amount: "500",
      remaining: "500",
    },
    {
      ...base,
      kind: "customer_invoice",
      externalId: "c2",
      thirdParty: "Client B",
      number: "B",
      paymentStatus: "partial",
      amount: "900",
      remaining: null,
    },
  ]);
  const lu = await importSalesFile(T.ctx, {
    establishmentId: est,
    fileName: "caisse.csv",
    content: [
      "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht;mode_paiement",
      "vente;2026-11-25;12:00;V1;Cuisine;110,00;10;100,00;CB",
      "vente;2026-11-18;12:00;V2;Cuisine;220,00;10;200,00;CB",
    ].join("\n"),
    today: TODAY,
  });
  expect(lu.ok).toBe(true);
  for (const [category, label, amountHt] of [
    ["energy", "Gaz", "50"],
    ["rent", "Loyer", "1000"],
  ] as const)
    await createExpense(T.ctx, {
      establishmentId: est,
      category,
      label,
      periodStart: "2026-08-01",
      periodEnd: "2026-08-31",
      amountHt,
      vatRate: "20",
      dataStatus: "real_unvalidated",
      recurrence: "monthly",
    });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await pool.end();
});

describe("Factures Pennylane au reste inconnu (C19-371)", () => {
  it("prévision de trésorerie : ni 0 € ni le montant entier d'un client en silence", async () => {
    const { figures: f } = await cashPosition(T.ctx, est, TODAY, 30);
    expect(f.receivables.value).toBe("500.00");
    expect(f.receivables.warnings.join(" ")).toContain("1 facture client au reste inconnu : non comptée");
    expect(f.payables.value).toBe("160.00");
    expect(f.payables.warnings.join(" ")).toContain("1 facture sans montant lu dans Pennylane : non comptée");
    expect(f.payables.warnings.join(" ")).toContain("1 facture payée en partie, reste inconnu : comptée en entier.");
    expect(f.end.warnings.join(" ")).toContain("1 facture client au reste inconnu");
  });
  it("page Pennylane : le total dit ce qui lui manque", async () => {
    const { figures: f } = await pennylaneOverview(T.ctx, est, TODAY);
    expect(f.customerDue).toMatchObject({
      value: "500.00",
      warnings: ["1 facture au reste inconnu : le total est plus élevé."],
    });
    expect(f.supplierDue).toMatchObject({
      value: "100.00",
      warnings: ["2 factures au reste inconnu : le total est plus élevé."],
    });
  });
});

describe("Suites de questions d'argent", () => {
  it("« et les 7 d'avant ? » : la même durée, juste avant (C19-367)", async () => {
    const a = await poser("ca des 7 derniers jours");
    expect(a.texte).toContain("100,00 € HT");
    expect((await poser("et les 7 d'avant", a.contexte)).texte).toContain("200,00 € HT");
    expect((await poser("et les 7 jours d'avant", a.contexte)).texte).toContain("200,00 € HT");
  });
  it("« pour quel total ? » après les factures : pas les ventes (C19-368)", async () => {
    const f = await poser("combien de factures j'ai reçues ce mois-ci");
    expect((await poser("pour quel total", f.contexte)).sujet).toBe("achats");
  });
  it("« et le loyer ? » après « par an » : encore sur un an (C19-369)", async () => {
    const g = await poser("combien coûte le gaz par an");
    const loyer = await poser("et le loyer", g.contexte);
    expect(loyer.portee).toBe(g.portee);
    expect(loyer.texte).toMatch(/3 000,00 € HT/);
  });
  it("un point de coût matière, et la carte un jour sans vente (C19-370)", async () => {
    expect((await poser("combien vaut un point de food cost")).titre).toBe("La valeur d'un point");
    expect((await poser("combien de cb hier")).texte).toBe("Je n'ai aucune vente sur cette période.");
  });
});

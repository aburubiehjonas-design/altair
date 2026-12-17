import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice, createSupplier } from "@/lib/services/purchasing/purchases";
import { createProduct } from "@/lib/services/purchasing/products";
import { importSalesFile } from "@/lib/services/finance/sales";
import { saveBudget } from "@/lib/services/finance/budget";
import { listRecommendations } from "@/lib/services/steering/recommendations";
import { runTool } from "@/lib/services/steering/assistant";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;
const TODAY = "2026-11-28"; // samedi
const line = (label: string, price: string) => ({
  label,
  category: "food" as const,
  quantity: "10",
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reco");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Reco SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Chez le voisin" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Marée" })).id;
  await createProduct(A.ctx, { name: "Saumon", unit: "kg", category: "food" });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "S1",
    invoiceDate: "2026-11-01",
    lines: [line("Saumon", "20.00")],
  });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "S2",
    invoiceDate: "2026-11-20",
    lines: [line("Saumon", "26.00")],
  }); // +30 %
  // Mardis : 27/10, 03/11, 10/11, 17/11 autour de 1 000 € HT, puis 700 € HT le 24/11 (−30 %).
  const rows = [
    ["2026-10-27", "1100,00"],
    ["2026-11-03", "990,00"],
    ["2026-11-10", "1210,00"],
    ["2026-11-17", "1100,00"],
    ["2026-11-24", "770,00"],
  ].map(([d, ttc], i) => `${d};T${i};Cuisine;${ttc};10;20`);
  await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes.csv",
    content: ["date;reference;categorie;montant_ttc;taux_tva;couverts", ...rows].join("\n"),
    today: TODAY,
  });
  await saveBudget(A.ctx, { establishmentId: est, month: "2026-11", revenueHt: "30000" });
});
afterAll(async () => {
  await pool.end();
});

describe("Recommandations (sans clé d'IA)", () => {
  it("hausse de prix, jour de ventes anormal et rythme de l'objectif, classés et chiffrés", async () => {
    const r = await listRecommendations(A.ctx, [est], TODAY);
    const ids = r.items.map((x) => x.id);
    const rise = r.items.find((x) => x.id.startsWith("achats.hausse."))!;
    expect(rise).toMatchObject({
      title: "Saumon : prix en hausse de 30 %",
      severity: "important",
      domain: "achats",
      href: expect.stringMatching(/^\/achats\/prix\//),
    });
    const drop = r.items.find((x) => x.id === `ventes.baisse.${est}.2026-11-24`)!;
    expect(drop).toMatchObject({
      title: "Le Bistrot : mardi 24/11/2026 en baisse de 30 %",
      severity: "conseil",
      confidence: "moyenne",
    });
    expect(drop.impact).toMatchObject({ value: "300.00", status: "estimated", unit: "EUR" });
    const pace = r.items.find((x) => x.id === `budget.rythme.${est}`)!;
    // Réalisé à date : 900 + 1 100 + 1 000 + 700 = 3 700 € HT ; reste 26 300 € sur 2 jours.
    expect(pace.severity).toBe("important");
    expect(pace.finding).toMatch(/Reste 26\s300,00\s€ HT sur 2 jour/);
    expect(pace.impact).toBeNull();
    // Gravité d'abord : les « importantes » avant les « conseils ».
    expect(ids.indexOf(pace.id)).toBeLessThan(ids.indexOf(drop.id));
    expect(r.analysed).toEqual(
      expect.arrayContaining(["Hausses de prix fournisseurs", "Ventes des 7 derniers jours", "Objectifs du mois"]),
    );
    expect(r.unavailable).toEqual([]);
  });

  it("droits : sources filtrées par rôle, établissement d'une autre organisation refusé", async () => {
    const staff = await listRecommendations({ ...A.ctx, role: "staff" }, [est], TODAY).catch((e) => e);
    if (staff instanceof Error) expect(staff).toBeInstanceOf(PermissionDeniedError);
    else
      expect(staff.items.filter((x: { domain: string }) => x.domain === "achats" || x.domain === "budget")).toEqual([]);
    await expect(listRecommendations({ ...A.ctx, role: "chef" }, [est], TODAY)).rejects.toThrow(PermissionDeniedError);
    await expect(listRecommendations(A.ctx, [estB], TODAY)).rejects.toThrow();
    expect((await listRecommendations(B.ctx, [estB], TODAY)).items).toEqual([]);
  });

  it("outils de l'assistant : recommandations et budget du mois", async () => {
    const reco = await runTool(A.ctx, "recommandations", { etablissement: est }, TODAY);
    expect(reco.isError).toBe(false);
    const r = JSON.parse(reco.text);
    expect(r.recommandations.some((x: { titre: string }) => x.titre === "Saumon : prix en hausse de 30 %")).toBe(true);
    expect(r.avertissement).toMatch(/pas des résultats comptables/);
    const b = JSON.parse((await runTool(A.ctx, "budget_du_mois", { etablissement: est, mois: "2026-11" }, TODAY)).text);
    expect(b).toMatchObject({ mois: "2026-11", mois_en_cours: true, jours_ecoules: 28 });
    expect(b.lignes[0]).toMatchObject({
      indicateur: "Chiffre d'affaires HT",
      objectif_du_mois: "30000.00",
      realise: "3700.00",
    });
    const none = JSON.parse(
      (await runTool(A.ctx, "budget_du_mois", { etablissement: est, mois: "2026-10" }, TODAY)).text,
    );
    expect(none).toMatchObject({ objectif_saisi: false });
    expect(none.note).toMatch(/Donnée manquante/);
    expect((await runTool(A.ctx, "budget_du_mois", { etablissement: est, mois: "2026-12" }, TODAY)).isError).toBe(true);
    expect(
      await runTool({ ...A.ctx, role: "chef" }, "budget_du_mois", { etablissement: est, mois: "2026-11" }, TODAY),
    ).toMatchObject({ isError: true });
    const carte = JSON.parse(
      (await runTool(A.ctx, "carte", { etablissement: est, du: "2026-11-01", au: "2026-11-28" }, TODAY)).text,
    );
    expect(carte.note).toMatch(/Donnée manquante/);
  });
});

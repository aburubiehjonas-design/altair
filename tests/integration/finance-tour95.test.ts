/** Finance, tour 95 (C19-296, C19-297, C19-299) : l'ouverture d'un restaurant n'est pas présentée comme une hausse. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { getPreBilan } from "@/lib/services/finance/pre-bilan";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { lireAnalyse } from "@/app/(app)/ventes/analyse/analyse-donnees";
import { profitPageData } from "@/app/(app)/finance/benefice/benefice-donnees";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

let nino: string;
let A: Awaited<ReturnType<typeof makeTenant>>;
const NOV26 = { from: "2026-11-01", to: "2026-11-30" };
const session = () => ({ ctx: A.ctx }) as unknown as Parameters<typeof lireAnalyse>[0];
const jours = (mois: string, de: number, a: number) =>
  Array.from({ length: a - de + 1 }, (_, i) => `${mois}-${String(de + i).padStart(2, "0")}`);

beforeAll(async () => {
  vi.setSystemTime(new Date("2026-12-24T11:00:00Z"));
  await resetTestDatabase();
  A = await makeTenant("Ouverture");
  const companyId = (await createCompany(A.ctx, { legalName: "Ouverture fictive SAS" })).id;
  nino = (await createEstablishment(A.ctx, { companyId, name: "Chez Nino" })).id;
  // Première vente le 16 novembre 2025.
  const dates = [
    ...jours("2025-11", 16, 30),
    ...jours("2025-12", 1, 31),
    ...jours("2026-10", 1, 31),
    ...jours("2026-11", 1, 30),
  ];
  const content = [
    "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht;mode_paiement",
    ...dates.map((j, i) => `vente;${j};12:00;T${i};Cuisine;110,00;10;100,00;CB`),
  ].join("\n");
  const lu = await importSalesFile(A.ctx, { establishmentId: nino, fileName: "v.csv", content, today: "2026-12-24" });
  expect(lu.ok).toBe(true);
  // Un petit loyer : sans aucune charge connue, le résultat est « Donnée manquante » et rien ne se compare (C19-352).
  await createExpense(A.ctx, {
    establishmentId: nino,
    category: "rent",
    label: "Loyer fictif",
    periodStart: "2025-11-01",
    periodEnd: "2026-11-30",
    amountHt: "3950",
    vatRate: "0",
    dataStatus: "provisional",
    recurrence: "none",
  } as Parameters<typeof createExpense>[1]);
});
afterAll(async () => {
  vi.useRealTimers();
  await pool.end();
});

describe("ouverture pendant la période comparée", () => {
  it("Ventes détaillées : dite face à l'an dernier, pas face au mois d'avant", async () => {
    const n1 = await lireAnalyse(session(), { e: nino, ...NOV26, cmp: "n1" });
    expect(n1.starts).toEqual([{ id: nino, from: "2025-11-16" }]);
    expect((await lireAnalyse(session(), { e: nino, ...NOV26, cmp: "prec" })).starts).toEqual([]);
    expect((await lireAnalyse(session(), { e: nino, ...NOV26, cmp: "aucune" })).starts).toEqual([]);
  });
  it("Pré-bilan : l'exercice précédent n'est pas complet ; le premier exercice n'a rien à comparer", async () => {
    expect((await getPreBilan(A.ctx, [nino], 2026, "2026-12-24")).prevStarts).toEqual([
      { id: nino, from: "2025-11-16" },
    ]);
    expect((await getPreBilan(A.ctx, [nino], 2025, "2026-12-24")).prevStarts).toEqual([]);
  });
  it("Bénéfice : aucune phrase ne vante l'ouverture, à un an ou sur la période précédente", async () => {
    const an = await profitPageData(session(), Promise.resolve({ e: nino, ...NOV26, cmp: "same_date" }));
    expect(an.starts).toHaveLength(1);
    const dec = { e: nino, from: "2025-12-01", to: "2025-12-31" };
    const avant = await profitPageData(session(), Promise.resolve({ ...dec, cmp: "previous" }));
    expect(avant.beforeStarts).toEqual([{ id: nino, from: "2025-11-16" }]);
    for (const d of [an, avant]) expect(d.explained.map((x) => x.text).join(" ")).not.toContain(" vs ");
    // Un mois entier de chaque côté : la comparaison se lit toujours.
    const oct = await profitPageData(session(), Promise.resolve({ e: nino, ...NOV26, cmp: "previous" }));
    expect(oct.beforeStarts).toEqual([]);
    expect(oct.explained.map((x) => x.text).join(" ")).toContain("période précédente");
  });
});

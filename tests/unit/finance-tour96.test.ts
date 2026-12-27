/** Finance, tour 96 : Ventes détaillées quand une partie des ventes n'a pas tous ses détails (C19-300 à C19-305). */
import { describe, expect, it } from "vitest";
import { computeSalesDetail, explainProfit, type DetailLineInput } from "@/lib/finance";

const nov = { from: "2026-11-01", to: "2026-11-30" };
const oct = { from: "2026-10-01", to: "2026-10-31" };
let n = 0;
const line = (over: Partial<DetailLineInput>): DetailLineInput => ({
  id: `l${++n}`,
  establishmentId: "E1",
  businessDate: "2026-11-02",
  ticketRef: "T1",
  amountHt: "100.00",
  vatRate: "0.1000",
  vatAmount: "10.00",
  amountTtc: "110.00",
  covers: null,
  paymentMethod: null,
  status: "real_unvalidated",
  batchId: "nouveau",
  formatVersion: 2,
  ...over,
});
const run = (lines: DetailLineInput[], previousLines: DetailLineInput[] | null = null) =>
  computeSalesDetail({
    period: nov,
    previousPeriod: previousLines ? oct : null,
    lines,
    previousLines,
    withServerDetail: true,
    lastSyncAt: null,
    isDemo: true,
  });
/** Lundi 2 novembre : fichier complet. Lundi 9 novembre : ancien fichier, un montant et rien d'autre. */
const complet = {
  soldTime: "12:30:00",
  product: "Burger",
  quantity: "1.000",
  serverName: "Julie",
  channel: "sur_place",
  discountTtc: "10.00",
  covers: 4,
} as const;
const ancien = line({ businessDate: "2026-11-09", ticketRef: "A1", batchId: "ancien", formatVersion: 1 });

describe("ventes en partie sans détail", () => {
  it("affluence : un jour sans heure ne tire pas la moyenne du créneau vers le bas", async () => {
    const d = await run([line(complet), ancien]);
    const midi = d.heatmap.cells.find((c) => c.weekday === 1 && c.hour === 12)!;
    expect(midi.averageHt.value).toBe("100.00");
    // La moyenne de la journée, elle, compte bien les deux lundis.
    expect(d.heatmap.byWeekday[0]!.averageHt.value).toBe("100.00");
    expect(d.heatmap.byWeekday[0]!.days.value).toBe("2");
  });
  it("dépense par couvert : les tickets sans couverts ne la gonflent plus, et leur nombre est dit", async () => {
    const d = await run([line(complet), ancien]);
    expect(d.kpis.averageCoverTtc.value).toBe("27.50"); // 110 ÷ 4, et non 220 ÷ 4
    expect(d.kpis.averageCoverTtc.warnings.join()).toContain("1 ticket sans couverts");
    expect((await run([line(complet)])).kpis.averageCoverTtc.warnings).toEqual([]);
    expect((await run([ancien])).kpis.averageCoverTtc.value).toBeNull();
  });
  it("présence d'un produit : un ticket aux produits inconnus ne compte pas contre lui", async () => {
    expect((await run([line(complet), ancien])).products.rows[0]!.attachRatePct.value).toBe("100.00");
  });
  it("taux de remise : sur les fichiers qui donnent la remise", async () => {
    const vieux = { ...ancien, serverName: "Julie" };
    // 10 ÷ (110 + 10) = 8,33 %, et non 10 ÷ 230 = 4,35 %.
    expect((await run([line(complet), vieux])).servers!.rows[0]!.discountRatePct.value).toBe("8.33");
  });
  it("comparaison : une période d'avant en partie sans produits est dite, et tous les produits disparus sont comptés", async () => {
    const avant = Array.from({ length: 23 }, (_, i) =>
      line({ ...complet, businessDate: "2026-10-05", ticketRef: `P${i}`, product: `Ancien ${i}` }),
    );
    const d = await run([line(complet)], [...avant, { ...ancien, businessDate: "2026-10-12" }]);
    expect(d.products.gone).toHaveLength(20);
    expect(d.products.goneCount).toBe(23);
    expect(d.products.previousCoverage!.warnings[0]).toContain("1 ligne sans produit");
    expect((await run([line(complet)], avant)).products.previousCoverage!.warnings).toEqual([]);
    expect((await run([line(complet)])).products.previousCoverage).toBeNull();
  });
});

it("Bénéfice : des jours tous au même montant n'ont ni meilleur ni moins bon", () => {
  const f = (value: string) => ({ value, warnings: [], sources: [] }) as never;
  const l = (v: string) =>
    ({
      revenueHt: f("100"),
      costOfGoods: f("0"),
      payroll: f("0"),
      profitBeforeTax: f(v),
      profitAfterTax: f(v),
    }) as never;
  const jour = (d: string, v: string) => ({ label: d, period: { from: d, to: d }, line: l(v), compare: null }) as never;
  const dit = (a: string, b: string) =>
    explainProfit({ total: l("100"), compare: null, rows: [jour("2026-11-01", a), jour("2026-11-02", b)] })
      .map((x) => x.text)
      .join(" ");
  expect(dit("85", "85")).not.toContain("Moins bon");
  expect(dit("85", "40")).toContain("Moins bon : 2026-11-02");
});

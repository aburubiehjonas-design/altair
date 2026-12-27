import { describe, expect, it } from "vitest";
import type { DetailVentes } from "@/app/(app)/ventes/analyse/analyse-donnees";
import { trierProduits } from "@/app/(app)/ventes/analyse/tri-produits";
import { computeSalesDetail } from "@/lib/finance";
import type { DetailLineInput } from "@/lib/finance/sales-detail";
import { comparedUntil } from "@/lib/reports/period";

/** Audit 360°, chantier 12, tour 112 : analyse des ventes (C12-198 à C12-201). Ventes fictives. */
const novembre = { from: "2026-11-01", to: "2026-11-30" },
  octobre = { from: "2026-10-01", to: "2026-10-31" };
let n = 0;
const vente = (x: Partial<DetailLineInput>): DetailLineInput => ({
  id: String(++n),
  establishmentId: "e1",
  businessDate: "2026-11-03",
  ticketRef: `T${n}`,
  amountHt: "100.00",
  amountTtc: "110.00",
  vatRate: "10",
  vatAmount: "10.00",
  paymentMethod: null,
  covers: null,
  status: "real_unvalidated",
  batchId: "b1",
  formatVersion: 2,
  ...x,
});
const analyser = (lines: DetailLineInput[], previousLines: DetailLineInput[] | null = null) =>
  computeSalesDetail({
    period: novembre,
    previousPeriod: previousLines && octobre,
    lines,
    previousLines,
    withServerDetail: true,
    lastSyncAt: null,
    isDemo: false,
  });

describe("Un service écrit de deux façons (C12-198)", () => {
  it("« Midi » et « MIDI » le même jour : un seul service, pour la moyenne et la rotation", async () => {
    const d = await analyser([
      vente({ service: "Midi", tableLabel: "4" }),
      vente({ service: "MIDI ", tableLabel: "4" }),
    ]);
    expect(d.services.rows).toHaveLength(1);
    expect(d.services.rows[0]!.days.value).toBe("1");
    expect(d.services.rows[0]!.averageHtPerDay.value).toBe("200.00");
    expect(d.tables.rows[0]!.rotation.value).toBe("2.00");
    expect(d.tables.rotation.value).toBe("2.00");
  });
});

describe("Ventes reçues en partie : la comparaison garde le même nombre de jours (C12-199)", () => {
  const mars = { from: "2027-03-01", to: "2027-03-31" },
    fevrier = { from: "2027-02-01", to: "2027-02-28" };
  it("dix jours de mars face à dix jours de février, et non sept", () => {
    expect(comparedUntil(fevrier, mars, "2027-03-10")).toEqual({ from: "2027-02-01", to: "2027-02-10" });
  });
  it("deux jours de mars : une période dans le bon sens", () => {
    expect(comparedUntil(fevrier, mars, "2027-03-02")).toEqual({ from: "2027-02-01", to: "2027-02-02" });
  });
  it("trente jours de mars : février entier, jamais au-delà", () => {
    expect(comparedUntil(fevrier, mars, "2027-03-30")).toEqual(fevrier);
  });
  it("deux périodes de même longueur : comme avant", () => {
    expect(
      comparedUntil({ from: "2026-11-02", to: "2026-11-08" }, { from: "2026-11-09", to: "2026-11-15" }, "2026-11-13"),
    ).toEqual({ from: "2026-11-02", to: "2026-11-06" });
  });
});

describe("Tri des produits par quantité (C12-200)", () => {
  const noms = (d: DetailVentes) => trierProduits(d.products.rows, "qte").map((r) => r.label);
  it("aucune quantité dans le fichier : l'ordre du chiffre d'affaires", async () => {
    const d = await analyser([
      vente({ product: "Plat", amountHt: "300.00" }),
      vente({ product: "Vin", amountHt: "200.00" }),
      vente({ product: "Café", amountHt: "50.00" }),
    ]);
    expect(noms(d)).toEqual(["Plat", "Vin", "Café"]);
  });
  it("quantité inconnue : après les autres, même celle d'un produit plus annulé que vendu", async () => {
    const d = await analyser([
      vente({ product: "Plat", amountHt: "300.00" }),
      vente({ product: "Vin", amountHt: "200.00", quantity: "2" }),
      vente({ product: "Bière", amountHt: "-5.00", amountTtc: "-5.50", quantity: "-1" }),
      vente({ product: "Café", amountHt: "50.00", quantity: "20" }),
    ]);
    expect(noms(d)).toEqual(["Café", "Vin", "Bière", "Plat"]);
  });
});

describe("Une valeur absente ou trop basse dit pourquoi (C12-201)", () => {
  const avant = (x: Partial<DetailLineInput>) => vente({ businessDate: "2026-10-05", ...x });
  it("quantité de la période de comparaison connue en partie, ou pas du tout", async () => {
    const d = await analyser(
      [vente({ product: "Plat", quantity: "1" })],
      [
        avant({ product: "Plat", quantity: "3" }),
        avant({ product: "Plat" }),
        avant({ product: "Soupe", quantity: "4" }),
        avant({ product: "Soupe" }),
        avant({ product: "Tarte" }),
        avant({}),
      ],
    );
    const plat = d.products.rows[0]!.previousQuantity;
    expect(plat).toMatchObject({ value: "3.000", reliability: "low" });
    expect(plat.warnings).toEqual(["1 ligne sans quantité : total sous-estimé."]);
    const [soupe, tarte] = ["Soupe", "Tarte"].map((l) => d.products.gone.find((g) => g.label === l)!.previousQuantity);
    expect(soupe).toMatchObject({ value: "4.000", reliability: "low" });
    expect(soupe!.warnings).toEqual(["1 ligne sans quantité : total sous-estimé."]);
    expect(tarte!.value).toBeNull();
    expect(tarte!.warnings[0]).toContain("« quantite »");
    // Une ligne d'octobre sur six sans produit : la fiabilité est celle d'octobre, pas celle de novembre.
    expect(d.products.rows[0]!.previousHt.reliability).toBe(d.products.previousCoverage!.reliability);
    expect(d.products.rows[0]!.previousHt.reliability).not.toBe("high");
  });
  it("vendu puis annulé : pas de prix moyen, et la raison", async () => {
    const d = await analyser([
      vente({ product: "Plat", quantity: "1" }),
      vente({ product: "Plat", quantity: "-1", amountHt: "-100.00", amountTtc: "-110.00" }),
    ]);
    const plat = d.products.rows[0]!;
    expect(plat.averagePriceTtc.value).toBeNull();
    expect(plat.averagePriceTtc.warnings).toHaveLength(1);
    expect(plat.sharePct.warnings[0]).toContain("total est nul");
  });
});

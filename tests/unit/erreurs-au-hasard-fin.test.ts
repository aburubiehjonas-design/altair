/** Dernière série d'endroits non vus par le tirage du tour 166. Données fictives, résultats calculés à la main. */
import { describe, expect, it } from "vitest";
import { quotesNumber } from "@/lib/bank/names";
import { computeSalesDetail, computeSalesMetrics, type DetailLineInput } from "@/lib/finance";
import { amountChange } from "@/lib/finance/compare";
import { grossQuantity } from "@/lib/finance/recipe-graph";
import { compareOffers } from "@/lib/finance/supplier-offers";
import { cuisson, tracabilite } from "@/lib/haccp/visite-blanche-produits";
import { virguleOubliee } from "@/lib/haccp/virgule-oubliee";
import { contentInName } from "@/lib/purchasing/written-content";
import { splitLeave } from "@/lib/team/leave-split";
import { detectPeriod } from "@/lib/team/payslip-split";
import { addDays } from "@/lib/team/planning";

const nov = { from: "2026-11-01", to: "2026-11-30" };
let n = 0;
const vente = (over: Partial<DetailLineInput>): DetailLineInput => ({
  id: `l${++n}`,
  establishmentId: "E1",
  businessDate: "2026-11-02",
  ticketRef: `T${n}`,
  amountHt: "100.00",
  vatRate: "0.1000",
  vatAmount: "10.00",
  amountTtc: "110.00",
  covers: null,
  paymentMethod: null,
  status: "real_unvalidated",
  batchId: "b",
  formatVersion: 2,
  ...over,
});

describe("chiffres", () => {
  const nul = { amountHt: "0.00", vatAmount: "0.00", amountTtc: "0.00" };
  it("tout offert, une ligne sur deux classée : 50 % couverts", () => {
    const c = computeSalesMetrics({
      period: nov,
      sales: [vente({ ...nul, category: "Plats" }), vente(nul)] as never,
      payments: [],
      lastSyncAt: null,
      isDemo: false,
    }).byCategory;
    expect(Number(c.coverage.value)).toBe(50);
  });
  it("ventes détaillées : aucun avis quand toutes les lignes ont leur information", async () => {
    const detail = async (lines: DetailLineInput[]) =>
      (await computeSalesDetail({ period: nov, lines, lastSyncAt: null, isDemo: false })).heatmap.coverage;
    const [tout, moitie] = [
      await detail([vente({ soldTime: "12:00:00" })]),
      await detail([vente({ soldTime: "12:00:00" }), vente({})]),
    ];
    expect([Number(tout.value), tout.warnings]).toEqual([100, []]);
    expect([Number(moitie.value), moitie.warnings]).toEqual([50, ["1 ligne sans heure : hors grille."]]);
  });
  it("évolution : 12,249 % s'arrondit à 12,2 %, pas à 12,3 %", () => {
    expect(amountChange("1122.49", "1000")).toBe("+12,2 %");
  });
  it("perte nulle : la quantité saisie est rendue telle quelle", () => {
    expect([grossQuantity("1.50", "0"), grossQuantity("1.50", null), grossQuantity("1.50", "25")]).toEqual([
      "1.50",
      "1.50",
      "2",
    ]);
  });
  it("offres : celles qu'on ne sait pas comparer passent après les autres", () => {
    const o = (id: string, contentUnit: string) => ({ id, priceHt: "3.00", contentQuantity: "1", contentUnit });
    const ids = compareOffers([o("litre", "L"), o("kilo", "kg"), o("autre", "cl")], "kg").rows.map((x) => x.offer.id);
    expect(ids).toEqual(["kilo", "litre", "autre"]);
  });
  it("numéro de facture : pas au milieu d'une date, ni avant ni après", () => {
    expect(["VIR 2026-12", "VIR 2026-12-15", "VIR 05-2026-12"].map((l) => quotesNumber(l, "2026-12"))).toEqual([
      true,
      false,
      false,
    ]);
    // Un tiret après une lettre n'est pas une date.
    expect(quotesNumber("FACT-2026-12", "2026-12")).toBe(true);
  });
  it("contenance dans le nom : un kilo juste ne change rien au prix", () => {
    expect([contentInName("Tomates 1 kg", "kg"), contentInName("Tomates 5 kg", "kg")]).toEqual([null, "5 kg"]);
  });
});

describe("hygiène", () => {
  it("« 35,0 » dans un frigo : la virgule est là, rien n'est proposé", () => {
    expect(virguleOubliee("35,0", "0", "4")).toBeNull();
  });
  const visite = (partie: typeof cuisson, i: object) => {
    const gaps: { id: string; title: string }[] = [];
    partie({
      i: { closureDeducted: 0, fryers: 0, coolingToEnd: 0, productTempsLate: 0, openedExpired: 0, ...i },
      q: "",
      gaps,
      fryer: "",
      check: (g: { id: string; title: string } | null) => void (g && gaps.push(g)),
    } as never);
    return gaps.map((g) => [g.id, g.title]);
  };
  it("un seul contrôle de température commencé et pas fini est déjà signalé", () => {
    const dit = (productTempsLate: number) =>
      visite(cuisson, { productTempsLate }).find(([id]) => id === "cuisson-produit")?.[1];
    expect([dit(0), dit(1)]).toEqual([undefined, "1 contrôle de température produit pas terminé"]);
  });
  it("étiquettes : jamais photographiées, ou depuis longtemps, chacune avec sa phrase", () => {
    const dit = (traceLastDays: number | null) =>
      visite(tracabilite, { traceLastDays }).find(([id]) => id === "tracabilite-etiquettes")?.[1];
    expect(dit(null)).toBe("Aucune étiquette de traçabilité enregistrée");
    expect(dit(31)).toMatch(/^Aucune étiquette photographiée depuis 31 jours/);
    expect(dit(8)).toMatch(/^Dernière étiquette photographiée il y a 8 jours/);
    expect(dit(7)).toBeUndefined();
  });
});

describe("équipe", () => {
  it("mois de paie : de 2000 à 2100, jamais au-delà", () => {
    expect(["Paie de 11/2100", "Paie de 11/2101", "Paie de 01/2000", "Paie de 13/2026"].map(detectPeriod)).toEqual([
      "2100-11",
      null,
      "2000-01",
      null,
    ]);
  });
  it("fractionnement : rien quand le congé principal a été pris en entier l'été", () => {
    // Jours ouvrables à partir du lundi 1er juin 2026 : dimanches exclus.
    const conges = (debut: string, ouvrables: number) => {
      const out: { date: string; kind: string; part: string }[] = [];
      for (let d = debut; out.length < ouvrables; d = addDays(d, 1))
        if (new Date(`${d}T12:00:00Z`).getUTCDay() !== 0) out.push({ date: d, kind: "conge_paye", part: "journee" });
      return out;
    };
    const jours = (ete: number) =>
      splitLeave({
        absences: [...conges("2026-06-01", ete), ...conges("2026-11-02", 6)] as never,
        adjustments: [],
        unit: "ouvrables",
        today: "2026-12-01",
      })?.extra ?? 0;
    // 24 jours au plus pour le congé principal : 18 l'été puis 6 l'hiver donnent 2 jours, 20 puis 4 en donnent 1.
    expect([jours(18), jours(20), jours(24), jours(26)]).toEqual([2, 1, 0, 0]);
  });
});

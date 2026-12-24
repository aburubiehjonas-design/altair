import { describe, expect, it } from "vitest";
import { receptionLineControl } from "@/lib/finance";

const s = (x: { toString(): string } | null) => (x === null ? null : x.toString());

describe("Contrôle de réception (FIN-PURCH-007)", () => {
  it("commandé 3, reçu 2, facturé 2 : manquant 1, aucune erreur de quantité", () => {
    const c = receptionLineControl({ ordered: "3", received: "2", invoiced: "2", tolerancePct: null });
    expect([s(c.receivedGap), s(c.receivedGapPct), s(c.invoicedGap), c.status]).toEqual(["-1", "-33.3", "0", "ecart"]);
    expect([s(c.creditSuggestions.manquant), s(c.creditSuggestions.erreurQuantite)]).toEqual(["1", "0"]);
  });
  it("facturé 3, reçu 2 : erreur de quantité 1, pas de manquant réclamé deux fois", () => {
    const c = receptionLineControl({ ordered: "3", received: "2", invoiced: "3", tolerancePct: null });
    expect([s(c.creditSuggestions.erreurQuantite), s(c.creditSuggestions.manquant), s(c.invoicedGapPct)]).toEqual([
      "1",
      "0",
      "50",
    ]);
  });
  it("tolérance 5 % : commandé 10, reçu 9,6 = conforme", () => {
    expect(receptionLineControl({ ordered: "10", received: "9.6", invoiced: "9.6", tolerancePct: "5" }).status).toBe(
      "ok",
    );
    expect(receptionLineControl({ ordered: "10", received: "9.4", invoiced: "9.4", tolerancePct: "5" }).status).toBe(
      "ecart",
    );
    // Tolérance nulle par défaut : tout écart est signalé.
    expect(receptionLineControl({ ordered: "10", received: "9.6", invoiced: "9.6", tolerancePct: null }).status).toBe(
      "ecart",
    );
    // Dépassement de facturation dans la tolérance : pas d'erreur de quantité proposée.
    expect(
      s(
        receptionLineControl({ ordered: "10", received: "10", invoiced: "10.2", tolerancePct: "5" }).creditSuggestions
          .erreurQuantite,
      ),
    ).toBe("0");
  });
  it("écart de réception dans la tolérance : ligne conforme, aucun manquant proposé", () => {
    const c = receptionLineControl({ ordered: "10", received: "9.9", invoiced: "9.9", tolerancePct: "5" });
    expect(c.status).toBe("ok");
    expect([s(c.creditSuggestions.manquant), s(c.creditSuggestions.erreurQuantite)]).toEqual(["0", "0"]);
    expect(
      s(
        receptionLineControl({ ordered: "10", received: "9.9", invoiced: null, tolerancePct: "5" }).creditSuggestions
          .manquant,
      ),
    ).toBe("0");
    // Hors tolérance : le manquant est proposé.
    expect(
      s(
        receptionLineControl({ ordered: "10", received: "9", invoiced: "9", tolerancePct: "5" }).creditSuggestions
          .manquant,
      ),
    ).toBe("1");
  });
  it("sans facture : facturé « Donnée manquante »", () => {
    const c = receptionLineControl({ ordered: "5", received: "5", invoiced: null, tolerancePct: null });
    expect(c.status).toBe("donnee_manquante");
    expect(c.invoicedGap).toBeNull();
    expect(s(c.creditSuggestions.manquant)).toBe("0");
  });
  it("reçu 0 et facturé > 0 : facturé non livré", () => {
    const c = receptionLineControl({ ordered: "4", received: "0", invoiced: "4", tolerancePct: "10" });
    expect(c.invoicedNotDelivered).toBe(true);
    expect(c.invoicedGapPct).toBeNull();
    expect(c.status).toBe("ecart");
    expect([s(c.creditSuggestions.erreurQuantite), s(c.creditSuggestions.manquant)]).toEqual(["4", "0"]);
  });
  it("reste arrivé avec un reliquat : la facture unique est juste (C03-136)", () => {
    const base = { ordered: "10", received: "8", invoiced: "10", tolerancePct: null };
    expect(s(receptionLineControl(base).creditSuggestions.erreurQuantite)).toBe("2");
    const c = receptionLineControl({ ...base, receivedLater: "2" });
    expect([c.invoicedOutside, s(c.creditSuggestions.erreurQuantite)]).toEqual([false, "0"]);
  });
});

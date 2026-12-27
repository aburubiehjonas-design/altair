import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BillingBanner } from "@/components/shell/billing-banner";

describe("bandeau de fin de période gratuite (C08-181)", () => {
  it("donne le dernier jour gratuit, comme la page Abonnement", () => {
    // Minuit à Paris le 16 janvier : « gratuit jusqu'au 15 janvier compris ».
    const until = new Date("2027-01-15T23:00:00Z");
    const html = renderToStaticMarkup(
      createElement(BillingBanner, {
        state: { kind: "gratuit", until, daysLeft: 20 },
        now: new Date("2026-12-27T09:00:00Z"),
      }),
    );
    expect(html).toContain("se termine le 15 janvier");
  });

  it("la veille et le dernier jour se disent « demain » et « aujourd'hui » (C08-240)", () => {
    const until = new Date("2027-01-15T23:00:00Z");
    const said = (now: string) =>
      renderToStaticMarkup(
        createElement(BillingBanner, { state: { kind: "gratuit", until, daysLeft: 1 }, now: new Date(now) }),
      );
    // 23 h 30 à Paris la veille, puis 0 h 30 et 23 h 30 le dernier jour.
    expect(said("2027-01-14T22:30:00Z")).toContain("se termine demain.");
    expect(said("2027-01-14T23:30:00Z")).toContain("se termine aujourd&#x27;hui.");
    expect(said("2027-01-15T22:30:00Z")).toContain("se termine aujourd&#x27;hui.");
    expect(said("2027-01-13T12:00:00Z")).toContain("se termine le 15 janvier.");
  });

  it("facture à régler : la date de fermeture ne change pas", () => {
    const until = new Date("2027-01-15T23:00:00Z");
    const html = renderToStaticMarkup(
      createElement(BillingBanner, { state: { kind: "impaye", why: "facture", until, daysLeft: 20 } }),
    );
    expect(html).toContain("avant le 16 janvier");
  });
});

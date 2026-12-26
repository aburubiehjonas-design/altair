import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BillingBanner } from "@/components/shell/billing-banner";

describe("bandeau de fin de période gratuite (C08-181)", () => {
  it("donne le dernier jour gratuit, comme la page Abonnement", () => {
    // Minuit à Paris le 16 janvier : « gratuit jusqu'au 15 janvier compris ».
    const until = new Date("2027-01-15T23:00:00Z");
    const html = renderToStaticMarkup(
      createElement(BillingBanner, { state: { kind: "gratuit", until, daysLeft: 20 } }),
    );
    expect(html).toContain("se termine le 15 janvier");
  });

  it("facture à régler : la date de fermeture ne change pas", () => {
    const until = new Date("2027-01-15T23:00:00Z");
    const html = renderToStaticMarkup(
      createElement(BillingBanner, { state: { kind: "impaye", why: "facture", until, daysLeft: 20 } }),
    );
    expect(html).toContain("avant le 16 janvier");
  });
});

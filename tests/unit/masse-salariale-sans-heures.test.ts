import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PayrollTrackingView, type TrackingData } from "@/components/finance/payroll-tracking-view";

const fig = (key: string, value: string | null) => ({
  key,
  label: key,
  value,
  unit: "EUR",
  status: value === null ? "missing" : "estimated",
  reliability: "none",
  validation: "not_validated",
  period: { from: "2026-11-01", to: "2026-11-30" },
  formula: "",
  sources: [],
  evidence: [],
  warnings: [],
});
const day = { date: "2026-11-02", past: true, planned: { minutes: 0, gross: null, loaded: null }, actual: null };
const data = (over: object = {}) =>
  ({
    ...Object.fromEntries(
      [
        "plannedLoaded",
        "actualLoaded",
        "plannedGross",
        "actualGross",
        "extras",
        "variance",
        "projection",
        "ratioActual",
        "ratioPlanned",
        "threshold",
      ].map((k) => [k, fig(k, null)]),
    ),
    salesHt: fig("salesHt", "1200.00"),
    days: [{ ...day, salesHt: "1200.00", unconfirmedMinutes: 0, ratioActual: null, ratioPlanned: null }],
    daysOverThreshold: [],
    warnings: [],
    positions: [],
    teams: [],
    weeks: [],
    withDetail: true,
    withGroups: true,
    canSales: true,
    ...over,
  }) as unknown as TrackingData;
const html = (t: TrackingData) =>
  renderToStaticMarkup(
    createElement(PayrollTrackingView, {
      t,
      est: "e1",
      period: { from: "2026-11-01", to: "2026-11-30" },
      today: "2026-12-25",
    }),
  );

describe("Masse salariale sans aucune heure (C19-222)", () => {
  it("une phrase remplace le mur de « Donnée manquante », les ventes restent", () => {
    const h = html(data());
    expect(h).toContain("Aucune heure sur cette période");
    expect(h).toContain('data-figure="salesHt"');
    expect(h).not.toContain('data-section="payroll-days"');
  });
  it("une prime, des heures, ou un détail caché faute de droit : la page reste entière", () => {
    for (const over of [
      { extras: fig("extras", "150.00") },
      { days: [{ ...data().days[0], planned: { minutes: 480, gross: null, loaded: null } }] },
      { withDetail: false },
    ])
      expect(html(data(over))).not.toContain("Aucune heure sur cette période");
  });
});

import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Figure, ProfitLine } from "@/lib/finance";

/** Page Bénéfice : avertissements au-delà de six (C12-181), écart des ventes sans heure (C12-180). Données fictives. */
vi.mock("server-only", () => ({}));
vi.mock("@/components/ui/lien-ici", () => ({ LienIci: ({ children }: { children: React.ReactNode }) => children }));

const text = (html: string) => html.replaceAll("<!-- -->", "").replace(/[\u00a0\u202f]/g, " ");
const scope = { selection: "e1", period: { from: "2026-12-01", to: "2026-12-07" } } as never;

it("les avertissements au-delà de six se déplient, et leur nombre est dit", async () => {
  const { ProfitSources } = await import("@/app/(app)/finance/benefice/benefice-sources");
  const show = (n: number) =>
    text(
      renderToStaticMarkup(
        <ProfitSources scope={scope} warnings={Array.from({ length: n }, (_, i) => `Avertissement ${i + 1}.`)} />,
      ),
    );
  expect(show(6)).not.toContain("<details");
  expect(show(7)).toContain("Voir 1 autre avertissement<");
  const html = show(9);
  expect(html).toContain("Voir 3 autres avertissements<");
  expect(html.slice(html.indexOf("<details"))).toContain("Avertissement 9.");
  expect(html.slice(0, html.indexOf("<details"))).toContain("Avertissement 6.");
});

it("coûts manquants : l'écart des ventes sans heure n'est pas en vert, comme les autres lignes", async () => {
  const { ProfitHoursCard } = await import("@/app/(app)/finance/benefice/benefice-heures");
  const line = (value: string) => {
    const f = { value } as Figure;
    return {
      revenueHt: { value: "100.00" } as Figure,
      costOfGoods: f,
      payroll: f,
      otherCharges: f,
      profitBeforeTax: f,
      tax: f,
      profitAfterTax: f,
      netMargin: f,
    } satisfies ProfitLine;
  };
  const show = (incomplete: boolean) => {
    const hourly = {
      date: "2026-12-01",
      compareDate: "2025-12-02",
      current: { available: true, warnings: [], rows: [], untimedRow: line("90.00") },
      previous: { available: true, warnings: [], rows: [], untimedRow: line("40.00") },
    };
    const day = { line: line("90.00"), compare: null };
    return renderToStaticMarkup(
      <ProfitHoursCard hourly={hourly as never} day={day as never} incomplete={incomplete} />,
    );
  };
  expect(show(false)).toContain("text-success");
  expect(show(true)).not.toContain("text-success");
});

import { describe, expect, it } from "vitest";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Money } from "@/lib/finance";
import { ConsommationReelle } from "@/app/(app)/stocks/inventaires/consommation";

type Props = ComponentProps<typeof ConsommationReelle>;
const row = (category: string, opening: string, closing: string) => ({
  category,
  opening: Money.of(opening),
  purchases: Money.zero(),
  transfers: Money.zero(),
  closing: Money.of(closing),
  consumption: Money.of(opening).sub(Money.of(closing)),
});
const page = (rows: ReturnType<typeof row>[]) => {
  const sum = (k: "opening" | "purchases" | "transfers" | "closing" | "consumption") =>
    Money.sum(rows.map((r) => r[k]));
  const inv = (countDate: string) => ({ inv: { id: countDate, countDate }, lines: [] });
  return renderToStaticMarkup(
    <ConsommationReelle
      selection="all"
      validated={
        ["2026-11-01", "2026-11-30"].map((d) => ({
          ...inv(d),
          establishmentName: "Test",
        })) as unknown as Props["validated"]
      }
      a="2026-11-01"
      b="2026-11-30"
      calc={
        {
          opening: inv("2026-11-01"),
          closing: inv("2026-11-30"),
          byCategory: rows,
          unpricedDeliveries: [],
          total: {
            opening: sum("opening"),
            purchases: sum("purchases"),
            transfers: sum("transfers"),
            closing: sum("closing"),
            consumption: sum("consumption"),
          },
        } as unknown as Props["calc"]
      }
      calcError={null}
    />,
  );
};

/** CMD-345 : une catégorie négative restait sans explication quand le total était positif. */
describe("consommation négative entre deux inventaires", () => {
  it("nomme la catégorie négative même si le total est positif", () => {
    const html = page([row("food", "100", "20"), row("beverage", "0", "43.74")]);
    expect(html).toContain("Consommation négative\u00a0: Achats boissons");
  });
  it("ne dit rien quand tout est positif", () => {
    expect(page([row("food", "100", "20")])).not.toContain("Consommation négative");
  });
});

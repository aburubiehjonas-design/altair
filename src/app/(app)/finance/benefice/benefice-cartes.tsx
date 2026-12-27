import { FigureCard } from "@/components/finance/figure";
import type { ProfitPageData } from "./benefice-donnees";

/** Chiffres clés : la période, l'année d'avant et celle d'encore avant. */
export function ProfitCards({
  line,
  incomplete,
  n1,
  n1Label,
  n2,
  n2Label,
}: { line: NonNullable<ProfitPageData["t"]>["line"] } & Pick<
  ProfitPageData,
  "incomplete" | "n1" | "n1Label" | "n2" | "n2Label"
>) {
  return (
    <div
      className="grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4"
      data-section="profit-cards"
    >
      <h2 className="sr-only">Chiffres clés</h2>

      <FigureCard
        compact
        figure={line.revenueHt}
        previous={n1?.revenueHt}
        previousLabel={n1Label}
        previous2={n2?.revenueHt}
        previous2Label={n2Label}
      />
      <FigureCard
        compact
        figure={line.profitBeforeTax}
        incomplete={incomplete}
        previous={n1?.profitBeforeTax}
        previousLabel={n1Label}
        previous2={n2?.profitBeforeTax}
        previous2Label={n2Label}
      />
      <FigureCard
        compact
        figure={line.tax}
        incomplete={incomplete}
        previous={n1?.tax}
        previousLabel={n1Label}
        previous2={n2?.tax}
        previous2Label={n2Label}
        lowerIsBetter
      />
      <FigureCard
        compact
        figure={line.profitAfterTax}
        incomplete={incomplete}
        previous={n1?.profitAfterTax}
        previousLabel={n1Label}
        previous2={n2?.profitAfterTax}
        previous2Label={n2Label}
        emphasis
      />
    </div>
  );
}

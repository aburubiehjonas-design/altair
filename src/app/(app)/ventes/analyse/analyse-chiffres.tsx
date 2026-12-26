import { deLieu } from "@/lib/format/lieu";
import { FigureCard } from "@/components/finance/figure";
import type { DetailVentes, Vue } from "./analyse-donnees";

const fmtDay = (d: string) => d.split("-").reverse().join("/");

/** Les huit chiffres clés, et la période à laquelle ils sont comparés. */
export function ChiffresCles({ d, vue }: { d: DetailVentes; vue: Vue }) {
  const { scope, cmp, compare, until, short, late } = vue;
  const cmpLabel = cmp === "n1" ? "N-1" : "Période précédente";
  const k = d.kpis,
    pk = d.previousKpis;
  return (
    <>
      <section
        aria-label="Indicateurs"
        className="grid items-stretch grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <h2 className="sr-only">Chiffres clés</h2>

        {(
          [
            ["revenueHt", false],
            ["tickets", false],
            ["averageTicketTtc", false],
            ["covers", false],
            ["averageCoverTtc", false],
            ["itemsPerTicket", false],
            ["discountsTtc", true],
            ["compsTtc", true],
          ] as const
        ).map(([key, lower]) => (
          <FigureCard
            compact
            key={key}
            figure={k[key]}
            previous={pk?.[key]}
            previousLabel={cmpLabel}
            lowerIsBetter={lower}
          />
        ))}
      </section>
      {compare && (
        <p className="mt-2 text-xs text-muted">
          Comparaison : {cmp === "n1" ? "N-1" : "période précédente"} du {fmtDay(compare.from)} au {fmtDay(compare.to)},
          mêmes filtres.
          {until && (
            <span data-late-sales>
              {" "}
              {short
                ? `Ventes reçues jusqu'au ${fmtDay(until)} : les jours manquants sont retirés de la comparaison.`
                : `Les dernières ventes ${late.map((l) => deLieu(scope.establishments.find((e) => e.id === l.id)?.name ?? "ce restaurant")).join(", ")} ne sont pas encore reçues : l'évolution peut paraître trop basse.`}
            </span>
          )}
        </p>
      )}
    </>
  );
}

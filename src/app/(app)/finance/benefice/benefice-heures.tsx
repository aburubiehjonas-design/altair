import { PhoneTable } from "@/components/ui/phone-table";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { frDate, TABLET_TIGHT, HEAD, lineCells } from "./benefice-commun";
import type { ProfitPageData } from "./benefice-donnees";

type Donnees = NonNullable<ProfitPageData["data"]>;

/** Une journée heure par heure, avec les ventes sans heure et le total du jour. */
export function ProfitHoursCard({
  hourly,
  day,
  incomplete,
}: {
  hourly: NonNullable<Donnees["hourly"]>;
  day: Donnees["rows"][number];
  incomplete: boolean;
}) {
  return (
    <Card className="mt-6" data-section="profit-hourly">
      <CardTitle hint="Les ventes suivent l'heure des tickets et les salaires suivent la présence de l'équipe. Le coût des produits suit les ventes de l'heure. Les autres charges sont réparties sur les heures ouvertes.">
        Heure par heure, {frDate(hourly.date)}
        {hourly.compareDate && (
          <span className="font-normal text-muted"> · comparé au {frDate(hourly.compareDate)}</span>
        )}
      </CardTitle>
      {[...new Set(hourly.current.warnings)].map((w) => (
        <p key={w} className="mb-1 text-xs text-warning">
          {w}
        </p>
      ))}
      {hourly.current.available && (
        <div className="overflow-x-auto">
          <PhoneTable className={`${tableClass} ${TABLET_TIGHT}`}>
            {HEAD("Heure", !!hourly.previous)}
            <tbody>
              {hourly.current.rows.map((r) => {
                const prev = hourly.previous?.rows.find((x) => x.hour === r.hour)?.line;
                return (
                  <tr key={r.hour} data-hour={r.hour}>
                    <td className="whitespace-nowrap">{r.label}</td>
                    {lineCells({ incomplete, line: r.line, prev: prev })}
                  </tr>
                );
              })}
              {hourly.current.untimedRow && (
                <tr data-hour="untimed">
                  <td className="whitespace-nowrap">Ventes sans heure</td>
                  {lineCells({
                    incomplete,
                    line: hourly.current.untimedRow,
                    prev: hourly.previous?.untimedRow ?? undefined,
                  })}
                </tr>
              )}
              <tr className="font-semibold">
                <td>Journée complète</td>
                {lineCells({
                  incomplete,
                  line: day.line,
                  prev: day.compare?.line,
                })}
              </tr>
            </tbody>
          </PhoneTable>
        </div>
      )}
    </Card>
  );
}

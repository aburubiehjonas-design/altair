import { PhoneTable } from "@/components/ui/phone-table";
import type { Breakdown } from "@/lib/finance";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { formatFigure } from "./figure";

/**
 * Tableau d'une répartition des ventes (FIN-SALES-003) : CA HT, CA TTC, part, couverture. Sans donnée : « Donnée manquante »
 * et son motif, jamais 0. `bars` ajoute une barre CSS proportionnelle à la part (ventes par heure).
 */
export function SalesBreakdownCard({
  title,
  breakdown,
  firstColumn,
  bars = false,
  testId,
}: {
  title: string;
  breakdown: Breakdown;
  firstColumn: string;
  bars?: boolean;
  testId?: string;
}) {
  const cov = breakdown.coverage;
  const withQty = breakdown.rows.some((r) => r.quantity);
  return (
    <Card data-breakdown={testId}>
      <CardTitle hint={cov.value ? `Couverture : ${formatFigure(cov)} du CA HT renseigné. ${cov.formula}.` : undefined}>
        {title}
      </CardTitle>
      {breakdown.rows.length === 0 ? (
        <p className="text-sm text-muted">
          Donnée manquante : {cov.warnings[0] ?? "information absente des ventes importées."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <PhoneTable className={tableClass}>
            <thead>
              <tr>
                <th>{firstColumn}</th>
                {withQty && <th className="text-right">Quantité</th>}
                <th className="text-right">CA HT</th>
                <th className="text-right">CA TTC</th>
                <th className="text-right">Part</th>
              </tr>
            </thead>
            <tbody>
              {breakdown.rows.map((r) => (
                <tr key={r.key || "none"}>
                  <td>
                    {r.label}
                    {bars && r.sharePct.value !== null && (
                      <span
                        aria-hidden
                        className="mt-1 block h-1.5 rounded bg-accent/70"
                        style={{ width: `${Math.min(100, Math.max(1, Math.round(Number(r.sharePct.value))))}%` }}
                      />
                    )}
                  </td>
                  {withQty && (
                    <td className="num text-right">
                      {r.quantity && r.quantity.value !== null ? formatFigure(r.quantity) : "Donnée manquante"}
                    </td>
                  )}
                  <td className="num text-right">{formatFigure(r.ht)}</td>
                  <td className="num text-right">{formatFigure(r.ttc)}</td>
                  <td className="num text-right">
                    {r.sharePct.value === null ? "Donnée manquante" : formatFigure(r.sharePct)}
                  </td>
                </tr>
              ))}
            </tbody>
          </PhoneTable>
          {cov.warnings.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-xs text-muted">
              {cov.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

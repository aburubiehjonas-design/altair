/** Charges fixes : montant du mois, poste par poste. */
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { missing, type ChargesDuMois } from "./charges-commun";

export function PostesDuMois({ data }: { data: ChargesDuMois }) {
  const shown = data.rows.filter((x) => x.amountHt !== null || x.category === "rent" || x.category === "energy");
  return (
    <Card>
      <CardTitle hint="Montant HT compté dans le résultat du mois.">Mes charges fixes du mois</CardTitle>
      <ul className="divide-y divide-border" data-fixed-charges>
        {shown.map((x) => (
          <li key={x.category} className="flex items-start justify-between gap-3 py-2" data-category={x.category}>
            <div>
              <p className="font-medium [overflow-wrap:anywhere]">{x.label}</p>
              {x.pennylane.length > 0 ? (
                <p className="text-xs text-muted">
                  <Badge tone="success">Pennylane</Badge>{" "}
                  {x.pennylane
                    .slice(0, 3)
                    .map((l) => l.supplier ?? l.label)
                    .join(", ")}
                  {x.pennylane.length > 3 ? "…" : ""}
                  {x.manual ? " · et saisie à la main" : ""}
                </p>
              ) : x.amountHt !== null ? (
                <p className="text-xs text-muted">
                  {x.manual ? "Saisie à la main" : "Calculée par ALTAIR (estimation)"}
                </p>
              ) : (
                <p className="text-xs text-warning">Rien ce mois-ci : ajoutez-la ci-dessous</p>
              )}
            </div>
            <span className="font-semibold tabular-nums">
              {x.amountHt !== null ? formatEUR(Money.of(x.amountHt)) : missing}
            </span>
          </li>
        ))}
        <li className="flex justify-between gap-3 py-2 font-semibold">
          <span>Total charges fixes</span>
          <span className="tabular-nums" data-fixed-total>
            {data.fixedTotalHt !== null ? formatEUR(Money.of(data.fixedTotalHt)) : missing}
          </span>
        </li>
      </ul>
    </Card>
  );
}

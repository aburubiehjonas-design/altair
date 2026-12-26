import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PhoneTable } from "@/components/ui/phone-table";
import { formatFigure } from "@/components/finance/figure";
import { figureChange, type Figure, type GroupBreakdown } from "@/lib/finance";
import { pourquoiManque } from "@/lib/help/manques";

/** Valeur d'une Figure dans un tableau : « Donnée manquante » si absente, formule et alertes au survol. */
export function V({ f, className = "" }: { f: Figure; className?: string }) {
  const title = [f.formula, ...f.warnings].join(" · ");
  if (f.value === null)
    return (
      <span
        data-manque={pourquoiManque(f)}
        className={`text-xs text-muted ${className}`}
        title={title}
        data-figure={f.key}
      >
        Donnée manquante
      </span>
    );
  return (
    <span className={`num ${className}`} title={title} data-figure={f.key}>
      {formatFigure(f)}
    </span>
  );
}

export function Delta({ cur, prev }: { cur: Figure; prev: Figure }) {
  const c = figureChange(cur, prev);
  if (!c.text) return <span className="text-xs text-muted">—</span>;
  return (
    <span
      className={`num text-xs font-medium ${c.direction === "up" ? "text-success" : c.direction === "down" ? "text-danger" : "text-muted"}`}
    >
      {c.text}
    </span>
  );
}

export function Coverage({ f }: { f: Figure }) {
  if (f.value === null) return null;
  return (
    <p className="mt-2 text-xs text-muted">
      Couverture : {formatFigure(f)} · {f.formula}
      {f.warnings[0] ? ` · ${f.warnings[0]}` : ""}
    </p>
  );
}

export function GroupTable({
  title,
  hint,
  g,
  first,
  testId,
  showDays = true,
  daysLabel = "Jours",
  extra,
}: {
  title: string;
  hint?: string;
  g: GroupBreakdown;
  first: string;
  testId: string;
  showDays?: boolean;
  daysLabel?: string;
  extra?: "server";
}) {
  return (
    <Card data-section={testId}>
      <CardTitle hint={hint}>{title}</CardTitle>
      {g.rows.length === 0 ? (
        <p className="text-sm text-muted">
          Donnée manquante : {g.coverage.warnings[0] ?? "information absente des ventes importées."}
        </p>
      ) : (
        // Audit design (v0.755) : un tableau qui défile de côté est atteignable au clavier (axe scrollable-region-focusable).
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={title}>
          <PhoneTable className={`${tableClass} [&_th.text-right]:text-right [&_td]:whitespace-nowrap`}>
            <thead>
              <tr>
                <th>{first}</th>
                <th className="text-right">CA HT</th>
                <th className="text-right">Part</th>
                <th className="text-right">Tickets</th>
                <th className="text-right">Ticket moyen TTC</th>
                <th className="text-right">Couverts</th>
                <th className="text-right">Articles / ticket</th>
                {showDays && (
                  <>
                    <th className="text-right">{daysLabel}</th>
                    <th className="text-right">CA HT moyen</th>
                  </>
                )}
                {extra === "server" && (
                  <>
                    <th className="text-right">Remises TTC</th>
                    <th className="text-right">Taux de remise</th>
                    <th className="text-right">Offerts TTC</th>
                    <th className="text-right">Lignes négatives</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {g.rows.map((r) => (
                <tr key={r.key}>
                  <td>
                    {r.label}
                    {r.sharePct.value !== null && (
                      <span
                        aria-hidden
                        className="mt-1 block h-1.5 rounded-full bg-accent/70"
                        style={{ width: `${Math.min(100, Math.max(1, Math.round(Number(r.sharePct.value))))}%` }}
                      />
                    )}
                  </td>
                  <td className="text-right">
                    <V f={r.ht} />
                  </td>
                  <td className="text-right">
                    <V f={r.sharePct} />
                  </td>
                  <td className="text-right">
                    <V f={r.tickets} />
                  </td>
                  <td className="text-right">
                    <V f={r.averageTicketTtc} />
                  </td>
                  <td className="text-right">
                    <V f={r.covers} />
                  </td>
                  <td className="text-right">
                    <V f={r.itemsPerTicket} />
                  </td>
                  {showDays && (
                    <>
                      <td className="text-right">
                        <V f={r.days} />
                      </td>
                      <td className="text-right">
                        <V f={r.averageHtPerDay} />
                      </td>
                    </>
                  )}
                  {extra === "server" && (
                    <>
                      <td className="text-right">
                        <V f={r.discountTtc} />
                      </td>
                      <td className="text-right">
                        <V f={r.discountRatePct} />
                      </td>
                      <td className="text-right">
                        <V f={r.compTtc} />
                      </td>
                      <td className="text-right">
                        <V f={r.refundLines} />
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </PhoneTable>
          <MotsDuTableau
            mots={{
              Part: "Sur 100 € de ventes hors taxes, combien viennent de cette ligne.",
              "Ticket moyen TTC": "Ce que rapporte un ticket en moyenne, taxes comprises.",
              "Articles / ticket": "Combien d'articles sont vendus sur un ticket, en moyenne.",
            }}
          />
          <Coverage f={g.coverage} />
        </div>
      )}
    </Card>
  );
}

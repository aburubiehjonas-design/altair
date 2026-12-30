/** Trésorerie : chiffres clés et solde prévu. */
import Link from "next/link";
import { Money } from "@/lib/finance";
import { CASH_HORIZONS, type CashPosition } from "@/lib/services/finance/cash-position";
import { FigureCard } from "@/components/finance/figure";
import { Alert, Card } from "@/components/ui/primitives";
import { TreasuryChart } from "./chart";
import { eur } from "./cash-commun";

export function ChiffresTresorerie({ p, estId, horizon }: { p: CashPosition; estId: string; horizon: number }) {
  const pill = (on: boolean) =>
    `inline-flex h-11 items-center rounded-btn border px-3 text-sm lg:h-10 ${on ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:border-border-strong hover:bg-surface-2 hover:text-fg"}`;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {CASH_HORIZONS.map((h) => (
          <Link
            key={h}
            href={`/banque?${new URLSearchParams({ e: estId, h: String(h) })}`}
            aria-current={h === horizon ? "true" : undefined}
            className={pill(h === horizon)}
          >
            {h} jours
          </Link>
        ))}
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-3">
        <h2 className="sr-only">Chiffres clés</h2>

        <FigureCard compact figure={p.figures.balance} emphasis />
        <FigureCard compact figure={p.figures.end} />
        <FigureCard compact figure={p.figures.low} />
        <FigureCard compact figure={p.figures.payables} />
        <FigureCard compact figure={p.figures.receivables} />
        <FigureCard compact figure={p.figures.vat} />
      </div>
    </>
  );
}

export function SoldePrevu({ p, estId, horizon }: { p: CashPosition; estId: string; horizon: number }) {
  return (
    <Card className="mb-6">
      <h2 className="mb-1 text-lead font-semibold text-fg">Solde prévu sur {horizon} jours</h2>
      <p className="mb-3 text-xs text-muted">
        Prévision, pas un résultat comptable : solde actuel + factures à payer et à encaisser à leur échéance + flux
        prévus + TVA estimée{p.salesTotal ? ` + ${eur(p.salesTotal)} d'encaissements de ventes estimés` : ""}.{" "}
        {p.totals.habitual &&
          `Sorties habituelles déduites (salaires, cotisations, loyer, achats à venir…) : ${eur(Money.of(p.totals.habitual).negate().toFixed())}. `}
        {p.salesNote}
      </p>
      {p.missingOutflows.length > 0 && (
        <div className="mb-3" data-missing-outflows>
          <Alert tone="warning" title="Solde prévu trop optimiste">
            Les ventes à venir sont comptées, mais pas ces sorties : {p.missingOutflows.join(", ")}. ALTAIR ne les
            reconnaît ni dans la banque ni dans vos prévisions.{" "}
            <Link
              href={`/banque/previsions?e=${estId}`}
              className="font-medium text-accent underline underline-offset-2"
            >
              Les ajouter dans Flux prévus
            </Link>
          </Alert>
        </div>
      )}
      {p.planNotes.length > 0 && (
        <div className="mb-3" data-plan-notes>
          <Alert tone="info" title="Flux prévus et sorties habituelles">
            <ul className="space-y-1">
              {p.planNotes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            <Link
              href={`/banque/previsions?e=${estId}`}
              className="font-medium text-accent underline underline-offset-2"
            >
              Voir les flux prévus
            </Link>
          </Alert>
        </div>
      )}
      <TreasuryChart series={p.series} threshold={p.threshold} />
    </Card>
  );
}

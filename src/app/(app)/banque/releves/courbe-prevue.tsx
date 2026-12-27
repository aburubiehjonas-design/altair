import Link from "next/link";
import { Money } from "@/lib/finance";
import { Alert, Card } from "@/components/ui/primitives";
import { TreasuryChart } from "../chart";
import { eur, type Releves } from "./commun";

/** Courbe du solde prévu, avec ce qui est compté et ce qui manque. */
export function CourbePrevue({
  t,
  horizon,
  establishmentId,
}: {
  t: Releves;
  horizon: number;
  establishmentId: string;
}) {
  return (
    <Card className="mb-6">
      <h2 className="mb-1 text-lead font-semibold text-fg">
        Solde prévu sur {horizon === 365 ? "un an" : `${horizon} jours`}
      </h2>
      <p className="mb-3 text-xs text-muted">
        Prévision : solde des relevés + factures fournisseurs à payer à leur échéance + flux prévus
        {t.salesTotal ? ` + ${eur(t.salesTotal)} d'encaissements de ventes estimés` : ""}.{" "}
        {t.habitualTotal &&
          `Sorties habituelles déduites (salaires, cotisations, loyer, achats à venir…) : ${eur(Money.of(t.habitualTotal).negate().toFixed())}. `}
        {t.salesNote}
      </p>
      {t.missingOutflows.length > 0 && (
        <div className="mb-3" data-missing-outflows>
          <Alert tone="warning" title="Solde prévu trop optimiste">
            Les ventes à venir sont comptées, mais pas ces sorties : {t.missingOutflows.join(", ")}. ALTAIR ne les
            reconnaît ni dans vos relevés ni dans vos prévisions.{" "}
            <Link
              href={`/banque/previsions?e=${establishmentId}`}
              className="font-medium text-accent underline underline-offset-2"
            >
              Les ajouter dans Flux prévus
            </Link>
          </Alert>
        </div>
      )}
      {t.planNotes.length > 0 && (
        <div className="mb-3" data-plan-notes>
          <Alert tone="info" title="Flux prévus et sorties habituelles">
            <ul className="space-y-1">
              {t.planNotes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            <Link
              href={`/banque/previsions?e=${establishmentId}`}
              className="font-medium text-accent underline underline-offset-2"
            >
              Voir les flux prévus
            </Link>
          </Alert>
        </div>
      )}
      <TreasuryChart series={t.series} threshold={t.threshold} />
    </Card>
  );
}

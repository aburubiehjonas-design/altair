import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { pluriel } from "@/lib/format/pluriel";
import { PROFIT_DISCLAIMER } from "@/lib/finance";
import { Alert } from "@/components/ui/primitives";
import { findUninvoicedWarning } from "@/lib/services/purchasing/uninvoiced-deliveries";
import type { ProfitPageData } from "./benefice-donnees";

/** Avertissements visibles d'emblée ; les autres se déplient. */
const SHOWN = 6;

/** D'où viennent les chiffres, et ce qui peut les fausser. */
export function ProfitSources({ scope, warnings }: { scope: ProfitPageData["scope"]; warnings: string[] }) {
  const lines = [...new Set(warnings)]
    .filter((w) => w !== PROFIT_DISCLAIMER && w !== findUninvoicedWarning([w]))
    .map((w) => (
      <p key={w} className="mt-1 text-xs text-warning">
        {w}
      </p>
    ));
  return (
    <section className="mt-6" aria-label="D'où viennent les chiffres">
      <Alert tone="info" title="D'où viennent les chiffres">
        <ul className="list-disc space-y-1 pl-4 text-xs">
          <li>
            Chiffre d&apos;affaires : ventes de la caisse importées (
            <LienIci className="text-accent hover:underline" href="/ventes">
              Ventes
            </LienIci>
            ). La caisse Cashpad n&apos;a pas d&apos;accès automatique vérifié pour l&apos;instant : dès qu&apos;elle
            sera reliée, les ventes et leur heure arriveront seules, sans rien changer ici.
          </li>
          <li>
            Coût des marchandises : entre deux inventaires validés, consommation réelle ; les autres jours, factures
            d&apos;achat (reprises de Pennylane une fois relié,{" "}
            <LienIci className="text-accent hover:underline" href="/administration/connexions">
              Connexions
            </LienIci>
            ).
          </li>
          <li>
            Masse salariale : planning publié, pointages et contrats de l&apos;équipe × coefficient de charges
            patronales (
            <LienIci className="text-accent hover:underline" href="/finance/masse-salariale">
              Masse salariale
            </LienIci>
            ).
          </li>
          <li>
            Autres charges : loyer, énergie, assurances… proratisées au jour (
            <Link
              className="text-accent hover:underline"
              href={`/finance/resultat?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to })}`}
            >
              détail dans Résultat estimé
            </Link>
            ).
          </li>
          <li>{PROFIT_DISCLAIMER}</li>
        </ul>
        {lines.slice(0, SHOWN)}
        {/* C12-181 : la suite était coupée sans le dire. */}
        {lines.length > SHOWN && (
          <details className="mt-1 text-xs">
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold lg:min-h-0">
              Voir {pluriel(lines.length - SHOWN, "autre avertissement", "autres avertissements")}
            </summary>
            {lines.slice(SHOWN)}
          </details>
        )}
      </Alert>
    </section>
  );
}

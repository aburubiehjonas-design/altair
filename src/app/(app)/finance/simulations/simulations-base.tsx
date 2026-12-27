import type { ReactNode } from "react";
import { LateSalesAlert } from "@/components/finance/late-sales";
import { LienIci } from "@/components/ui/lien-ici";
import { Alert, Select } from "@/components/ui/primitives";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import { baseGapsText, type StrategyBase } from "@/lib/finance";
import { monthLabel } from "@/lib/finance/fixed-charges";
import { pluriel } from "@/lib/format/pluriel";
import type { loadScope } from "../../scope-data";

type Scope = Awaited<ReturnType<typeof loadScope>>;
export const fmtDay = (d: string) => d.split("-").reverse().join("/");

/** Choix du restaurant, en gardant les réponses déjà données. */
export function ScopeForm({ scope, hidden }: { scope: Scope; hidden: ReactNode }) {
  return (
    <form method="get" action="/finance/simulations" className="flex items-end gap-2">
      {hidden}
      <Select name="e" defaultValue={scope.selection} aria-label="Établissement" className="h-9 min-w-48 text-meta">
        <option value="all">Tous les établissements</option>
        {scope.establishments.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name}
          </option>
        ))}
      </Select>
      <SubmitOnChange />
      <button
        data-soc-fallback
        type="submit"
        className="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm"
      >
        Afficher
      </button>
    </form>
  );
}

/** Ce qui manque à la base de calcul : ventes trop récentes, mois sans chiffre d'affaires, charges absentes. */
export function BaseNotices({ base, scope }: { base: StrategyBase; scope: Scope }) {
  const gaps = baseGapsText(base.gaps, monthLabel);
  return (
    <>
      {base.salesStart && (
        <div className="mb-4" data-simulation-short-base>
          <Alert
            tone="info"
            title={`Vos ventes commencent le ${fmtDay(base.salesStart)} : la moyenne porte sur ${pluriel(base.months, "mois", "mois")} au lieu de 3. Les réponses seront plus sûres avec le temps.`}
          />
        </div>
      )}
      {!!base.missingMonths?.length && (
        <div className="mb-4" data-simulation-missing-months>
          <Alert
            tone="info"
            title={`Aucun chiffre d'affaires connu en ${base.missingMonths.map((m) => monthLabel(m)).join(", ")} : la moyenne porte sur ${pluriel(base.months, "mois", "mois")} au lieu de 3.`}
          />
        </div>
      )}
      {base.revenueHt !== null && base.sales && (
        <LateSalesAlert
          {...base.sales}
          fromBooks={false}
          names={new Map(scope.establishments.map((e) => [e.id, e.name]))}
          effect="ces réponses sont sans doute trop prudentes"
          holesEffect="ces réponses sont trop prudentes"
        />
      )}
      {base.revenueHt !== null && gaps && (
        <div className="mb-4" data-simulation-gaps>
          <Alert tone="warning" title="Réponses trop optimistes : il manque des charges.">
            Dans la base de calcul : {gaps}. Le vrai résultat est plus bas.{" "}
            <LienIci className="text-accent hover:underline" href="/finance/charges">
              Compléter les charges
            </LienIci>
          </Alert>
        </div>
      )}
      {base.revenueHt === null && (
        <div className="mb-4">
          <Alert tone="info" title="Pas encore de ventes sur les 3 derniers mois.">
            Importez vos ventes dans{" "}
            <LienIci className="text-accent hover:underline" href="/ventes">
              Ventes
            </LienIci>{" "}
            pour obtenir des réponses chiffrées.
          </Alert>
        </div>
      )}
    </>
  );
}

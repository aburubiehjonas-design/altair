import { Alert, Card, CardTitle, Select } from "@/components/ui/primitives";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import type { explainProfit } from "@/lib/finance";
import type { PreBilan } from "@/lib/services/finance/pre-bilan";
import type { loadScope } from "../../scope-data";

/** Choix du restaurant et de l'exercice. */
export function YearForm({
  scope,
  year,
  thisYear,
}: {
  scope: Awaited<ReturnType<typeof loadScope>>;
  year: number;
  thisYear: number;
}) {
  return (
    <form
      method="get"
      action="/finance/pre-bilan"
      className="flex flex-wrap items-end gap-2"
      aria-label="Choisir l'année et l'établissement"
    >
      <div>
        <label htmlFor="pb-e" className="mb-1 block text-xs text-muted">
          Établissement
        </label>
        <Select id="pb-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-meta">
          {scope.establishments.length > 1 && <option value="all">Tous les établissements</option>}
          {scope.establishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="pb-y" className="mb-1 block text-xs text-muted">
          Exercice
        </label>
        <Select id="pb-y" name="annee" defaultValue={String(year)} className="h-9 text-meta">
          {Array.from({ length: 6 }, (_, i) => thisYear - i).map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </Select>
      </div>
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

/** Les chiffres en phrases. */
export function ExplainedCard({ explained }: { explained: ReturnType<typeof explainProfit> }) {
  return (
    <Card data-section="prebilan-explained">
      <CardTitle hint="Phrases calculées par ALTAIR à partir des chiffres ci-dessous, sans intelligence artificielle payante.">
        En clair
      </CardTitle>
      <ul className="space-y-1.5 text-sm">
        {explained.map((x) => (
          <li key={x.text} className="flex gap-2">
            <span
              aria-hidden
              className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${x.tone === "good" ? "bg-success" : x.tone === "bad" ? "bg-danger" : x.tone === "warning" ? "bg-warning" : "bg-muted"}`}
            />
            <span>{x.text}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Contrôles à passer avant d'aller voir l'expert-comptable. */
export function ChecksCard({ checks }: { checks: PreBilan["checks"] }) {
  return (
    <Card className="mt-6" data-section="prebilan-checks">
      <CardTitle hint="Contrôles automatiques pour arriver chez l'expert-comptable avec des chiffres complets.">
        Avant la clôture
      </CardTitle>
      <ul className="space-y-1.5 text-sm">
        {checks.map((c) => (
          <li key={c.text} className="flex gap-2">
            <span
              aria-hidden
              className={`inline-block w-4 shrink-0 text-center font-semibold ${c.ok === true ? "text-success" : c.ok === false ? "text-warning" : "text-muted"}`}
            >
              {c.ok === true ? "✓" : c.ok === false ? "!" : "○"}
            </span>
            <span>{c.text}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Ce que le pré-bilan ne contient pas, et les avertissements du calcul. */
export function LimitsNotice({ warnings }: { warnings: PreBilan["warnings"] }) {
  const all = [...new Set(warnings)];
  const line = (w: string) => (
    <p key={w} className="mt-1 text-xs text-warning">
      {w}
    </p>
  );
  const rest = all.slice(5);
  return (
    <section className="mt-6" aria-label="Ce qui reste à l'expert-comptable">
      <Alert tone="info" title="Ce qu'ALTAIR ne remplace pas">
        <ul className="list-disc space-y-1 pl-4 text-xs">
          <li>
            Les amortissements sont estimés en ligne droite depuis le registre des immobilisations et comptés dans les
            charges externes, pas dans les dotations (68) ; le plan d&apos;amortissement officiel, les provisions
            (litiges), les charges et produits financiers (emprunts, intérêts) et les éléments exceptionnels ne sont pas
            dans ce pré-bilan : le résultat réel sera différent.
          </li>
          <li>
            L&apos;impôt sur les sociétés est une estimation : le montant dû est calculé par l&apos;expert-comptable
            (réintégrations, déficits reportables, crédits d&apos;impôt).
          </li>
          <li>
            Le bilan (actif, passif, trésorerie, dettes), la liasse fiscale et l&apos;approbation des comptes restent
            établis et signés par l&apos;expert-comptable à partir de Pennylane, la comptabilité officielle.
          </li>
        </ul>
        {all.slice(0, 5).map(line)}
        {rest.length > 0 && (
          <details className="mt-1 text-xs">
            <summary className="cursor-pointer font-medium">
              Voir {rest.length === 1 ? "l'autre avertissement" : `les ${rest.length} autres avertissements`}
            </summary>
            {rest.map(line)}
          </details>
        )}
      </Alert>
    </section>
  );
}

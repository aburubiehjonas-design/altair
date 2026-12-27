import type { Metadata } from "next";
import { FirstFigures } from "@/components/finance/first-figures";
import { LateStartsAlert } from "@/components/finance/late-sales";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { hasPermission } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { allMissing, explainProfit } from "@/lib/finance";
import {
  PreBilanError,
  currentFiscalYear,
  fiscalYearEnd,
  getPreBilan,
  type PreBilan,
} from "@/lib/services/finance/pre-bilan";
import { closedDaysPeriod, todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { ChecksCard, ExplainedCard, LimitsNotice, YearForm } from "./pre-bilan-parties";
import { MonthsTable, ResultTable } from "./pre-bilan-tableaux";

export const metadata: Metadata = { title: "Pré-bilan de l'exercice" };

export default async function PreBilanPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const today = todayParis();
  const fiscalEnd = await fiscalYearEnd(s.ctx, scope.establishmentIds);
  const thisYear = currentFiscalYear(today, fiscalEnd.month);
  // Les premiers jours d'un exercice, c'est l'année finie qu'on vient regarder : la nouvelle est encore vide (C19-236).
  const shown = currentFiscalYear(closedDaysPeriod(today).to, fiscalEnd.month);
  const raw = Number(typeof sp.annee === "string" ? sp.annee : shown);
  const year = Number.isInteger(raw) && raw >= thisYear - 5 && raw <= thisYear ? raw : shown;
  let data: PreBilan | null = null;
  let error: string | null = null;
  if (!hasPermission(s.ctx, "sales.view")) error = "Le pré-bilan part des ventes : il faut aussi le droit « Ventes ».";
  else if (!scope.error) {
    try {
      data = await getPreBilan(s.ctx, scope.establishmentIds, year, today);
    } catch (e) {
      if (e instanceof PreBilanError) error = e.message;
      else throw e;
    }
  }
  const empty =
    !!data &&
    data.lines.every((l) => [l, ...(l.detail ?? [])].every((x) => x.current === null && x.previous === null)) &&
    allMissing(data.months.rows.flatMap((r) => [r.line, r.compare?.line].flatMap((l) => (l ? Object.values(l) : []))));
  const explained = data
    ? explainProfit({
        total: data.months.total.line,
        // Exercice précédent incomplet : la phrase « plus qu'en … » vanterait l'ouverture (C19-297).
        compare:
          data.months.total.compare && !data.prevStarts.length
            ? { line: data.months.total.compare.line, label: `la même période de ${year - 1}` }
            : null,
        rows: data.months.rows,
      })
    : [];

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Pré-bilan de l'exercice"
        description="Votre année en chiffres, calculée toute seule et présentée comme chez l'expert-comptable, à côté de l'année précédente. Elle prépare la clôture sans chercher de factures. Ce n'est ni le bilan officiel ni la liasse fiscale."
        actions={<YearForm scope={scope} year={year} thisYear={thisYear} />}
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      {error && <Alert tone="warning" title={error} />}

      {data && (
        <>
          {empty ? (
            <FirstFigures>
              Aucune vente, aucun achat et aucune charge connus, ni cette année ni la précédente.
            </FirstFigures>
          ) : (
            <>
              <LateStartsAlert
                starts={data.prevStarts}
                label={String(year - 1)}
                names={
                  new Map(
                    scope.establishments
                      .filter((e) => scope.establishmentIds.includes(e.id))
                      .map((e) => [e.id, e.name]),
                  )
                }
              />
              {explained.length > 0 && <ExplainedCard explained={explained} />}

              <ResultTable data={data} year={year} />
              <MonthsTable data={data} year={year} selection={scope.selection} />
            </>
          )}

          <ChecksCard checks={data.checks} />
          <LimitsNotice warnings={data.warnings} />
        </>
      )}
    </>
  );
}

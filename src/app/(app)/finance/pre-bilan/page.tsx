import { PhoneFold } from "@/components/ui/phone-fold";
import { LateStartsAlert } from "@/components/finance/late-sales";
import { FirstFigures } from "@/components/finance/first-figures";
import { PhoneTable } from "@/components/ui/phone-table";
import { Fragment } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, amountChange, explainProfit, formatEUR, allMissing } from "@/lib/finance";
import {
  PreBilanError,
  currentFiscalYear,
  fiscalYearEnd,
  getPreBilan,
  type PreBilan,
} from "@/lib/services/finance/pre-bilan";
import { Alert, Card, CardTitle, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { closedDaysPeriod, todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Pré-bilan de l'exercice" };

const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const amount = (v: string | null, opts: { minus?: boolean } = {}) => {
  if (v === null) return <span className="text-xs text-muted">Donnée manquante</span>;
  const m = Money.of(v);
  return (
    <span className={m.isNegative() && !opts.minus ? "text-danger" : ""}>
      {opts.minus ? (m.isNegative() ? `+${formatEUR(m.negate())}` : `−${formatEUR(m)}`) : formatEUR(m)}
    </span>
  );
};
const variation = (cur: string | null, prev: string | null) => {
  if (cur === null || prev === null) return "—";
  return amountChange(cur, prev) ?? "—";
};
const CLOSING = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const CHARGE_KEYS = new Set(["cogs", "external", "taxes", "payroll", "tax"]);
const TOTAL_KEYS = new Set(["operating", "net"]);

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
        actions={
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
        }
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
              {explained.length > 0 && (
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
              )}

              <Card className="mt-6" data-section="prebilan-result">
                <CardTitle
                  hint={`${
                    data.fiscalEnd.mixed
                      ? "Vos sociétés n'ont pas le même mois de clôture : année civile affichée, choisissez un établissement pour voir son exercice."
                      : data.fiscalEnd.known
                        ? `Exercice clos fin ${CLOSING[data.fiscalEnd.month - 1]} ${year}.`
                        : "Exercice supposé civil (1er janvier – 31 décembre) : réglez le mois de clôture dans Réglages › Mes restaurants."
                  } ${data.finished ? "Année complète." : `À date : du ${frDate(data.period.from)} au ${frDate(data.period.to)}, comparé à la même période de ${year - 1}.`}`}
                >
                  Compte de résultat estimé {year}
                </CardTitle>
                <div className="overflow-x-auto">
                  <PhoneTable className={tableClass}>
                    <thead>
                      <tr>
                        <th>Rubrique</th>
                        <th>Comptes</th>
                        <th className="text-right">{year}</th>
                        <th className="text-right">{year - 1}</th>
                        <th className="text-right">Variation</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.lines.map((l) => (
                        <Fragment key={l.key}>
                          <tr data-line={l.key} className={TOTAL_KEYS.has(l.key) ? "font-semibold" : ""}>
                            <td>{l.label}</td>
                            <td className="text-xs text-muted">{l.accounts}</td>
                            <td className="num text-right">{amount(l.current, { minus: CHARGE_KEYS.has(l.key) })}</td>
                            <td className="num text-right text-muted">
                              {amount(l.previous, { minus: CHARGE_KEYS.has(l.key) })}
                            </td>
                            <td className="num text-right text-muted">{variation(l.current, l.previous)}</td>
                          </tr>
                          {l.detail?.map((d) => (
                            <tr key={`${l.key}-${d.label}`} className="text-xs text-muted">
                              <td className="pl-6">{d.label}</td>
                              <td />
                              <td className="num text-right">{amount(d.current, { minus: true })}</td>
                              <td className="num text-right">{amount(d.previous, { minus: true })}</td>
                              <td className="num text-right">{variation(d.current, d.previous)}</td>
                            </tr>
                          ))}
                        </Fragment>
                      ))}
                    </tbody>
                  </PhoneTable>
                </div>
              </Card>

              <Card className="mt-6" data-section="prebilan-months">
                <CardTitle>Mois par mois</CardTitle>
                <PhoneFold label="Voir les mois">
                  <div className="overflow-x-auto">
                    <PhoneTable className={tableClass}>
                      <thead>
                        <tr>
                          <th>Mois</th>
                          <th className="text-right">CA HT</th>
                          <th className="text-right">Résultat avant impôt</th>
                          <th className="text-right">Impôt estimé</th>
                          <th className="text-right">Résultat après impôt</th>
                          <th className="text-right">Après impôt {year - 1}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.months.rows.map((r) => (
                          <tr key={r.key}>
                            <td>{r.label}</td>
                            <td className="num text-right">{amount(r.line.revenueHt.value)}</td>
                            <td className="num text-right">{amount(r.line.profitBeforeTax.value)}</td>
                            <td className="num text-right text-muted">{amount(r.line.tax.value, { minus: true })}</td>
                            <td className="num text-right font-medium">{amount(r.line.profitAfterTax.value)}</td>
                            <td className="num text-right text-muted">
                              {amount(r.compare?.line.profitAfterTax.value ?? null)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </PhoneTable>
                  </div>
                </PhoneFold>
                <p className="mt-2 text-xs">
                  <Link
                    className="text-accent hover:underline"
                    href={`/finance/benefice?${new URLSearchParams({ e: scope.selection, from: data.period.from, to: data.period.to, maille: "month", cmp: "same_date" })}`}
                  >
                    Détail par jour, semaine et plat dans Bénéfice
                  </Link>
                </p>
              </Card>
            </>
          )}

          <Card className="mt-6" data-section="prebilan-checks">
            <CardTitle hint="Contrôles automatiques pour arriver chez l'expert-comptable avec des chiffres complets.">
              Avant la clôture
            </CardTitle>
            <ul className="space-y-1.5 text-sm">
              {data.checks.map((c) => (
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

          <section className="mt-6" aria-label="Ce qui reste à l'expert-comptable">
            <Alert tone="info" title="Ce qu'ALTAIR ne remplace pas">
              <ul className="list-disc space-y-1 pl-4 text-xs">
                <li>
                  Les amortissements sont estimés en ligne droite depuis le registre des immobilisations et comptés dans
                  les charges externes, pas dans les dotations (68) ; le plan d&apos;amortissement officiel, les
                  provisions (litiges), les charges et produits financiers (emprunts, intérêts) et les éléments
                  exceptionnels ne sont pas dans ce pré-bilan : le résultat réel sera différent.
                </li>
                <li>
                  L&apos;impôt sur les sociétés est une estimation : le montant dû est calculé par
                  l&apos;expert-comptable (réintégrations, déficits reportables, crédits d&apos;impôt).
                </li>
                <li>
                  Le bilan (actif, passif, trésorerie, dettes), la liasse fiscale et l&apos;approbation des comptes
                  restent établis et signés par l&apos;expert-comptable à partir de Pennylane, la comptabilité
                  officielle.
                </li>
              </ul>
              {[...new Set(data.warnings)].slice(0, 5).map((w) => (
                <p key={w} className="mt-1 text-xs text-warning">
                  {w}
                </p>
              ))}
            </Alert>
          </section>
        </>
      )}
    </>
  );
}

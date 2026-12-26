import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { LienIci } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { Suspense } from "react";
import { hasPermission } from "@/lib/auth/permissions";
import { LoansCard } from "./loans";
import { requirePage } from "@/lib/auth/session";
import { Money, SIG_ROWS, formatEUR, yearLabel, type Figure, type Period, type Sig } from "@/lib/finance";
import { accountingView, type AccountingView } from "@/lib/services/finance/accounting-balance";
import { Alert, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { ScopeFilter } from "@/components/shell/period-filter";
import { loadScope } from "../../scope-data";
import { lateSalesNotice, salesHolesNotice } from "@/lib/home/late-sales";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Chiffres du comptable" };

const SOURCE = "Balance comptable Pennylane (GET /trial_balance, lecture seule)";

function fig(sig: Sig | null, key: keyof Sig, label: string, period: Period, row?: (typeof SIG_ROWS)[number]): Figure {
  const v = sig ? String(sig[key]) : null;
  return {
    key: `sig_${key}`,
    label,
    value: v,
    unit: "EUR",
    status: v === null ? "missing" : "real_unvalidated",
    reliability: v === null ? "none" : "high",
    formula: row?.hint ?? "",
    sources: [SOURCE],
    period,
    lastSyncAt: null,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    isDemo: false,
    warnings:
      v === null
        ? ["Aucune écriture dans Pennylane sur la période."]
        : [
            "Chiffres du comptable à date : écritures de fin de mois ou d'exercice (stock, amortissements, paie) parfois passées plus tard.",
          ],
  };
}

const eur = (v: string | null) =>
  v === null ? (
    <span className="text-xs text-muted">Donnée manquante</span>
  ) : (
    <span className={Money.of(v).isNegative() ? "text-danger" : ""}>{formatEUR(Money.of(v))}</span>
  );
function evo(cur: string, prev: string | undefined) {
  if (prev === undefined) return null;
  const c = Money.of(cur),
    p = Money.of(prev);
  if (p.isZero()) return null;
  const pct = c.sub(p).amount.div(p.amount.abs()).times(100).toDecimalPlaces(1);
  return (
    <span className={`text-xs ${pct.isZero() ? "text-muted" : pct.isNegative() ? "text-danger" : "text-success"}`}>
      {pct.isNegative() ? "" : "+"}
      {pct.toFixed(1).replace(".", ",")} %
    </span>
  );
}

export default async function AccountantPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("accounting.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { closedDays: true });
  const v: AccountingView | null = scope.error
    ? null
    : await accountingView(s.ctx, scope.establishmentIds, scope.period);
  const names = new Map(scope.establishments.map((e) => [e.id, e.name]));
  const holes = v && salesHolesNotice(v.sales.holes, names);
  const missing = [v && lateSalesNotice(v.sales.late, names), holes && `Aucune vente : ${holes}`].filter(Boolean);
  const y1 = v ? yearLabel(v.previousPeriod) : "",
    y2 = v ? yearLabel(v.previousPeriod2) : "";
  const card = (key: keyof Sig, label: string, emphasis = false) =>
    v && (
      <FigureCard
        key={key}
        figure={fig(
          v.sig,
          key,
          label,
          v.period,
          SIG_ROWS.find((r) => r.key === key),
        )}
        emphasis={emphasis}
        previous={fig(v.sigPrevious, key, label, v.previousPeriod)}
        previousLabel={y1}
        previous2={fig(v.sigPrevious2, key, label, v.previousPeriod2)}
        previous2Label={y2}
      />
    );

  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Chiffres du comptable"
        description="Lus dans Pennylane. Le bilan officiel reste chez l'expert-comptable."
        actions={
          <ScopeFilter
            closedDays
            action="/finance/comptable"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
          />
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}

      {v && !v.connected && (
        <Alert tone="info" title="Pennylane n'est pas relié pour ces établissements.">
          <LienIci className="font-medium text-accent hover:underline" href="/banque/pennylane">
            Relier Pennylane
          </LienIci>
        </Alert>
      )}
      {v?.companies
        .filter((c) => c.error)
        .map((c) => (
          <div key={c.name} className="mb-3">
            <Alert tone="warning" title={`${c.name} : ${c.error}`} />
          </div>
        ))}

      {v?.companies
        .filter((c) => c.gap)
        .map((c) => (
          <div key={c.name} className="mb-3" data-balance-gap>
            <Alert tone="warning" title={`${c.name} : la balance lue ne tombe pas juste`}>
              Débits et crédits diffèrent de {formatEUR(Money.of(c.gap!))}. Il manque sans doute un compte : vérifiez la
              balance dans Pennylane avant d&apos;utiliser ces chiffres.
            </Alert>
          </div>
        ))}

      {v?.sig && (
        <>
          <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-4" data-section="sig-cards">
            <h2 className="sr-only">Chiffres clés</h2>
            {card("chiffreAffaires", "Chiffre d'affaires")}
            {card("ebe", "EBE")}
            {card("rcai", "Résultat avant impôt")}
            {card("resultatNet", "Résultat net", true)}
          </div>

          {/* Côte à côte dès 1 280 px : sur iPad en paysage, la colonne « Écart » sortait de la carte (audit 23/12, tour 9). */}
          <div className="mt-6 grid items-start gap-6 xl:grid-cols-[3fr_2fr]">
            <Card data-section="sig-table">
              <CardTitle hint="Soldes intermédiaires de gestion du plan comptable, calculés depuis la balance Pennylane de la période.">
                Soldes intermédiaires de gestion
              </CardTitle>
              <div className="overflow-x-auto">
                <PhoneTable className={tableClass}>
                  <thead>
                    <tr>
                      <th>Solde</th>
                      <th className="text-right">{yearLabel(v.period)}</th>
                      <th className="text-right">{y1}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {SIG_ROWS.map((r) => (
                      <tr key={r.key} data-sig={r.key} className={r.total ? "font-semibold" : ""}>
                        <td title={r.hint}>{r.label}</td>
                        <td className="num text-right">
                          {eur(String(v.sig![r.key]))}
                          <span className="block">
                            {evo(String(v.sig![r.key]), v.sigPrevious ? String(v.sigPrevious[r.key]) : undefined)}
                          </span>
                        </td>
                        <td className="num text-right text-muted">
                          {v.sigPrevious ? eur(String(v.sigPrevious[r.key])) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
              </div>
            </Card>

            <Card data-section="sig-compare">
              <CardTitle hint="Mêmes dates, mêmes établissements. Un écart vient souvent d'une facture pas encore saisie, de la paie passée en fin de mois ou du stock compté seulement à l'inventaire.">
                Comptable et ALTAIR
              </CardTitle>
              <div className="overflow-x-auto">
                <PhoneTable className={tableClass}>
                  <thead>
                    <tr>
                      <th>
                        <span className="sr-only">Poste</span>
                      </th>
                      <th className="text-right">Comptable</th>
                      <th className="text-right">ALTAIR</th>
                      <th className="text-right">Écart</th>
                    </tr>
                  </thead>
                  <tbody>
                    {v.compare.map((c) => (
                      <tr key={c.key} data-compare={c.key}>
                        <td>{c.label}</td>
                        <td className="num text-right">{eur(c.accountant)}</td>
                        <td className="num text-right text-muted">{eur(c.altair)}</td>
                        <td className="num text-right">{c.diff === null ? "—" : eur(c.diff)}</td>
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
              </div>
              {missing.length > 0 && (
                <p className="mt-2 text-sm" data-missing-sales>
                  <strong className="text-warning">Ventes pas toutes reçues dans ALTAIR.</strong> {missing.join(" ")}{" "}
                  Une partie de l&apos;écart peut venir de là.{" "}
                  <LienIci className="font-medium text-accent hover:underline" href="/ventes">
                    Importer les ventes
                  </LienIci>
                </p>
              )}
              {v.sharedBooks > 0 && (
                <p className="mt-2 text-sm" data-shared-books>
                  La comptabilité lue comprend aussi {pluriel(v.sharedBooks, "autre restaurant", "autres restaurants")}{" "}
                  de la même société, absent{v.sharedBooks > 1 ? "s" : ""} de la colonne ALTAIR : une partie de
                  l&apos;écart vient de là.
                </p>
              )}
              {v.compare
                .filter((c) => c.diff !== null && !Money.of(c.diff).isZero())
                .slice(0, 2)
                .map((c) => (
                  <p key={c.key} className="mt-2 text-sm" data-gap={c.key}>
                    {c.label} : ALTAIR compte{" "}
                    {eur((Money.of(c.diff!).isNegative() ? Money.of(c.diff!).negate() : Money.of(c.diff!)).toFixed())}{" "}
                    de {Money.of(c.diff!).isNegative() ? "moins" : "plus"} que le comptable.
                  </p>
                ))}
              {v.notLinked > 0 && (
                <p className="mt-2 text-xs text-muted">
                  {pluriel(v.notLinked, "établissement")} sans Pennylane lisible laissé{v.notLinked > 1 ? "s" : ""} hors
                  de la comparaison.
                </p>
              )}
              <p className="mt-3 text-xs">
                <Link
                  className="font-medium text-accent hover:underline"
                  href={`/finance/mon-argent?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to })}`}
                >
                  Voir le détail dans Mon argent
                </Link>
              </p>
            </Card>
          </div>
        </>
      )}
      {v?.connected && (
        <Suspense fallback={<p className="mt-6 text-sm text-muted">Lecture des emprunts…</p>}>
          <LoansCard
            ctx={s.ctx}
            establishmentIds={scope.establishmentIds}
            to={scope.period.to}
            canBank={hasPermission(s.ctx, "bank.view")}
          />
        </Suspense>
      )}
      {v?.connected && !v.sig && !v.companies.some((c) => c.error) && (
        <Alert tone="info" title="Aucune écriture dans Pennylane sur la période." />
      )}
    </>
  );
}

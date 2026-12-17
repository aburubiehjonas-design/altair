import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, CalendarClock, Download, FileDown, Moon } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { addDaysIso } from "@/lib/reports/period";
import {
  ESTIMATE_DISCLAIMER,
  IN_PROGRESS_WARNING,
  closingValue,
  sectionColumns,
  type ClosingLine,
} from "@/lib/reports/closing";
import { ReportError, closingReport, type ClosingReport } from "@/lib/services/finance/closing-report";
import { StatusBadge } from "@/components/finance/figure";
import { Alert, Card, EmptyState, Input, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { closingQuery } from "./query";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Rapport de fermeture" };
const btn =
  "inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm lg:h-9";
const small =
  "h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2 lg:h-9";

function Cell({ f, strong = false }: { f: ClosingLine["figure"] | undefined; strong?: boolean }) {
  if (!f) return <td className="num text-right text-muted" />;
  return (
    <td
      className={`num whitespace-nowrap text-right ${strong ? "font-medium" : "text-muted"}`}
      title={f.value === null ? f.warnings[0] : [f.formula, f.sources.join(" ; "), ...f.warnings].join(" · ")}
      data-missing={f.value === null ? "" : undefined}
    >
      {closingValue(f)}
    </td>
  );
}

export default async function ClosingReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("dashboard.view");
  const sp = await searchParams;
  const q = await closingQuery(s.ctx, sp);
  let empty: string | null = q.establishmentId ? null : "Aucun établissement accessible";
  const r: ClosingReport | null = q.establishmentId
    ? await closingReport(s.ctx, q.establishmentId, q.day).catch((e) => {
        if (e instanceof ReportError) {
          empty = e.message;
          return null;
        }
        throw e;
      })
    : null;
  const manage = hasPermission(s.ctx, "reports.manage");
  const many = q.scope.establishments.length > 1;
  const nav = (day: string) =>
    `/rapports/fermeture?${new URLSearchParams({ ...(q.establishmentId ? { e: q.establishmentId } : {}), jour: day })}`;

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Pilotage"
        title="Rapport de fermeture"
        description="La journée d'un établissement en une page : ventes importées, stocks, HACCP, tâches, pointage, avis, échéances et brouillons à valider, comparés à la veille et à l'an dernier."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/rapports" className={btn}>
              <ArrowLeft className="h-4 w-4" aria-hidden />
              Rapports
            </Link>
            {r && (
              <>
                <Link href={`/rapports/fermeture/flash?${q.qs}`} className={btn}>
                  <Moon className="h-4 w-4" aria-hidden />
                  Aperçu du Flash
                </Link>
                <a href={`/rapports/fermeture/pdf?${q.qs}`} target="_blank" rel="noopener" className={btn}>
                  <FileDown className="h-4 w-4" aria-hidden />
                  Voir le PDF
                </a>
                <a href={`/rapports/fermeture/pdf?${q.qs}&dl=1`} className={btn}>
                  <Download className="h-4 w-4" aria-hidden />
                  Télécharger
                </a>
                {manage && (
                  <Link
                    href={`/rapports?${new URLSearchParams({ type: "fermeture", ...(q.establishmentId ? { e: q.establishmentId } : {}) })}#envoi`}
                    className={btn}
                    data-closing-schedule
                  >
                    <CalendarClock className="h-4 w-4" aria-hidden />
                    Programmer l&apos;envoi quotidien
                  </Link>
                )}
              </>
            )}
          </div>
        }
      />

      <form
        method="get"
        action="/rapports/fermeture"
        className="mb-3 flex flex-wrap items-end gap-2"
        aria-label="Choisir la journée et l'établissement"
      >
        {many && (
          <div>
            <label htmlFor="f-e" className="mb-1.5 block text-meta font-medium text-fg/90">
              Établissement
            </label>
            <Select id="f-e" name="e" defaultValue={q.establishmentId ?? ""} className="h-11 min-w-48 text-meta lg:h-9">
              {q.scope.establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        {!many && q.establishmentId && <input type="hidden" name="e" value={q.establishmentId} />}
        <div>
          <label htmlFor="f-jour" className="mb-1.5 block text-meta font-medium text-fg/90">
            Journée
          </label>
          <Input
            id="f-jour"
            type="date"
            name="jour"
            defaultValue={q.day}
            max={q.today}
            className="h-11 text-meta lg:h-9"
            required
          />
        </div>
        <SubmitOnChange />
        <button type="submit" className={small}>
          Afficher
        </button>
        <Link href={nav(addDaysIso(q.day, -1))} className={`${small} inline-flex items-center`} data-closing-prev>
          Veille
        </Link>
        {q.day < q.today && (
          <Link href={nav(addDaysIso(q.day, 1))} className={`${small} inline-flex items-center`} data-closing-next>
            Jour suivant
          </Link>
        )}
      </form>
      {q.invalidDay && <p className="mb-3 text-xs text-warning">Date invalide ou future : journée du jour affichée.</p>}

      {!r ? (
        <EmptyState title={empty ?? "Rapport indisponible"}>
          Demandez à la direction d&apos;ajuster vos accès si besoin.
        </EmptyState>
      ) : (
        <div className="min-w-0 space-y-6">
          <div>
            <h2 className="text-lead font-bold text-fg first-letter:uppercase" data-closing-label>
              {r.label}
            </h2>
            <p className="text-xs text-muted">
              {r.establishment.name} · comparaisons : veille (J-1), même jour de la semaine un an avant (N-1, jour) et,
              pour les ventes, même date un an avant (N-1, date). {ESTIMATE_DISCLAIMER}
            </p>
          </div>
          {r.isDemo && (
            <Alert tone="demo" title="Organisation de démonstration">
              Données fictives.
            </Alert>
          )}
          {r.inProgress && (
            <Alert tone="warning" title={IN_PROGRESS_WARNING}>
              La journée n&apos;est pas terminée : chaque chiffre est provisoire et changera d&apos;ici la fermeture.
            </Alert>
          )}

          {r.sections.map((sec) => {
            const cols = sectionColumns(sec);
            return (
              <Card key={sec.code} className="min-w-0 overflow-x-auto p-0" data-closing-section={sec.code}>
                <h3 className="mb-3 text-body font-semibold text-fg">{sec.title}</h3>
                {sec.lines.length > 0 && (
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <th>Indicateur</th>
                        <th className="!text-right">Jour</th>
                        {cols.map((c) => (
                          <th key={c.key} className="!text-right">
                            {c.label}
                          </th>
                        ))}
                        <th>Statut</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sec.lines.map((l) => (
                        <tr key={l.figure.key} data-closing-line={l.figure.key}>
                          <td className="min-w-[14rem]">{l.figure.label}</td>
                          <Cell f={l.figure} strong />
                          {cols.map((c) => (
                            <Cell key={c.key} f={l[c.key]} />
                          ))}
                          <td className="text-xs text-muted">
                            <span title={l.figure.formula}>
                              <StatusBadge status={l.figure.status} />
                            </span>
                            {l.figure.value === null && l.figure.warnings[0] && (
                              <span className="mt-1 block">{l.figure.warnings[0]}</span>
                            )}
                            {l.change?.text && <span className="mt-1 block">vs J-1 : {l.change.text}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {sec.tables.map((t) => (
                  <div key={t.title} className="pb-2 pt-4">
                    <h4 className="mb-1 text-sm font-medium">{t.title}</h4>
                    {t.rows.length ? (
                      <div className="overflow-x-auto">
                        <table className={tableClass}>
                          <thead>
                            <tr>
                              {t.columns.map((c, i) => (
                                <th key={c} className={i ? "!text-right" : undefined}>
                                  {c}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {t.rows.map((row, i) => (
                              <tr key={i}>
                                {row.map((c, j) => (
                                  <td key={j} className={j ? "num text-right" : "min-w-[12rem]"}>
                                    {c}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="text-xs text-muted">Donnée manquante : {t.empty ?? "aucune ligne"}</p>
                    )}
                  </div>
                ))}
                {sec.notes.length > 0 && (
                  <ul className="space-y-1 pt-3 text-xs text-muted">
                    {sec.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                )}
                {sec.code === "brouillons" && (
                  <p className="pt-3 text-xs">
                    <Link href="/automatisations/brouillons" className="text-accent hover:underline">
                      Ouvrir les brouillons à valider
                    </Link>
                  </p>
                )}
              </Card>
            );
          })}
          {r.hiddenSections.length > 0 && (
            <p className="text-xs text-muted" data-closing-hidden>
              Sections non accessibles avec votre rôle : {r.hiddenSections.join(", ")}.
            </p>
          )}
        </div>
      )}
    </>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { Download } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { HISTORY_MODULES, haccpHistory, isHistoryModule } from "@/lib/services/haccp/haccp-history";
import { Alert, Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { ScopeFilter } from "@/components/shell/period-filter";
import { loadScope } from "../../scope-data";
import { fmtDateTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { Pager } from "@/components/ui/pager";

/** VIS-06 : 100 lignes par page (12 mois × plusieurs équipements ne font plus une page de 19 000 px). */
const PAGE_SIZE = 100;

export const metadata: Metadata = { title: "Historique HACCP" };

export default async function HaccpHistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]) ?? "";
  const scope = await loadScope(s.ctx, sp);
  const m = isHistoryModule(one("m")) ? (one("m") as (typeof HISTORY_MODULES)[number]["code"]) : "temperatures";
  const mod = HISTORY_MODULES.find((x) => x.code === m)!;
  const q = one("q").trim().slice(0, 80);
  const rows = await haccpHistory(s.ctx, scope.establishmentIds, m, scope.period, q || null);
  const active = rows.filter((r) => !r.cancelledAt);
  const base = { e: scope.selection, from: scope.period.from, to: scope.period.to };
  const href = (o: Record<string, string>) =>
    `/haccp/historique?${new URLSearchParams({ ...base, m, ...(q ? { q } : {}), ...o })}`;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(one("p"), 10) || 1));
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Historique"
        description="Tous les enregistrements HACCP d'une période, module par module : recherche et export Excel. Un enregistrement annulé reste visible avec son motif."
        actions={
          <ScopeFilter
            action="/haccp/historique"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
            hidden={{ m, ...(q ? { q } : {}) }}
          />
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      <nav aria-label="Module" className="mb-4 flex flex-wrap gap-2">
        {HISTORY_MODULES.map((x) => (
          <Link
            key={x.code}
            href={`/haccp/historique?${new URLSearchParams({ ...base, m: x.code })}`}
            aria-current={x.code === m ? "page" : undefined}
            className={`inline-flex min-h-10 items-center rounded-full border px-4 text-sm font-medium ${x.code === m ? "border-accent bg-accent-soft text-fg" : "border-border text-muted hover:border-accent"}`}
          >
            {x.label}
          </Link>
        ))}
      </nav>
      <form method="get" action="/haccp/historique" className="mb-4 flex flex-wrap items-end gap-2">
        <input type="hidden" name="e" value={scope.selection} />
        <input type="hidden" name="from" value={scope.period.from} />
        <input type="hidden" name="to" value={scope.period.to} />
        <input type="hidden" name="m" value={m} />
        <div className="min-w-0 flex-1">
          <label htmlFor="h-q" className="mb-1.5 block text-meta font-medium text-fg">
            Recherche
          </label>
          <input
            id="h-q"
            name="q"
            defaultValue={q}
            maxLength={80}
            placeholder={mod.search}
            className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
          />
        </div>
        <button
          type="submit"
          className="h-10 rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white"
        >
          Rechercher
        </button>
        <a
          href={`/haccp/historique/export?${new URLSearchParams({ ...base, m, ...(q ? { q } : {}) })}`}
          className="inline-flex h-10 items-center gap-2 rounded-btn border border-border px-3 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"
        >
          <Download className="h-4 w-4" aria-hidden />
          Export Excel
        </a>
      </form>
      <Card>
        <p className="mb-3 text-xs text-muted">
          {mod.label} · {pluriel(active.length, "enregistrement")}
          {active.some((r) => r.conform === false)
            ? ` · ${active.filter((r) => r.conform === false).length} non conforme(s)`
            : ""}
          {rows.length > active.length ? ` · ${pluriel(rows.length - active.length, "annulé")}` : ""}
        </p>
        {!rows.length ? (
          <EmptyState title="Aucun résultat">
            {q ? (
              <>
                Rien ne correspond à « {q} » sur la période.{" "}
                <Link href={href({ q: "" })} className="text-accent hover:underline">
                  Effacer la recherche
                </Link>
              </>
            ) : (
              "Donnée manquante : aucun enregistrement sur la période."
            )}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Date et heure</th>
                  <th>Élément</th>
                  <th>Valeur</th>
                  <th>Conformité</th>
                  <th>Fait par</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className={r.cancelledAt ? "opacity-50" : undefined}>
                    <td className="num whitespace-nowrap">
                      {fmtDateTime(r.at)}
                      {scope.establishments.length > 1 && <p className="text-xs text-muted">{r.establishmentName}</p>}
                    </td>
                    <td>
                      {r.item}
                      {r.detail && <p className="text-xs text-muted">{r.detail}</p>}
                    </td>
                    <td className="num">{r.value || "—"}</td>
                    <td>
                      {r.conform === null ? (
                        <span className="text-xs text-muted">—</span>
                      ) : r.conform ? (
                        <Badge tone="success">Conforme</Badge>
                      ) : (
                        <Badge tone="danger">Non conforme</Badge>
                      )}
                      {r.action && <p className="mt-1 max-w-64 text-xs text-muted">Action : {r.action}</p>}
                      {r.comment && <p className="mt-1 max-w-64 text-xs text-muted">{r.comment}</p>}
                      {r.cancelledAt && (
                        <p className="mt-1 text-xs">
                          <Badge>annulé</Badge> {r.cancelReason}
                        </p>
                      )}
                    </td>
                    <td className="text-xs">{r.by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager
          className="mt-4"
          page={page}
          pages={pages}
          label="Pages de l'historique"
          href={(n) => (n === 1 ? href({}) : href({ p: String(n) }))}
        />
      </Card>
    </>
  );
}

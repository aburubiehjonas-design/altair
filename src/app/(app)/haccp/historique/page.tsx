import { StagedRows } from "@/components/ui/staged-rows";
import type { Metadata } from "next";
import Link from "next/link";
import { Download } from "lucide-react";
import { insecable } from "@/lib/format/espaces";
import { requirePage } from "@/lib/auth/session";
import {
  filtreNonConformes,
  HISTORY_MODULES,
  haccpHistoryPage,
  isHistoryModule,
} from "@/lib/services/haccp/haccp-history";
import { Alert, Badge, Card, EmptyState, PageHeader, tableClass, SEARCH_INPUT } from "@/components/ui/primitives";
import { PhoneMore } from "@/components/ui/phone-more";
import { ScopeFilter } from "@/components/shell/period-filter";
import { serviceDay } from "@/lib/haccp/service-time";
import { loadScope } from "../../scope-data";
import { fmtDateTime } from "@/lib/format/date-heure";
import { nombre } from "@/lib/format/nombre";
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
  const scope = await loadScope(s.ctx, sp, { today: serviceDay(new Date()), trenteJours: true });
  const m = isHistoryModule(one("m")) ? (one("m") as (typeof HISTORY_MODULES)[number]["code"]) : "temperatures";
  const mod = HISTORY_MODULES.find((x) => x.code === m)!;
  const q = one("q").trim().slice(0, 80);
  const veutNc = one("nc") === "1";
  const nc = veutNc && filtreNonConformes(m);
  const h = await haccpHistoryPage(s.ctx, scope.establishmentIds, m, scope.period, {
    q: q || null,
    page: one("p"),
    size: PAGE_SIZE,
    nc,
  });
  const { shown, page, pages } = h;
  const base = { e: scope.selection, from: scope.period.from, to: scope.period.to };
  const filtres = { m, ...(q ? { q } : {}), ...(nc ? { nc: "1" } : {}) };
  const href = (o: Record<string, string>) => `/haccp/historique?${new URLSearchParams({ ...base, ...filtres, ...o })}`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Historique"
        description="Tous les enregistrements HACCP d'une période, module par module : recherche et export Excel. Un enregistrement annulé reste visible avec son motif."
        actions={
          <ScopeFilter
            today={serviceDay(new Date())}
            action="/haccp/historique"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
            hidden={filtres}
          />
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      {/* Téléphone (v0.680) : les registres sur une ligne qui défile, au lieu de 4 lignes de pastilles. */}
      <nav
        aria-label="Module"
        className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0"
      >
        {HISTORY_MODULES.map((x) => (
          <Link
            key={x.code}
            href={`/haccp/historique?${new URLSearchParams({ ...base, m: x.code, ...(veutNc ? { nc: "1" } : {}) })}`}
            aria-current={x.code === m ? "page" : undefined}
            className={`inline-flex min-h-10 shrink-0 items-center whitespace-nowrap rounded-full border px-4 text-sm font-medium ${x.code === m ? "border-accent bg-accent-soft text-fg max-sm:order-first" : "border-border text-muted hover:border-accent"}`}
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
        {nc && <input type="hidden" name="nc" value="1" />}
        <div className="min-w-0 flex-1">
          <label htmlFor="h-q" className="mb-1.5 block text-meta font-medium text-fg">
            Recherche
          </label>
          <input
            id="h-q"
            name="q"
            {...SEARCH_INPUT}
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
        {filtreNonConformes(m) && (
          <Link
            href={href({ nc: nc ? "" : "1" })}
            data-history-nc
            className="inline-flex min-h-11 basis-full items-center text-meta font-semibold text-accent underline underline-offset-2 sm:min-h-10 sm:basis-auto"
          >
            {nc ? "Voir tous les enregistrements" : "Voir les non conformes seulement"}
          </Link>
        )}
      </form>
      <Card id="registre" className="scroll-mt-20">
        <div className="mb-3 flex items-center justify-between gap-3">
          <p className="text-xs text-muted">
            {mod.label} · {pluriel(nombre(h.active), "enregistrement")}
            {h.nonConform ? ` · ${pluriel(h.nonConform, "non conforme", "non conformes")}` : ""}
            {h.ecarts !== null ? ` (${pluriel(h.ecarts, "écart")}, une panne suivie par une sonde compte pour un)` : ""}
            {h.imported ? ` · dont ${pluriel(h.imported, "importé")} d'un autre logiciel` : ""}
            {h.cancelled ? ` · ${pluriel(h.cancelled, "annulé")}` : ""}
            {h.cut && (
              <span className="block font-medium text-warning" data-history-cut>
                Seuls les {nombre(h.cut)} plus récents sont lus ici. Choisissez une période plus courte ou l&apos;export
                pour voir les autres.
              </span>
            )}
          </p>
          <a
            href={`/haccp/historique/export?${new URLSearchParams({ ...base, ...filtres })}`}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg hover:border-border-strong hover:bg-surface-2"
          >
            <Download className="h-4 w-4" aria-hidden />
            Export Excel
          </a>
        </div>
        {!shown.length ? (
          <EmptyState title="Aucun résultat">
            {q ? (
              <>
                Rien ne correspond à « {q} » sur la période.{" "}
                <Link href={href({ q: "" })} className="text-accent underline underline-offset-2">
                  Effacer la recherche
                </Link>
              </>
            ) : nc ? (
              "Aucune non-conformité sur la période."
            ) : (
              "Rien pour l'instant : aucun enregistrement sur la période."
            )}
          </EmptyState>
        ) : (
          <>
            {/* Téléphone (v0.680) : une ligne par enregistrement au lieu d'un tableau où chaque nom passe sur 4 lignes. */}
            <PhoneMore count={shown.length} tablet partout>
              <ul className="divide-y divide-border sm:hidden" data-history-list>
                <StagedRows
                  first={20}
                  rows={shown.map((r) => (
                    <li key={r.id} className={`py-3 ${r.cancelledAt ? "ligne-annulee" : ""}`}>
                      {/* Tour 254 : une valeur longue passe sous le nom, elle ne l'écrase plus à une lettre par ligne. */}
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <p className="min-w-0 grow basis-40 font-medium text-fg">{r.item}</p>
                        <p className="num max-w-full font-semibold text-fg">{insecable(r.value || "—")}</p>
                      </div>
                      {(r.shownDetail ?? r.detail) && (
                        <p className="text-xs text-muted">{insecable(r.shownDetail ?? r.detail)}</p>
                      )}
                      <p className="mt-0.5 text-xs text-muted">
                        <span className="num">
                          {r.hasTime === false ? fmtDateTime(r.at).slice(0, 10) : fmtDateTime(r.at)}
                        </span>
                        {scope.establishmentIds.length > 1 && ` · ${r.establishmentName}`}
                        {r.by && ` · ${r.by}`}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                        {r.imported && <Badge tone="info">Importé</Badge>}
                        {r.conform === null ? null : r.conform ? (
                          <Badge tone="success">Conforme</Badge>
                        ) : (
                          <Badge tone="danger">Non conforme</Badge>
                        )}
                      </p>
                      {r.problem && <p className="mt-1 text-xs text-muted">Problème&nbsp;: {insecable(r.problem)}</p>}
                      {r.action && <p className="mt-1 text-xs text-muted">Action&nbsp;: {r.action}</p>}
                      {r.comment && <p className="mt-1 text-xs text-muted">{r.comment}</p>}
                      {r.late && <p className="mt-1 text-xs text-warning first-letter:uppercase">{r.late}</p>}
                      {r.cancelledAt && (
                        <p className="mt-1 text-xs">
                          <Badge>Annulé</Badge> {r.cancelReason}
                        </p>
                      )}
                    </li>
                  ))}
                />
              </ul>
              <div className="hidden overflow-x-auto sm:block">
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
                    <StagedRows
                      first={20}
                      rows={shown.map((r) => (
                        <tr key={r.id} className={r.cancelledAt ? "ligne-annulee" : undefined}>
                          <td className="num whitespace-nowrap">
                            {r.hasTime === false ? fmtDateTime(r.at).slice(0, 10) : fmtDateTime(r.at)}
                            {scope.establishmentIds.length > 1 && (
                              <p className="text-xs text-muted">{r.establishmentName}</p>
                            )}
                          </td>
                          <td>
                            {r.item}
                            {(r.shownDetail ?? r.detail) && (
                              <p className="text-xs text-muted">{insecable(r.shownDetail ?? r.detail)}</p>
                            )}
                          </td>
                          <td className="num whitespace-nowrap">{insecable(r.value || "—")}</td>
                          <td>
                            {r.conform === null ? (
                              <span className="text-xs text-muted">—</span>
                            ) : r.conform ? (
                              <Badge tone="success">Conforme</Badge>
                            ) : (
                              <Badge tone="danger">Non conforme</Badge>
                            )}
                            {r.problem && (
                              <p className="mt-1 max-w-64 text-xs text-muted">Problème&nbsp;: {insecable(r.problem)}</p>
                            )}
                            {r.action && <p className="mt-1 max-w-64 text-xs text-muted">Action&nbsp;: {r.action}</p>}
                            {r.comment && <p className="mt-1 max-w-64 text-xs text-muted">{r.comment}</p>}
                            {r.late && (
                              <p className="mt-1 max-w-64 text-xs text-warning first-letter:uppercase">{r.late}</p>
                            )}
                            {r.cancelledAt && (
                              <p className="mt-1 text-xs">
                                <Badge>Annulé</Badge> {r.cancelReason}
                              </p>
                            )}
                          </td>
                          <td className="text-xs">
                            {r.by}
                            {r.imported && (
                              <p className="mt-1">
                                <Badge tone="info">Importé</Badge>
                              </p>
                            )}
                          </td>
                        </tr>
                      ))}
                    />
                  </tbody>
                </table>
              </div>
            </PhoneMore>
          </>
        )}
        <Pager
          className="mt-4"
          page={page}
          pages={pages}
          label="Pages de l'historique"
          href={(n) => `${n === 1 ? href({}) : href({ p: String(n) })}#registre`}
        />
      </Card>
    </>
  );
}

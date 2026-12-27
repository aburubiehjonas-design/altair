import { Ensuite } from "@/components/ui/ensuite";
import { StagedRows } from "@/components/ui/staged-rows";
import type { Metadata } from "next";
import { insecable } from "@/lib/format/espaces";
import { lateEntryText } from "@/lib/haccp/offline-time";
import { LienIci } from "@/components/ui/lien-ici";
import { Download } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { listReadings, readingCounts } from "@/lib/services/haccp/haccp-temperatures";
import { equipmentKindLabel, formatRange, formatTemperature } from "@/lib/haccp/rules";
import { Alert, Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PhoneMore } from "@/components/ui/phone-more";
import { ScopeFilter } from "@/components/shell/period-filter";
import { serviceDay } from "@/lib/haccp/service-time";
import { loadScope } from "../../scope-data";
import { cancelReadingAction } from "../actions";
import { CancelForm } from "../cancel-form";
import { fmtDateTime } from "@/lib/format/date-heure";
import { nombre } from "@/lib/format/nombre";
import { pluriel } from "@/lib/format/pluriel";
import { Pager } from "@/components/ui/pager";
import { pageDemandee } from "@/lib/format/pagination";

/** VIS-06 : 100 relevés par page. */
const PAGE_SIZE = 100;

export const metadata: Metadata = { title: "Historique des températures" };

export default async function TemperaturesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]) ?? "";
  const scope = await loadScope(s.ctx, sp, { today: serviceDay(new Date()) });
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const equipmentId = one("eq") || null;
  const nc = one("nc") === "1";
  const filter = { equipmentId, nonConformOnly: nc };
  const [n, eqs] = await Promise.all([
    readingCounts(s.ctx, scope.establishmentIds, scope.period, filter),
    listEquipment(s.ctx, scope.establishmentIds, { includeArchived: true }),
  ]);
  const { page, pages, debut } = pageDemandee(one("p"), n.total, PAGE_SIZE);
  const shown = await listReadings(s.ctx, scope.establishmentIds, scope.period, {
    ...filter,
    limit: PAGE_SIZE,
    offset: debut,
  });
  const qs = new URLSearchParams({
    e: scope.selection,
    from: scope.period.from,
    to: scope.period.to,
    ...(equipmentId ? { eq: equipmentId } : {}),
    ...(nc ? { nc: "1" } : {}),
  }).toString();
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Historique des températures"
        description="Historique complet des relevés. Un relevé ne se modifie pas : en cas d'erreur, il est annulé avec un motif et reste visible."
        actions={
          <ScopeFilter
            today={serviceDay(new Date())}
            action="/haccp/temperatures"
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
      <form method="get" action="/haccp/temperatures" className="mb-4 flex flex-wrap items-end gap-2">
        <input type="hidden" name="e" value={scope.selection} />
        <input type="hidden" name="from" value={scope.period.from} />
        <input type="hidden" name="to" value={scope.period.to} />
        <div>
          <label htmlFor="t-eq" className="mb-1 block text-xs text-muted">
            Équipement
          </label>
          <select
            id="t-eq"
            name="eq"
            defaultValue={equipmentId ?? ""}
            className="h-10 min-w-48 rounded-btn border border-border px-3 pr-8 text-meta text-fg shadow-xs"
          >
            <option value="">Tous</option>
            {eqs.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
                {e.archivedAt ? " (archivé)" : ""}
              </option>
            ))}
          </select>
        </div>
        <label className="flex min-h-11 items-center gap-2 px-1 text-meta font-medium text-fg">
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 appearance-none rounded-md border-2 border-border-strong bg-field checked:border-accent checked:bg-accent checked:shadow-[inset_0_0_0_3px_var(--field)]"
            name="nc"
            value="1"
            defaultChecked={nc}
          />
          Hors plage seulement
        </label>
        <button
          type="submit"
          className="h-10 rounded-btn border border-border px-3 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"
        >
          Filtrer
        </button>
        <a
          href={`/haccp/temperatures/export?${qs}`}
          className="ml-auto inline-flex h-10 items-center gap-2 rounded-btn border border-border px-3 text-sm hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"
        >
          <Download className="h-4 w-4" aria-hidden />
          Export Excel
        </a>
      </form>
      <Card id="registre" className="scroll-mt-20">
        <p className="mb-3 text-xs text-muted">
          {pluriel(nombre(n.total - n.cancelled), "relevé")} · {nombre(n.nonConform)} hors plage
          {n.cancelled ? ` · ${pluriel(n.cancelled, "annulé")}` : ""}
        </p>
        {!n.total ? (
          <EmptyState title="Aucun relevé sur la période">
            Rien pour l&apos;instant&nbsp;: aucun relevé n&apos;a été enregistré sur ces dates.{" "}
            <LienIci href="/haccp/releves" className="text-accent underline underline-offset-2">
              Faire les relevés
            </LienIci>
          </EmptyState>
        ) : (
          <>
            {/* Appli HACCP, tour 2 : au téléphone, la température et la conformité étaient hors de l'écran, à droite. */}
            <PhoneMore count={shown.length} tablet partout>
              <ul className="divide-y divide-border sm:hidden" data-readings-list>
                <StagedRows
                  first={20}
                  rows={shown.map(({ reading: r, equipmentName, establishmentName, by }) => (
                    <li key={r.id} className={`py-3 ${r.cancelledAt ? "ligne-annulee" : ""}`}>
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="min-w-0 font-medium text-fg">{equipmentName}</p>
                        <p className={`num shrink-0 font-semibold ${r.conform ? "text-fg" : "text-danger"}`}>
                          {formatTemperature(r.temperature)}
                        </p>
                      </div>
                      <p className="mt-0.5 text-xs text-muted">
                        <span className="num">{fmtDateTime(r.readAt)}</span>
                        {scope.establishmentIds.length > 1 && ` · ${establishmentName}`}
                        {by && ` · ${by}`}
                      </p>
                      <div className="mt-1 flex items-start justify-between gap-2">
                        <p className="flex flex-wrap items-center gap-1.5">
                          {r.conform ? <Badge tone="success">Conforme</Badge> : <Badge tone="danger">Hors plage</Badge>}
                          {lateEntryText(r.readAt, r.createdAt) && <Badge tone="warning">En retard</Badge>}
                        </p>
                        {canManage && !r.cancelledAt && (
                          // C01-243 : à droite du badge ; seul sur sa ligne, « Annuler » allongeait chaque relevé de 44 px.
                          <div className="-my-2.5 shrink-0">
                            <CancelForm
                              id={r.id}
                              action={cancelReadingAction}
                              quoi={`${equipmentName}, ${fmtDateTime(r.readAt)}`}
                            />
                          </div>
                        )}
                      </div>
                      {!r.conform && (
                        <p className="mt-1 text-xs text-muted">
                          Plage&nbsp;: {insecable(formatRange(r.tempMin, r.tempMax))}
                        </p>
                      )}
                      {r.correctiveAction && (
                        <p className="mt-1 text-xs text-muted">Action&nbsp;: {r.correctiveAction}</p>
                      )}
                      {r.comment && <p className="mt-1 text-xs text-muted">{r.comment}</p>}
                      {(r.enteredOffline || lateEntryText(r.readAt, r.createdAt)) && (
                        <p className="mt-1 text-xs text-muted">
                          {[
                            r.enteredOffline && "Saisi hors ligne (heure de l'appareil)",
                            lateEntryText(r.readAt, r.createdAt),
                          ]
                            .filter(Boolean)
                            .join(", ")}
                        </p>
                      )}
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
                <Ensuite telephone>
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <th>Date et heure</th>
                        <th>Équipement</th>
                        <th className="text-right">Température</th>
                        <th>Plage</th>
                        <th>Conformité</th>
                        <th>Fait par</th>
                        <th>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <StagedRows
                        first={20}
                        rows={shown.map(({ reading: r, equipmentName, equipmentKind, establishmentName, by }) => (
                          <tr key={r.id} className={r.cancelledAt ? "ligne-annulee" : undefined}>
                            <td className="num whitespace-nowrap">
                              {fmtDateTime(r.readAt)}
                              {scope.establishmentIds.length > 1 && (
                                <p className="text-xs text-muted">{establishmentName}</p>
                              )}
                            </td>
                            <td>
                              {equipmentName}
                              <p className="text-xs text-muted">{equipmentKindLabel(equipmentKind)}</p>
                            </td>
                            <td
                              className={`num whitespace-nowrap text-right font-medium ${r.conform ? "" : "text-danger"}`}
                            >
                              {formatTemperature(r.temperature)}
                            </td>
                            <td className="whitespace-nowrap text-xs text-muted">
                              {formatRange(r.tempMin, r.tempMax).replaceAll(" ", "\u00a0")}
                            </td>
                            <td>
                              {r.conform ? (
                                <Badge tone="success">Conforme</Badge>
                              ) : (
                                <Badge tone="danger">Hors plage</Badge>
                              )}
                              {r.correctiveAction && (
                                <p className="mt-1 max-w-64 text-xs text-muted">Action&nbsp;: {r.correctiveAction}</p>
                              )}
                              {r.comment && <p className="mt-1 max-w-64 text-xs text-muted">{r.comment}</p>}
                              {lateEntryText(r.readAt, r.createdAt) ? (
                                <p className="mt-1 text-xs text-warning">
                                  {r.enteredOffline ? "Saisi hors ligne (heure de l'appareil), " : ""}
                                  {lateEntryText(r.readAt, r.createdAt)}
                                </p>
                              ) : (
                                r.enteredOffline && (
                                  <p className="mt-1 text-xs text-muted">Saisi hors ligne (heure de l&apos;appareil)</p>
                                )
                              )}
                              {r.cancelledAt && (
                                <p className="mt-1 text-xs">
                                  <Badge>Annulé</Badge> {r.cancelReason}
                                </p>
                              )}
                            </td>
                            <td className="text-xs">{by}</td>
                            <td className="text-right">
                              {canManage && !r.cancelledAt && (
                                <CancelForm
                                  id={r.id}
                                  action={cancelReadingAction}
                                  quoi={`${equipmentName}, ${fmtDateTime(r.readAt)}`}
                                />
                              )}
                            </td>
                          </tr>
                        ))}
                      />
                    </tbody>
                  </table>
                </Ensuite>
              </div>
            </PhoneMore>
          </>
        )}
        <Pager
          className="mt-4"
          page={page}
          pages={pages}
          label="Pages des relevés"
          href={(n) => `/haccp/temperatures?${qs}${n === 1 ? "" : `&p=${n}`}#registre`}
        />
      </Card>
    </>
  );
}

import type { Metadata } from "next";
import { lateEntryText } from "@/lib/haccp/offline-time";
import Link from "next/link";
import { PhoneMore } from "@/components/ui/phone-more";
import { Download } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEquipment, listReadings } from "@/lib/services/haccp/haccp";
import { equipmentKindLabel, formatRange, formatTemperature } from "@/lib/haccp/rules";
import { Alert, Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { ScopeFilter } from "@/components/shell/period-filter";
import { loadScope } from "../../scope-data";
import { cancelReadingAction } from "../actions";
import { CancelForm } from "../cancel-form";
import { fmtDateTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { Pager } from "@/components/ui/pager";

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
  const scope = await loadScope(s.ctx, sp);
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const equipmentId = one("eq") || null;
  const nc = one("nc") === "1";
  const [rows, eqs] = await Promise.all([
    listReadings(s.ctx, scope.establishmentIds, scope.period, { equipmentId, nonConformOnly: nc }),
    listEquipment(s.ctx, scope.establishmentIds, { includeArchived: true }),
  ]);
  const active = rows.filter((r) => !r.reading.cancelledAt);
  const qs = new URLSearchParams({
    e: scope.selection,
    from: scope.period.from,
    to: scope.period.to,
    ...(equipmentId ? { eq: equipmentId } : {}),
    ...(nc ? { nc: "1" } : {}),
  }).toString();
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(one("p"), 10) || 1));
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Historique des températures"
        description="Historique complet des relevés. Un relevé ne se modifie pas : en cas d'erreur, il est annulé avec un motif et reste visible."
        actions={
          <ScopeFilter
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
        <label className="flex h-9 items-center gap-2 px-1 text-meta font-medium text-fg">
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
          Export CSV
        </a>
      </form>
      <Card>
        <p className="mb-3 text-xs text-muted">
          {pluriel(active.length, "relevé")} · {active.filter((r) => !r.reading.conform).length} hors plage
          {rows.length > active.length ? ` · ${pluriel(rows.length - active.length, "annulé")}` : ""}
        </p>
        {!rows.length ? (
          <EmptyState title="Aucun relevé sur la période">
            Rien pour l&apos;instant : aucun relevé n&apos;a été enregistré.{" "}
            <Link href="/haccp/releves" className="text-accent underline underline-offset-2">
              Faire les relevés
            </Link>
          </EmptyState>
        ) : (
          <>
            {/* Téléphone (audit 360° C01-007) : la température sortait de l'écran dans le tableau ; une ligne par relevé. */}
            <div className="sm:hidden">
              <PhoneMore key={`${qs}-${page}`} count={shown.length}>
                <ul className="divide-y divide-border" data-readings-list>
                  {shown.map(({ reading: r, equipmentName, establishmentName, by }) => {
                    const late = lateEntryText(r.readAt, r.createdAt);
                    return (
                      <li key={r.id} className={`py-3 ${r.cancelledAt ? "opacity-50" : ""}`}>
                        <div className="flex items-baseline justify-between gap-3">
                          <p className="min-w-0 font-medium text-fg">{equipmentName}</p>
                          <p className={`num shrink-0 font-semibold ${r.conform ? "text-fg" : "text-danger"}`}>
                            {formatTemperature(r.temperature)}
                          </p>
                        </div>
                        <p className="text-xs text-muted">
                          <span className="num">{fmtDateTime(r.readAt)}</span>
                          {scope.establishments.length > 1 && ` · ${establishmentName}`} · {by}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                          {r.conform ? <Badge tone="success">Conforme</Badge> : <Badge tone="danger">Hors plage</Badge>}
                          <span>Plage {formatRange(r.tempMin, r.tempMax)}</span>
                          {late && <Badge tone="warning">en retard</Badge>}
                          {canManage && !r.cancelledAt && (
                            <span className="ml-auto">
                              <CancelForm id={r.id} action={cancelReadingAction} />
                            </span>
                          )}
                        </div>
                        {r.correctiveAction && <p className="mt-1 text-xs text-muted">Action : {r.correctiveAction}</p>}
                        {r.comment && <p className="mt-1 text-xs text-muted">{r.comment}</p>}
                        {(late || r.enteredOffline) && (
                          <p className="mt-1 text-xs text-muted">
                            {[r.enteredOffline && "Saisi hors ligne (heure de l'appareil)", late]
                              .filter(Boolean)
                              .join(", ")}
                          </p>
                        )}
                        {r.cancelledAt && (
                          <p className="mt-1 text-xs">
                            <Badge>annulé</Badge> {r.cancelReason}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </PhoneMore>
            </div>
            <div className="hidden overflow-x-auto sm:block">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Date et heure</th>
                    <th>Équipement</th>
                    <th className="text-right">Température</th>
                    <th>Plage</th>
                    <th>Conformité</th>
                    <th>Fait par</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(({ reading: r, equipmentName, equipmentKind, establishmentName, by }) => (
                    <tr key={r.id} className={r.cancelledAt ? "opacity-50" : undefined}>
                      <td className="num whitespace-nowrap">
                        {fmtDateTime(r.readAt)}
                        {scope.establishments.length > 1 && <p className="text-xs text-muted">{establishmentName}</p>}
                      </td>
                      <td>
                        {equipmentName}
                        <p className="text-xs text-muted">{equipmentKindLabel(equipmentKind)}</p>
                      </td>
                      <td className={`num text-right font-medium ${r.conform ? "" : "text-danger"}`}>
                        {formatTemperature(r.temperature)}
                      </td>
                      <td className="text-xs text-muted">{formatRange(r.tempMin, r.tempMax)}</td>
                      <td>
                        {r.conform ? <Badge tone="success">Conforme</Badge> : <Badge tone="danger">Hors plage</Badge>}
                        {r.correctiveAction && (
                          <p className="mt-1 max-w-64 text-xs text-muted">Action : {r.correctiveAction}</p>
                        )}
                        {r.comment && <p className="mt-1 max-w-64 text-xs text-muted">{r.comment}</p>}
                        {lateEntryText(r.readAt, r.createdAt) ? (
                          <p className="mt-1 text-xs text-warning">
                            <Badge tone="warning">en retard</Badge>{" "}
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
                            <Badge>annulé</Badge> {r.cancelReason}
                          </p>
                        )}
                      </td>
                      <td className="text-xs">{by}</td>
                      <td className="text-right">
                        {canManage && !r.cancelledAt && <CancelForm id={r.id} action={cancelReadingAction} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <Pager
          className="mt-4"
          page={page}
          pages={pages}
          label="Pages des relevés"
          href={(n) => `/haccp/temperatures?${qs}${n === 1 ? "" : `&p=${n}`}`}
        />
      </Card>
    </>
  );
}

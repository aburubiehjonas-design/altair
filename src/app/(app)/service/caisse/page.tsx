import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { cashDay, listCashCounts, previousFloat } from "@/lib/services/cash-counts";
import { CASH_DENOMINATIONS, CASH_WITHDRAWAL_KINDS, withdrawalKindLabel } from "@/lib/ops/service";
import { formatEUR, Money } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker, fmtDateTime } from "../../haccp/ui";
import { CancelForm } from "../../haccp/cancel-form";
import { cancelCashCountAction, cancelCashWithdrawalAction } from "../actions";
import { CashCountForm, CashWithdrawalForm } from "../forms";

export const metadata: Metadata = { title: "Comptage de caisse" };
const minus = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const eur = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));
const frDay = (iso: string) => iso.split("-").reverse().join("/");

export default async function CashPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("cash.count");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const finance = hasPermission(s.ctx, "finance.view");
  const today = todayParis();
  const [day, prev, history] = est ? await Promise.all([
    cashDay(s.ctx, est.id, today), previousFloat(s.ctx, est.id, today), finance ? listCashCounts(s.ctx, est.id, minus(today, 30), today) : Promise.resolve([]),
  ]) : [null, null, []];
  return (
    <>
      <PageHeader eyebrow="ALTAIR Service du jour" title="Comptage de caisse"
        description="À la fermeture : comptez billets et pièces, le total se calcule tout seul et le fond de caisse est repris du jour précédent. La caisse officielle n'est jamais modifiée."
        actions={<EstablishmentPicker action="/service/caisse" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est || !day ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="max-w-4xl space-y-6">
          {day.closing && (
            <Card>
              <CardTitle hint={`compté à ${fmtDateTime(day.closing.countedAt)} par ${day.rows.find((r) => r.id === day.closing!.id)?.by ?? ""}`}>Comptage de fermeture du jour</CardTitle>
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div><dt className="text-xs text-muted">Total compté</dt><dd className="text-lg font-semibold">{eur(day.closing.countedTotal)}</dd></div>
                <div><dt className="text-xs text-muted">Fond de caisse au début</dt><dd>{eur(day.closing.openingFloat)}</dd></div>
                <div><dt className="text-xs text-muted">Fond laissé pour demain</dt><dd>{eur(day.closing.floatKept)}</dd></div>
                {day.finance && <>
                  <div><dt className="text-xs text-muted">Espèces encaissées (ventes importées)</dt><dd>{day.cashSales ? formatEUR(day.cashSales) : "Donnée manquante"}</dd></div>
                  <div><dt className="text-xs text-muted">Sorties d&apos;espèces du jour</dt><dd>{formatEUR(day.withdrawals.total)}</dd></div>
                  <div><dt className="text-xs text-muted">Attendu dans la caisse</dt><dd>{day.expected ? formatEUR(day.expected) : "Donnée manquante"}</dd></div>
                  <div><dt className="text-xs text-muted">Écart (compté − attendu)</dt><dd className={day.gap && !day.gap.round().isZero() ? "font-semibold text-danger" : "font-semibold"}>{day.gap ? formatEUR(day.gap.round()) : "Donnée manquante"}</dd></div>
                </>}
              </dl>
              {day.finance && <p className="mt-3 text-xs text-muted">Estimation de contrôle : attendu = fond de caisse du début + espèces des ventes importées − sorties d&apos;espèces du jour (statut « estimé »). Ce n&apos;est pas un résultat comptable ; Cashpad reste la caisse officielle.</p>}
              {day.warnings.map((w) => <p key={w} className="mt-1 text-xs text-warning">{w}</p>)}
              {!day.finance && <p className="mt-3 text-xs text-muted">Comptage « à l&apos;aveugle » : la direction compare avec les ventes.</p>}
            </Card>
          )}
          <Card className="min-w-0">
            <CardTitle hint="déduites des espèces attendues à la fermeture">Sorties d&apos;espèces du jour</CardTitle>
            {day.withdrawals.rows.length > 0 && (
              <ul className="mb-4 divide-y divide-border text-sm">
                {day.withdrawals.rows.map((w) => (
                  <li key={w.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-2 ${w.cancelledAt ? "opacity-50" : ""}`}>
                    <span className="font-semibold">{eur(w.amount)}</span>
                    <span className="min-w-0 flex-1">{w.label} <span className="text-xs text-muted">· {withdrawalKindLabel(w.kind)} · {w.by}, {fmtDateTime(w.recordedAt).split(" ").pop()}</span></span>
                    {w.hasPhoto && <a href={`/service/photo?type=sortie&id=${w.id}`} target="_blank" rel="noreferrer" className="text-xs text-accent hover:underline">reçu</a>}
                    {w.cancelledAt ? <span className="text-xs"><Badge>annulée</Badge> {w.cancelReason}</span> : finance && <CancelForm id={w.id} action={cancelCashWithdrawalAction} />}
                  </li>
                ))}
              </ul>
            )}
            <CashWithdrawalForm establishmentId={est.id} kinds={CASH_WITHDRAWAL_KINDS} />
          </Card>
          <Card className="min-w-0">
            <CardTitle hint={day.closing ? "un nouveau comptage remplace le précédent dans le rapport" : "fermeture"}>{day.closing ? "Recompter" : "Compter la caisse"}</CardTitle>
            <CashCountForm establishmentId={est.id} denominations={CASH_DENOMINATIONS} previousFloat={prev} />
          </Card>
          {finance && (
            <Card className="min-w-0">
              <CardTitle hint="30 derniers jours">Historique des comptages</CardTitle>
              {!history.length ? <EmptyState title="Aucun comptage">Donnée manquante.</EmptyState> : (
                <div className="overflow-x-auto"><table className={tableClass}>
                  <thead><tr><th>Journée</th><th>Compté</th><th>Fond début</th><th>Fond laissé</th><th>Par</th><th></th></tr></thead>
                  <tbody>{history.map((r) => (
                    <tr key={r.id} className={r.cancelledAt ? "opacity-50" : undefined}>
                      <td className="whitespace-nowrap">{frDay(r.businessDay)} <span className="text-xs text-muted">{fmtDateTime(r.countedAt).split(" ").pop()}</span>{r.cancelledAt && <p className="text-[11px]"><Badge>annulé</Badge> {r.cancelReason}</p>}</td>
                      <td className="num">{eur(r.countedTotal)}{r.hasPhoto && <> · <a href={`/service/photo?type=caisse&id=${r.id}`} target="_blank" rel="noreferrer" className="text-xs text-accent hover:underline">photo</a></>}</td>
                      <td className="num">{eur(r.openingFloat)}</td><td className="num">{eur(r.floatKept)}</td><td className="text-xs">{r.by}</td>
                      <td>{!r.cancelledAt && <CancelForm id={r.id} action={cancelCashCountAction} />}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </Card>
          )}
          {!finance && day.rows.length > 0 && <Alert tone="success" title={`Vous avez fait ${day.rows.filter((r) => !r.cancelledAt).length} comptage(s) aujourd'hui.`} />}
        </div>
      )}
    </>
  );
}

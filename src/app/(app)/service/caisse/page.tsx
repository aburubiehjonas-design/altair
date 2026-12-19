import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { cashDay, listCashCounts } from "@/lib/services/finance/cash-counts";
import { waiterClosingDay } from "@/lib/services/team/waiter-closings";
import { CASH_DENOMINATIONS, CASH_WITHDRAWAL_KINDS, TILL_BUCKETS, withdrawalKindLabel } from "@/lib/ops/service";
import { formatEUR, Money } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";
import { CancelForm } from "../../haccp/cancel-form";
import { cancelCashCountAction, cancelCashWithdrawalAction, cancelWaiterClosingAction } from "../actions";
import { CashCountForm, CashWithdrawalForm, WaiterClosingForm } from "../forms";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Comptage de caisse" };
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const eur = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));
const frDay = (iso: string) => iso.split("-").reverse().join("/");

export default async function CashPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("cash.count");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const finance = hasPermission(s.ctx, "finance.view");
  // Montants des ventes par serveur : réservés aux droits ventes + équipe. Sans eux, ce n'est pas une donnée absente (UX-008).
  const missing =
    hasPermission(s.ctx, "sales.view") && hasPermission(s.ctx, "team.view")
      ? "Donnée manquante"
      : "Non visible avec votre rôle";
  const today = todayParis();
  const [day, history, tills] = est
    ? await Promise.all([
        cashDay(s.ctx, est.id, today),
        finance ? listCashCounts(s.ctx, est.id, minus(today, 30), today) : Promise.resolve([]),
        waiterClosingDay(s.ctx, est.id, today),
      ])
    : [null, [], null];
  const showOther = !!tills?.rows.some((r) => r.amounts && !r.amounts.autre.isZero());
  const buckets = TILL_BUCKETS.filter((b) => b.code !== "autre" || showOther);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Service du jour"
        title="Comptage de caisse"
        description="À la fermeture : comptez billets et pièces, le total se calcule tout seul. Pas de fond de caisse : la caisse part de zéro chaque jour. La caisse officielle n'est jamais modifiée."
        actions={
          <EstablishmentPicker
            action="/service/caisse"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est || !day || !tills ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="max-w-4xl space-y-6">
          <Card className="min-w-0">
            <CardTitle hint={tills.salesImported ? "rempli tout seul depuis la caisse" : "chaque soir"}>
              Clôture des caisses serveurs
            </CardTitle>
            {!tills.rows.length ? (
              <EmptyState title="Aucun serveur pour l'instant">
                Les caisses apparaissent toutes seules dès que les ventes du jour arrivent de la caisse. Sinon,
                ajoutez-les ci-dessous.
              </EmptyState>
            ) : (
              <div
                className="overflow-x-auto"
                tabIndex={0}
                role="region"
                aria-label="Clôture des caisses serveurs (défilement horizontal)"
              >
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th>Serveur</th>
                      {buckets.map((b) => (
                        <th key={b.code} className="num">
                          {b.label}
                        </th>
                      ))}
                      <th className="num">Total</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {tills.rows.map((r) => (
                      <tr key={r.key}>
                        <td>
                          {r.label}
                          {r.onDuty && !r.amounts && <span className="block text-xs text-muted">au planning</span>}
                        </td>
                        {buckets.map((b) => (
                          <td key={b.code} className="num">
                            {r.amounts ? formatEUR(r.amounts[b.code].round()) : missing}
                          </td>
                        ))}
                        <td className="num font-semibold">
                          {r.total ? formatEUR(r.total.round()) : missing}
                          {r.gap && !r.gap.round().isZero() && (
                            <span className="block text-xs font-normal text-warning">
                              écart / caisse : {formatEUR(r.gap.round())}
                            </span>
                          )}
                        </td>
                        <td className="text-xs">
                          {r.source === "caisse" ? (
                            <Badge>caisse</Badge>
                          ) : r.source === "saisie" ? (
                            <span>
                              <Badge>saisi</Badge> {r.manual?.by}
                              {finance && r.manual && (
                                <CancelForm id={r.manual.id} action={cancelWaiterClosingAction} />
                              )}
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="font-semibold">
                      <td>Total clôture caisse</td>
                      {buckets.map((b) => (
                        <td key={b.code} className="num">
                          {tills.recap ? formatEUR(tills.recap[b.code].round()) : missing}
                        </td>
                      ))}
                      <td className="num text-lg">{tills.recap ? formatEUR(tills.recap.total.round()) : missing}</td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
            {tills.missing > 0 && tills.recap && (
              <p className="mt-2 text-xs text-warning">
                {pluriel(tills.missing, "serveur")} sans caisse connue : le total clôture caisse ne les compte pas
                encore.
              </p>
            )}
            {tills.warnings.map((w) => (
              <p key={w} className="mt-1 text-xs text-muted">
                {w}
              </p>
            ))}
            <p className="mt-2 text-xs text-muted">
              Calculé automatiquement : chaque ticket de la caisse est rangé sous son serveur et son mode de paiement.
              Quand Cashpad sera relié, tout se remplit seul à la clôture. Pas de fond de caisse. Contrôle de gestion,
              pas un résultat comptable : Cashpad reste la caisse officielle.
            </p>
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-semibold text-accent">
                Saisir une caisse à la main (en secours)
              </summary>
              <div className="mt-3">
                <WaiterClosingForm
                  establishmentId={est.id}
                  waiters={tills.rows.map((r) => r.label)}
                  buckets={TILL_BUCKETS}
                />
              </div>
            </details>
          </Card>
          {day.closing && (
            <Card>
              <CardTitle
                hint={`compté à ${fmtDateTime(day.closing.countedAt)} par ${day.rows.find((r) => r.id === day.closing!.id)?.by ?? ""}`}
              >
                Comptage de fermeture du jour
              </CardTitle>
              <dl className="grid gap-4 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted">Total compté</dt>
                  <dd className="num mt-1 text-xl font-bold tracking-[-0.02em] text-fg">
                    {eur(day.closing.countedTotal)}
                  </dd>
                </div>
                {day.finance && (
                  <>
                    <div>
                      <dt className="text-xs text-muted">Espèces encaissées (ventes importées)</dt>
                      <dd>{day.cashSales ? formatEUR(day.cashSales) : "Donnée manquante"}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">Sorties d&apos;espèces du jour</dt>
                      <dd>{formatEUR(day.withdrawals.total)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">Attendu dans la caisse</dt>
                      <dd>{day.expected ? formatEUR(day.expected) : "Donnée manquante"}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">Écart (compté − attendu)</dt>
                      <dd
                        className={day.gap && !day.gap.round().isZero() ? "font-semibold text-danger" : "font-semibold"}
                      >
                        {day.gap ? formatEUR(day.gap.round()) : "Donnée manquante"}
                      </dd>
                    </div>
                  </>
                )}
              </dl>
              {day.finance && (
                <p className="mt-3 text-xs text-muted">
                  Estimation de contrôle : attendu = espèces des ventes importées − sorties d&apos;espèces du jour
                  (statut « estimé »). Ce n&apos;est pas un résultat comptable ; Cashpad reste la caisse officielle.
                </p>
              )}
              {day.warnings.map((w) => (
                <p key={w} className="mt-1 text-xs text-warning">
                  {w}
                </p>
              ))}
              {!day.finance && (
                <p className="mt-3 text-xs text-muted">
                  Comptage « à l&apos;aveugle » : la direction compare avec les ventes.
                </p>
              )}
            </Card>
          )}
          <Card className="min-w-0">
            <CardTitle hint="déduites des espèces attendues à la fermeture">Sorties d&apos;espèces du jour</CardTitle>
            {day.withdrawals.rows.length > 0 && (
              <ul className="mb-4 divide-y divide-border text-sm">
                {day.withdrawals.rows.map((w) => (
                  <li
                    key={w.id}
                    className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-3 ${w.cancelledAt ? "opacity-50" : ""}`}
                  >
                    <span className="num font-semibold">{eur(w.amount)}</span>
                    <span className="min-w-0 flex-1">
                      {w.label}{" "}
                      <span className="text-xs text-muted">
                        · {withdrawalKindLabel(w.kind)} · {w.by}, {fmtDateTime(w.recordedAt).split(" ").pop()}
                      </span>
                    </span>
                    {w.hasPhoto && (
                      <a
                        href={`/service/photo?type=sortie&id=${w.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-accent hover:underline"
                      >
                        reçu
                      </a>
                    )}
                    {w.cancelledAt ? (
                      <span className="text-xs">
                        <Badge>annulée</Badge> {w.cancelReason}
                      </span>
                    ) : (
                      finance && <CancelForm id={w.id} action={cancelCashWithdrawalAction} />
                    )}
                  </li>
                ))}
              </ul>
            )}
            <CashWithdrawalForm establishmentId={est.id} kinds={CASH_WITHDRAWAL_KINDS} />
          </Card>
          <Card className="min-w-0">
            <CardTitle hint={day.closing ? "un nouveau comptage remplace le précédent dans le rapport" : "fermeture"}>
              {day.closing ? "Recompter" : "Compter la caisse"}
            </CardTitle>
            <CashCountForm establishmentId={est.id} denominations={CASH_DENOMINATIONS} />
          </Card>
          {finance && (
            <Card className="min-w-0">
              <CardTitle hint="30 derniers jours">Historique des comptages</CardTitle>
              {!history.length ? (
                <EmptyState title="Aucun comptage">Donnée manquante.</EmptyState>
              ) : (
                <div
                  className="overflow-x-auto"
                  tabIndex={0}
                  role="region"
                  aria-label="Historique des comptages (défilement horizontal)"
                >
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <th>Journée</th>
                        <th>Compté</th>
                        <th>Par</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((r) => (
                        <tr key={r.id} className={r.cancelledAt ? "opacity-50" : undefined}>
                          <td className="whitespace-nowrap">
                            {frDay(r.businessDay)}{" "}
                            <span className="text-xs text-muted">{fmtDateTime(r.countedAt).split(" ").pop()}</span>
                            {r.cancelledAt && (
                              <p className="text-xs">
                                <Badge>annulé</Badge> {r.cancelReason}
                              </p>
                            )}
                          </td>
                          <td className="num">
                            {eur(r.countedTotal)}
                            {r.hasPhoto && (
                              <>
                                {" "}
                                ·{" "}
                                <a
                                  href={`/service/photo?type=caisse&id=${r.id}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-xs text-accent hover:underline"
                                >
                                  photo
                                </a>
                              </>
                            )}
                          </td>
                          <td className="text-xs">{r.by}</td>
                          <td>{!r.cancelledAt && <CancelForm id={r.id} action={cancelCashCountAction} />}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}
          {!finance && day.rows.length > 0 && (
            <Alert
              tone="success"
              title={`Vous avez fait ${pluriel(day.rows.filter((r) => !r.cancelledAt).length, "comptage")} aujourd'hui.`}
            />
          )}
        </div>
      )}
    </>
  );
}

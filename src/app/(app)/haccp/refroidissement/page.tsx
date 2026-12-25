import { StagedRows } from "@/components/ui/staged-rows";
import type { Metadata } from "next";
import Link from "next/link";
import { Download, Settings2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listCoolingMethods, listCoolings } from "@/lib/services/haccp/haccp-cooling";
import { productTempChoices } from "@/lib/services/haccp/haccp-trace";
import {
  COOLING_METHODS,
  COOLING_RULE_SCOPE,
  analyseCooling,
  coolingMethodLabel,
  formatMinutes,
} from "@/lib/haccp/cooling";
import { coolingSummaryText, dangerExitText, degText, kgText } from "@/lib/haccp/cooling-text";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PhoneMore } from "@/components/ui/phone-more";
import { loadScope } from "../../scope-data";
import { cancelProductTempAction } from "../actions";
import { CancelForm } from "../cancel-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { aMoment, fmtDateTime, fmtTime } from "@/lib/format/date-heure";
import { CoolingChart } from "./cooling-chart";
import { MeasureForm, StartCoolingForm, type MethodChoice } from "./cooling-forms";
import { cancelCoolingPointAction } from "./actions";

export const metadata: Metadata = { title: "Refroidissement rapide" };
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export default async function CoolingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "haccp.record"),
    canManage = hasPermission(s.ctx, "haccp.manage");
  const today = todayParis();
  const period = { from: minus(today, 30), to: today };
  const [running, rows, methods, products] = est
    ? await Promise.all([
        listCoolings(s.ctx, [est.id], period, { inProgressOnly: true }),
        listCoolings(s.ctx, [est.id], period),
        listCoolingMethods(s.ctx, est.id),
        canRecord ? productTempChoices(s.ctx) : [],
      ])
    : [[], [], [], []];
  const history = rows.filter((r) => r.row.status !== "en_cours" || r.row.cancelledAt);
  const fin = typeof sp.fin === "string" ? rows.find((r) => r.row.id === sp.fin && r.row.endAt)?.row : undefined;
  const methodById = new Map(methods.map((m) => [m.method.id, m.method]));
  const choices: MethodChoice[] = methods.length
    ? methods.map(({ method: m, equipmentName }) => ({
        id: m.id,
        name: m.name,
        method: m.method,
        maxQuantityKg: m.maxQuantityKg,
        container: m.container,
        hint: [
          equipmentName ?? coolingMethodLabel(m.method),
          m.maxQuantityKg ? `${kgText(m.maxQuantityKg)} kg max.` : null,
          `< ${degText(m.targetTemp)} °C en ${formatMinutes(m.maxMinutes)}`,
        ]
          .filter(Boolean)
          .join(" · "),
      }))
    : COOLING_METHODS.map((m) => ({
        id: `type:${m.code}`,
        name: m.label,
        method: m.code,
        hint: m.hint,
        maxQuantityKg: null,
        container: null,
      }));
  const q = est ? `?e=${est.id}` : "";
  const now = new Date();
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Refroidissement rapide"
        description={`De 63 °C à moins de 10 °C en 2 h au plus (${COOLING_RULE_SCOPE}). Départ, points intermédiaires et fin sont mesurés, avec l'heure exacte : la courbe est réelle, jamais supposée.`}
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <EstablishmentPicker
              action="/haccp/refroidissement"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
            {est && (
              <a
                href={`/haccp/historique/export?${new URLSearchParams({ e: est.id, from: period.from, to: period.to, m: "refroidissement" })}`}
                className="inline-flex h-10 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                <Download className="h-4 w-4" aria-hidden />
                Export Excel
              </a>
            )}
            {canManage && est && (
              <Link
                href={`/haccp/refroidissement/methodes${q}`}
                className="inline-flex h-10 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                <Settings2 className="h-4 w-4" aria-hidden />
                Méthodes et volumes
              </Link>
            )}
          </div>
        }
      />
      {fin && (
        <div className="mb-6">
          <Alert
            tone={fin.conform ? "success" : "warning"}
            title={`${fin.productLabel} : ${dangerExitText(fin)}, fin à ${fin.endTemp!.replace(".", ",")} °C. ${fin.conform ? "Conforme." : "Non conforme, action corrective enregistrée."}`}
          />
        </div>
      )}
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-6 lg:max-w-2xl 2xl:max-w-none">
            {running.length > 0 && (
              <Card className="min-w-0 border-warning/50">
                <CardTitle hint="mesurez entre deux envois">En cours ({running.length})</CardTitle>
                <ul className="space-y-4">
                  {running.map(({ row: p, by, curve, points }) => {
                    const m = p.coolingMethodId ? methodById.get(p.coolingMethodId) : undefined;
                    const a = analyseCooling(curve, {
                      targetTemp: p.targetTemp,
                      maxMinutes: p.maxMinutes,
                      checkEveryMinutes: m?.checkEveryMinutes,
                      finished: false,
                      now,
                    });
                    const last = curve[curve.length - 1]!;
                    return (
                      <li
                        key={p.id}
                        className="rounded-xl border border-border bg-surface-2/60 p-4"
                        data-cooling-running={p.id}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="min-w-0 wrap-anywhere font-medium">
                            {p.productLabel}
                            <span className="block text-xs font-normal text-muted">{coolingSummaryText(p)}</span>
                          </p>
                          <Link
                            href={`/haccp/refroidissement/${p.id}${q}`}
                            aria-label={`Détail de ${p.productLabel}`}
                            className="-my-3 -mr-2 inline-flex min-h-11 shrink-0 items-center px-2 text-xs text-accent underline underline-offset-2"
                          >
                            Détail
                          </Link>
                        </div>
                        <p className="mt-1 text-xs text-muted">
                          Départ {p.startTemp.replace(".", ",")} °C {aMoment(p.startAt)} par {by} · dernière mesure{" "}
                          {last.temp.replace(".", ",")} °C {aMoment(last.at)}
                        </p>
                        <div className="my-2">
                          <CoolingChart
                            compact
                            curve={curve}
                            targetTemp={p.targetTemp ?? "10"}
                            maxMinutes={p.maxMinutes ?? 120}
                            nowMinutes={a.elapsedMinutes}
                            label={`Courbe de refroidissement de ${p.productLabel}`}
                          />
                        </div>
                        {canRecord ? (
                          <MeasureForm
                            id={p.id}
                            establishmentId={est.id}
                            productLabel={p.productLabel}
                            startAt={new Date(p.startAt).toISOString()}
                            lastAt={last.at.toISOString()}
                            exitAt={a.dangerExitAt?.toISOString() ?? null}
                            targetTemp={p.targetTemp ?? "10"}
                            maxMinutes={p.maxMinutes ?? 120}
                            checkEveryMinutes={m?.checkEveryMinutes ?? null}
                            steps={(m?.steps ?? "")
                              .split("\n")
                              .map((x) => x.trim())
                              .filter(Boolean)
                              .slice(0, 8)}
                            depart={now.getTime()}
                          />
                        ) : (
                          <p className="text-xs text-muted">En attente des mesures.</p>
                        )}
                        {points.length > 0 && (
                          <details className="mt-2 text-xs">
                            <summary className="cursor-pointer text-muted">
                              {points.length} point{points.length > 1 ? "s" : ""} intermédiaire
                              {points.length > 1 ? "s" : ""}
                            </summary>
                            <ul className="mt-1 space-y-1">
                              {points.map(({ point: x, by: who }) => (
                                <li key={x.id} className={x.cancelledAt ? "ligne-annulee line-through" : undefined}>
                                  {aMoment(x.measuredAt).replace(/^(à|le) /, "")} · {x.temperature.replace(".", ",")} °C
                                  {x.note ? ` · ${x.note}` : ""} · {who}
                                  {canManage && !x.cancelledAt && (
                                    <div className="no-underline">
                                      <CancelForm
                                        id={x.id}
                                        action={cancelCoolingPointAction}
                                        label="Annuler cette mesure"
                                        quoi={fmtTime(x.measuredAt)}
                                      />
                                    </div>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                        {canManage && (
                          <div className="mt-2">
                            <CancelForm
                              id={p.id}
                              action={cancelProductTempAction}
                              label="Annuler le refroidissement"
                              quoi={p.productLabel}
                            />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            )}
            {canRecord && (
              <Card className="min-w-0">
                <CardTitle>Nouveau refroidissement</CardTitle>
                <StartCoolingForm establishmentId={est.id} methods={choices} products={products} />
                {!methods.length && canManage && (
                  <p className="mt-3 text-xs text-muted">
                    Astuce&nbsp;: réglez vos méthodes (cellule, bain glacé, paliers), le volume conseillé et le rappel
                    de mesure dans{" "}
                    <Link href={`/haccp/refroidissement/methodes${q}`} className="underline underline-offset-2">
                      Méthodes et volumes
                    </Link>
                    .
                  </p>
                )}
              </Card>
            )}
          </div>
          <Card className="min-w-0 2xl:self-start">
            <CardTitle hint="30 derniers jours">Registre</CardTitle>
            {!history.length ? (
              <EmptyState title="Aucun refroidissement terminé">Rien pour l&apos;instant.</EmptyState>
            ) : (
              <PhoneMore count={history.length} step={10}>
                <div className="overflow-x-auto">
                  <table data-cartes className={tableClass} data-testid="cooling-register">
                    <thead>
                      <tr>
                        <th>Début</th>
                        <th>Produit, méthode</th>
                        <th>Courbe mesurée</th>
                        <th>Zone de danger quittée</th>
                        <th>Conformité</th>
                        <th>Par</th>
                      </tr>
                    </thead>
                    <tbody>
                      <StagedRows
                        first={30}
                        rows={history.map(({ row: p, by, curve }) => (
                          <tr key={p.id} className={p.cancelledAt ? "ligne-annulee" : undefined}>
                            <td className="num whitespace-nowrap">
                              <Link
                                href={`/haccp/refroidissement/${p.id}${q}`}
                                className="underline underline-offset-2"
                              >
                                {fmtDateTime(p.startAt)}
                              </Link>
                            </td>
                            <td data-label="Produit, méthode" className="min-w-44">
                              {p.productLabel}
                              <p className="text-xs text-muted">{coolingSummaryText(p)}</p>
                            </td>
                            <td data-label="Courbe mesurée" className="min-w-28 text-xs leading-relaxed">
                              {curve.map((x, i) => (
                                <span key={i} className="num block whitespace-nowrap">
                                  {fmtTime(x.at)} · {x.temp.replace(".", ",")} °C
                                  {x.note ? <span className="text-muted"> · {x.note}</span> : null}
                                </span>
                              ))}
                            </td>
                            <td data-label="Zone de danger quittée" className="min-w-36 text-xs font-medium">
                              {dangerExitText(p)}
                            </td>
                            <td data-label="Conformité">
                              {p.conform === null ? (
                                <Badge>Non terminé</Badge>
                              ) : p.conform ? (
                                <Badge tone="success">Conforme</Badge>
                              ) : (
                                <Badge tone="danger">Non conforme</Badge>
                              )}
                              {p.correctiveAction && (
                                <p className="text-xs text-muted">Action&nbsp;: {p.correctiveAction}</p>
                              )}
                              {p.cancelledAt && (
                                <p className="text-xs">
                                  <Badge>Annulé</Badge> {p.cancelReason}
                                </p>
                              )}
                            </td>
                            <td data-label="Par" className="text-xs">
                              {by}
                            </td>
                          </tr>
                        ))}
                      />
                    </tbody>
                  </table>
                </div>
              </PhoneMore>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

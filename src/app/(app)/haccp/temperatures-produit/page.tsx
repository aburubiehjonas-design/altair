import { minutesEntamees } from "@/lib/haccp/service-time";
import { ResultatVisible } from "@/components/haccp/resultat-visible";
import { StagedRows } from "@/components/ui/staged-rows";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listProductTemperatures, productTempChoices } from "@/lib/services/haccp/haccp-trace-temperatures";
import { PRODUCT_TEMP_KINDS, formatTemperature, productTempKindLabel } from "@/lib/haccp/rules";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PagesRegistre, pageDuRegistre } from "../pages-registre";
import { PhoneMore } from "@/components/ui/phone-more";
import { loadScope } from "../../scope-data";
import { cancelProductTempAction } from "../actions";
import { CancelForm } from "../cancel-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { aMoment, fmtDateTime } from "@/lib/format/date-heure";
import { FinishForm, StartForm } from "./product-temp-forms";

export const metadata: Metadata = { title: "Températures produit" };
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export default async function ProductTempPage({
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
  const depart = new Date().getTime();
  const period = { from: minus(today, 30), to: today };
  const [running, rows, recipes] = est
    ? await Promise.all([
        listProductTemperatures(s.ctx, [est.id], period, { inProgressOnly: true, excludeKind: "refroidissement" }),
        listProductTemperatures(s.ctx, [est.id], period, { excludeKind: "refroidissement" }),
        canRecord ? productTempChoices(s.ctx) : [],
      ])
    : [[], [], []];
  const history = rows.filter((r) => r.row.status !== "en_cours" || r.row.cancelledAt);
  const registre = pageDuRegistre(history, sp.p);
  const fin = typeof sp.fin === "string" ? rows.find((r) => r.row.id === sp.fin && r.row.endAt)?.row : undefined;
  const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m} min`);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Températures produit"
        description="Remise en température (63 °C en moins d'1 h) et contrôles à cœur. Refroidissement rapide (63 → 10 °C en 2 h) : sa page, avec la courbe ; obligatoire en restauration collective, repère du guide de bonnes pratiques sinon."
        actions={
          <EstablishmentPicker
            action="/haccp/temperatures-produit"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {fin && (
        <ResultatVisible key={fin.id}>
          <Alert
            tone={fin.conform ? "success" : "warning"}
            title={`${fin.productLabel} : terminé en ${dur(minutesEntamees(fin.startAt, fin.endAt!))} à ${formatTemperature(fin.endTemp!)}, ${fin.conform ? "conforme." : "non conforme, action corrective enregistrée."}`}
          />
        </ResultatVisible>
      )}
      {est && (
        <div className="mb-6">
          <Alert tone="info" title="Refroidissement rapide : départ, points intermédiaires et fin, avec la courbe.">
            <Link
              href={`/haccp/refroidissement?e=${est.id}`}
              className="underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
            >
              Ouvrir le refroidissement rapide
            </Link>
          </Alert>
        </div>
      )}
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-6">
            {running.length > 0 && (
              <Card className="min-w-0 border-warning/50">
                <CardTitle hint="à terminer">En cours ({running.length})</CardTitle>
                <ul className="space-y-4">
                  {running.map(({ row: p, by }) => (
                    <li
                      key={p.id}
                      id={`suivi-${p.id}`}
                      className="scroll-mt-24 rounded-xl border border-border bg-surface-2/60 p-4"
                    >
                      <p className="font-medium">
                        {p.productLabel}{" "}
                        <span className="text-xs font-normal text-muted">· {productTempKindLabel(p.kind)}</span>
                      </p>
                      <p className="mb-2 text-xs text-muted">
                        Départ {formatTemperature(p.startTemp)} {aMoment(p.startAt)} par {by}
                      </p>
                      {canRecord ? (
                        <FinishForm
                          id={p.id}
                          kind={p.kind}
                          startAt={new Date(p.startAt).toISOString()}
                          establishmentId={est.id}
                          depart={depart}
                        />
                      ) : (
                        <p className="text-xs text-muted">En attente de la mesure de fin.</p>
                      )}
                      {canManage && (
                        <div className="mt-2">
                          <CancelForm
                            id={p.id}
                            action={cancelProductTempAction}
                            quoi={`${p.productLabel}, ${fmtDateTime(p.startAt)}`}
                          />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            {canRecord && (
              <Card className="min-w-0">
                <CardTitle>Nouveau contrôle</CardTitle>
                <StartForm
                  establishmentId={est.id}
                  kinds={PRODUCT_TEMP_KINDS.filter((k) => k.code !== "refroidissement")}
                  products={recipes}
                />
              </Card>
            )}
          </div>
          <Card id="registre" className="min-w-0 scroll-mt-20 xl:self-start">
            <CardTitle hint="30 derniers jours">Historique</CardTitle>
            {!history.length ? (
              <EmptyState title="Aucun contrôle terminé">Rien pour l&apos;instant.</EmptyState>
            ) : (
              <PhoneMore count={registre.lignes.length} step={10}>
                <div className="overflow-x-auto">
                  <table data-cartes className={tableClass}>
                    <thead>
                      <tr>
                        <th>Début</th>
                        <th>Produit</th>
                        <th className="text-right">Départ</th>
                        <th className="text-right">Fin</th>
                        <th className="text-right">Durée</th>
                        <th>Conformité</th>
                        <th>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <StagedRows
                        first={30}
                        rows={registre.lignes.map(({ row: p, by, endBy }) => (
                          <tr key={p.id} className={p.cancelledAt ? "ligne-annulee" : undefined}>
                            <td className="num whitespace-nowrap">
                              {fmtDateTime(p.startAt)}
                              <p className="text-xs font-normal text-muted">
                                par {by}
                                {endBy && endBy !== by && `, fin : ${endBy}`}
                              </p>
                            </td>
                            <td data-label="Produit" data-suite="" className="min-w-44">
                              {p.productLabel}
                              <p className="text-xs text-muted">{productTempKindLabel(p.kind)}</p>
                            </td>
                            <td data-label="Départ" data-suite="départ " className="num text-right">
                              {formatTemperature(p.startTemp)}
                            </td>
                            <td
                              data-label="Fin"
                              data-suite="fin "
                              data-vide={p.endTemp ? undefined : ""}
                              className="num text-right"
                            >
                              {p.endTemp ? formatTemperature(p.endTemp) : "—"}
                            </td>
                            <td
                              data-label="Durée"
                              data-suite=""
                              data-vide={p.endAt ? undefined : ""}
                              className="num text-right"
                            >
                              {p.endAt ? `${minutesEntamees(p.startAt, p.endAt)} min` : "—"}
                            </td>
                            <td data-label="Conformité" data-etat>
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
                              {p.comment && <p className="text-xs text-muted">{p.comment}</p>}
                              {p.cancelledAt && (
                                <p className="text-xs">
                                  <Badge>Annulé</Badge> {p.cancelReason}
                                </p>
                              )}
                            </td>
                            <td data-coin className="text-right">
                              {canManage && !p.cancelledAt && (
                                <CancelForm
                                  id={p.id}
                                  action={cancelProductTempAction}
                                  quoi={`${p.productLabel}, ${fmtDateTime(p.startAt)}`}
                                />
                              )}
                            </td>
                          </tr>
                        ))}
                      />
                    </tbody>
                  </table>
                </div>
              </PhoneMore>
            )}
            <PagesRegistre
              chemin="/haccp/temperatures-produit"
              etablissement={est.id}
              page={registre.page}
              pages={registre.pages}
            />
          </Card>
        </div>
      )}
    </>
  );
}

import { entryNote } from "@/lib/haccp/offline-time";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listFryers, listOilChecks } from "@/lib/services/haccp/haccp-huiles";
import { OIL_CHECK_KINDS, OIL_POLAR_MAX, OIL_TEMP_MAX, formatTemperature, oilCheckKindLabel } from "@/lib/haccp/rules";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PagesRegistre, pageDuRegistre } from "../pages-registre";
import { PhoneMore } from "@/components/ui/phone-more";
import { loadScope } from "../../scope-data";
import { cancelOilAction } from "../actions";
import { CancelForm } from "../cancel-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";
import { OilForm } from "./oil-form";

export const metadata: Metadata = { title: "Huiles de friture" };
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export default async function OilsPage({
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
  const [fryers, rows] = est
    ? await Promise.all([
        listFryers(s.ctx, est.id),
        listOilChecks(s.ctx, [est.id], { from: minus(today, 60), to: today }),
      ])
    : [[], []];
  const registre = pageDuRegistre(rows, sp.p);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Huiles de friture"
        description={`Contrôle des bacs : composés polaires ${OIL_POLAR_MAX} % au plus, friture à ${OIL_TEMP_MAX} °C au plus (recommandation). Filtrages et changements d'huile tracés.`}
        actions={
          <EstablishmentPicker action="/haccp/huiles" establishments={scope.establishments} selected={est?.id ?? ""} />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : !fryers.length ? (
        <EmptyState
          title="Aucune friteuse"
          action={
            canManage ? (
              <Link href={`/haccp/equipements?e=${est.id}`} className="text-sm text-accent hover:underline">
                Ajouter une friteuse dans Équipements (type «&nbsp;Friteuse&nbsp;»)
              </Link>
            ) : undefined
          }
        >
          {canManage
            ? "Les bacs à huile sont des équipements de type « Friteuse »."
            : "Demandez à votre responsable d'ajouter la friteuse dans Équipements."}
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)]">
          {canRecord && (
            <Card className="min-w-0 xl:self-start">
              <CardTitle>Nouveau contrôle</CardTitle>
              <OilForm
                establishmentId={est.id}
                fryers={fryers.map((f) => ({ id: f.id, name: f.name }))}
                kinds={OIL_CHECK_KINDS}
                polarMax={OIL_POLAR_MAX}
                tempMax={OIL_TEMP_MAX}
              />
            </Card>
          )}
          <Card id="registre" className="scroll-mt-20">
            <CardTitle hint="60 derniers jours">Historique</CardTitle>
            {!rows.length ? (
              <EmptyState title="Aucun contrôle d'huile">Rien pour l&apos;instant.</EmptyState>
            ) : (
              <PhoneMore count={registre.lignes.length} step={10}>
                <div className="overflow-x-auto">
                  <table data-cartes className={tableClass}>
                    <thead>
                      <tr>
                        <th>Date et heure</th>
                        <th>Bac</th>
                        <th>Type</th>
                        <th className="text-right">T°</th>
                        <th className="text-right">Polaires</th>
                        <th>Conformité</th>
                        <th>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {registre.lignes.map(({ check: c, fryer, by }) => (
                        <tr key={c.id} className={c.cancelledAt ? "ligne-annulee" : undefined}>
                          <td className="num whitespace-nowrap">
                            {fmtDateTime(c.checkedAt)}
                            <p className="text-xs font-normal text-muted">par {by}</p>
                          </td>
                          <td data-label="Bac" data-suite="">
                            {fryer}
                          </td>
                          <td data-label="Type" data-suite="" className="text-xs">
                            {oilCheckKindLabel(c.kind).split(" (")[0]}
                          </td>
                          <td
                            data-label="T°"
                            data-suite=""
                            data-vide={c.temperature ? undefined : ""}
                            className="num whitespace-nowrap text-right"
                          >
                            {c.temperature ? formatTemperature(c.temperature) : "—"}
                          </td>
                          <td
                            data-label="Polaires"
                            data-suite="polaires "
                            data-vide={c.polarPct ? undefined : ""}
                            className="num whitespace-nowrap text-right"
                          >
                            {c.polarPct ? `${c.polarPct.replace(/\.0$/, "").replace(".", ",")}\u00a0%` : "—"}
                          </td>
                          <td data-label="Conformité" data-etat>
                            {c.conform ? (
                              <Badge tone="success">Conforme</Badge>
                            ) : (
                              <Badge tone="danger">Non conforme</Badge>
                            )}
                            {c.correctiveAction && (
                              <p className="text-xs text-muted">Action&nbsp;: {c.correctiveAction}</p>
                            )}
                            {c.comment && <p className="text-xs text-muted">{c.comment}</p>}
                            {entryNote(c.checkedAt, c.createdAt) && (
                              <p className="text-xs text-warning first-letter:uppercase">
                                {entryNote(c.checkedAt, c.createdAt)}
                              </p>
                            )}
                            {c.cancelledAt && (
                              <p className="text-xs">
                                <Badge>Annulé</Badge> {c.cancelReason}
                              </p>
                            )}
                          </td>
                          <td data-coin className="text-right">
                            {canManage && !c.cancelledAt && (
                              <CancelForm
                                id={c.id}
                                action={cancelOilAction}
                                quoi={`${fryer}, ${fmtDateTime(c.checkedAt)}`}
                              />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </PhoneMore>
            )}
            <PagesRegistre chemin="/haccp/huiles" etablissement={est.id} page={registre.page} pages={registre.pages} />
          </Card>
        </div>
      )}
    </>
  );
}

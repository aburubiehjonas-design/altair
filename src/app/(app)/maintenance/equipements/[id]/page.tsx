import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { MaintenanceError, equipmentCard, listInterventions, listIssues } from "@/lib/services/compliance/maintenance";
import { equipmentInvoices } from "@/lib/services/compliance/maintenance-repairs";
import { INVOICE_SOURCES, costKindLabel } from "@/lib/maintenance/rules";
import { equipmentKindLabel, formatRange } from "@/lib/haccp/rules";
import { INTERVENTION_KINDS, interventionKindLabel, issueSeverityLabel, issueStatusLabel } from "@/lib/ops/rules";
import { Money, formatEUR } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { CancelForm } from "../../../haccp/cancel-form";
import { fmtDateTime } from "@/lib/format/date-heure";
import { cancelInterventionAction } from "../../actions";
import { DetailsForm, InterventionForm, InvoiceForm } from "../../forms";
import { formatPhone } from "@/lib/contact";
import { RowHistory } from "@/components/ui/row-history";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Fiche équipement" };
const fr = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : null);

export default async function EquipmentPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("maintenance.view");
  const { id } = await params;
  let r;
  try {
    r = await equipmentCard(s.ctx, id);
  } catch (e) {
    if (e instanceof MaintenanceError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  const e = r.equipment;
  const canManage = hasPermission(s.ctx, "maintenance.manage"),
    canReport = hasPermission(s.ctx, "maintenance.report");
  const [issues, interventions, invoices] = await Promise.all([
    listIssues(s.ctx, e.establishmentId, { equipmentId: e.id }),
    listInterventions(s.ctx, e.establishmentId, { equipmentId: e.id }),
    equipmentInvoices(s.ctx, e.id),
  ]);
  const info: [string, string | null][] = [
    ["Type", equipmentKindLabel(e.kind)],
    ["Emplacement", e.location],
    ["Marque", e.brand],
    ["Modèle", e.model],
    ["N° de série", e.serialNumber],
    ["Mise en service", fr(e.installedOn)],
    ["Garantie jusqu'au", fr(e.warrantyUntil)],
    ["Société d'entretien", e.servicePartner],
    ["Téléphone", formatPhone(e.servicePhone) || null],
    ["Entretien", e.serviceEveryMonths ? `tous les ${e.serviceEveryMonths} mois` : null],
    ["Prochain entretien", fr(r.nextDue)],
    ["Température suivie", e.tempTracked ? formatRange(e.tempMin, e.tempMax) : null],
    ["Prix d'achat HT", e.purchasePriceHt ? formatEUR(Money.of(e.purchasePriceHt)) : null],
  ];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Maintenance"
        title={e.name}
        description="Fiche, pannes et interventions de l'équipement."
        actions={
          canReport ? (
            <Link
              href={`/maintenance/panne?e=${e.establishmentId}&eq=${e.id}`}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong"
            >
              Signaler une panne
            </Link>
          ) : undefined
        }
      />
      <RowHistory ctx={s.ctx} entityType="equipment" entityId={id} className="-mt-3 mb-4" />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card className="min-w-0">
          <CardTitle>Fiche</CardTitle>
          {canManage ? (
            <DetailsForm
              initial={{
                id: e.id,
                brand: e.brand ?? "",
                model: e.model ?? "",
                serialNumber: e.serialNumber ?? "",
                installedOn: e.installedOn ?? "",
                warrantyUntil: e.warrantyUntil ?? "",
                servicePartner: e.servicePartner ?? "",
                servicePhone: formatPhone(e.servicePhone),
                serviceEveryMonths: e.serviceEveryMonths ? String(e.serviceEveryMonths) : "",
                purchasePriceHt: e.purchasePriceHt ? e.purchasePriceHt.replace(".", ",") : "",
              }}
            />
          ) : (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              {info.map(([k, v]) => (
                <div key={k}>
                  <dt className="text-xs text-muted">{k}</dt>
                  <dd>{v ?? "Donnée manquante"}</dd>
                </div>
              ))}
            </dl>
          )}
          {canManage && (
            <p className="mt-3 text-xs text-muted">
              Prochain entretien : {fr(r.nextDue) ?? "non planifié"}
              {r.due === "overdue" && " (en retard)"}.
            </p>
          )}
        </Card>
        <Card className="min-w-0 xl:col-span-2" data-equipment-cost>
          <CardTitle hint="12 derniers mois : factures de réparation et d'entretien rattachées, plus les interventions chiffrées sans facture.">
            Coût sur 12 mois
          </CardTitle>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <p className="text-xs text-muted">Coût HT</p>
              <p className="num mt-1 text-xl font-bold tracking-[-0.02em] text-fg" data-figure="maintenance.cost12">
                {r.cost12Ht !== null ? formatEUR(Money.of(r.cost12Ht)) : "Donnée manquante"}
              </p>
              {r.interventions12 > r.priced12 && (
                <p className="text-xs text-muted">
                  {pluriel(r.interventions12 - r.priced12, "intervention")} sans coût
                </p>
              )}
            </div>
            <div>
              <p className="text-xs text-muted">Interventions</p>
              <p className="num mt-1 text-xl font-bold tracking-[-0.02em] text-fg">{r.interventions12}</p>
            </div>
            <div>
              <p className="text-xs text-muted">Réparations (pannes)</p>
              <p className="num mt-1 text-xl font-bold tracking-[-0.02em] text-fg">{r.repairs12}</p>
            </div>
            <div>
              <p className="text-xs text-muted">Part du prix d&apos;achat</p>
              <p className="num mt-1 text-xl font-bold tracking-[-0.02em] text-fg">
                {r.verdict ? `${r.verdict.ratioPct} %` : "Donnée manquante"}
              </p>
              {!e.purchasePriceHt && (
                <p className="text-xs text-muted">Renseignez le prix d&apos;achat dans la fiche.</p>
              )}
            </div>
          </div>
          {r.verdict?.replace && (
            <p className="mt-4 rounded-tile border border-warning/25 bg-warning/8 px-4 py-3 text-sm" data-replace-hint>
              Les réparations de l&apos;année atteignent {r.verdict.ratioPct} % du prix d&apos;achat : comparez avec le
              prix d&apos;un appareil neuf avant la prochaine réparation (indicatif).
            </p>
          )}
        </Card>
        <Card className="min-w-0">
          <CardTitle>Nouvelle intervention</CardTitle>
          {canManage ? (
            <InterventionForm
              equipment={[{ id: e.id, name: e.name }]}
              kinds={INTERVENTION_KINDS}
              today={todayParis()}
            />
          ) : (
            <p className="text-sm text-muted">Réservé à la direction.</p>
          )}
        </Card>
        <Card className="min-w-0 xl:col-span-2" data-equipment-invoices>
          <CardTitle hint="Les factures des pannes se rattachent depuis la fiche de la panne">Factures</CardTitle>
          {invoices.length > 0 ? (
            <div className="mb-4 overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Type</th>
                    <th>Réparateur</th>
                    <th>Origine</th>
                    <th className="text-right">HT</th>
                    <th className="text-right">TTC</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((i) => (
                    <tr key={i.id} className={i.cancelledAt ? "opacity-50" : undefined}>
                      <td className="num whitespace-nowrap">{fr(i.invoiceDate)}</td>
                      <td className="text-xs">
                        {costKindLabel(i.kind === "reparation" ? "reparation" : i.kind)}
                        {i.issueId && (
                          <>
                            {" "}
                            ·{" "}
                            <Link href={`/maintenance/pannes/${i.issueId}`} className="text-accent hover:underline">
                              panne
                            </Link>
                          </>
                        )}
                      </td>
                      <td className="text-xs">
                        {i.repairer ?? "—"}
                        {i.invoiceNumber && ` · n° ${i.invoiceNumber}`}
                        {i.cancelledAt && (
                          <>
                            {" "}
                            · <Badge>détachée</Badge> {i.cancelReason}
                          </>
                        )}
                      </td>
                      <td className="text-xs">
                        {INVOICE_SOURCES[i.source] ?? i.source}
                        {i.auto ? " (auto)" : ""}
                        {i.hasDocument && (
                          <>
                            {" "}
                            ·{" "}
                            <a
                              href={`/maintenance/document/facture/${i.id}`}
                              target="_blank"
                              rel="noopener"
                              className="text-accent hover:underline"
                            >
                              voir
                            </a>
                          </>
                        )}
                      </td>
                      <td className="num text-right">
                        {i.amountHt ? formatEUR(Money.of(i.amountHt)) : "Donnée manquante"}
                      </td>
                      <td className="num text-right">{i.amountTtc ? formatEUR(Money.of(i.amountTtc)) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mb-4 text-sm text-muted">Aucune facture rattachée.</p>
          )}
          {canManage && (
            <details className="rounded-xl border border-border bg-surface-2/60 p-4">
              <summary className="cursor-pointer text-sm font-semibold text-accent">
                Ajouter une facture d&apos;entretien ou de contrôle
              </summary>
              <div className="mt-3 max-w-xl">
                <InvoiceForm equipmentId={e.id} today={todayParis()} withKind />
              </div>
            </details>
          )}
        </Card>
        <Card className="min-w-0 xl:col-span-2">
          <CardTitle>Historique</CardTitle>
          {!issues.length && !interventions.length ? (
            <EmptyState title="Aucune panne ni intervention">Donnée manquante.</EmptyState>
          ) : (
            <div className="space-y-6">
              {issues.length > 0 && (
                <ul className="divide-y divide-border text-sm">
                  {issues.map((i) => (
                    <li key={i.id} className="py-3">
                      <Link
                        href={`/maintenance/pannes/${i.id}`}
                        className="flex flex-wrap items-center gap-2 hover:text-accent"
                      >
                        <Badge
                          tone={i.status === "resolu" ? "success" : i.severity === "bloquant" ? "danger" : "warning"}
                        >
                          {issueStatusLabel(i.status)}
                        </Badge>
                        {i.title}
                        <span className="text-xs text-muted">
                          {issueSeverityLabel(i.severity).split(" (")[0]} · {fmtDateTime(i.reportedAt)} · {i.by}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {interventions.length > 0 && (
                <div className="overflow-x-auto">
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Type</th>
                        <th>Description</th>
                        <th>Prestataire</th>
                        <th className="text-right">Coût HT</th>
                        <th>Prochaine échéance</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {interventions.map(({ i, by }) => (
                        <tr key={i.id} className={i.cancelledAt ? "opacity-50" : undefined}>
                          <td className="num whitespace-nowrap">{fr(i.performedOn)}</td>
                          <td className="text-xs">{interventionKindLabel(i.kind)}</td>
                          <td>
                            {i.description}
                            <p className="text-xs text-muted">
                              {i.invoiceRef && `Facture ${i.invoiceRef} · `}saisi par {by}
                            </p>
                            {i.cancelledAt && (
                              <p className="text-xs">
                                <Badge>annulée</Badge> {i.cancelReason}
                              </p>
                            )}
                          </td>
                          <td className="text-xs">{i.provider ?? "—"}</td>
                          <td className="num text-right">
                            {i.costHt ? formatEUR(Money.of(i.costHt)) : "Donnée manquante"}
                          </td>
                          <td className="num">{fr(i.nextDueOn) ?? "—"}</td>
                          <td className="text-right">
                            {canManage && !i.cancelledAt && <CancelForm id={i.id} action={cancelInterventionAction} />}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

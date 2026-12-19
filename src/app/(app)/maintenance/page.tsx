import type { Metadata } from "next";
import Link from "next/link";
import { Receipt, Wrench } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { equipmentRegister, listIssues, maintenanceCost } from "@/lib/services/compliance/maintenance";
import { pendingQuotes } from "@/lib/services/compliance/maintenance-repairs";
import { equipmentKindLabel } from "@/lib/haccp/rules";
import { issueSeverityLabel, issueStatusLabel } from "@/lib/ops/rules";
import { Money, formatEUR } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { BigLink } from "@/components/ui/big-link";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Maintenance" };
const fr = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export default async function MaintenancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("maintenance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canReport = hasPermission(s.ctx, "maintenance.report"),
    canManage = hasPermission(s.ctx, "maintenance.manage");
  const today = todayParis();
  const [reg, issues, cost, quotes] = est
    ? await Promise.all([
        equipmentRegister(s.ctx, est.id),
        listIssues(s.ctx, est.id, { openOnly: true }),
        maintenanceCost(s.ctx, est.id, minus(today, 364), today),
        pendingQuotes(s.ctx, [est.id]),
      ])
    : [[], [], null, []];
  const canApprove = hasPermission(s.ctx, "maintenance.approve");
  const q = est ? `?e=${est.id}` : "";
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Opérations"
        title="Maintenance"
        description="Registre des équipements, pannes signalées par l'équipe, entretiens et réparations avec leur coût et la prochaine échéance."
        actions={
          <EstablishmentPicker action="/maintenance" establishments={scope.establishments} selected={est?.id ?? ""} />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            {canReport && (
              <BigLink
                href={`/maintenance/panne${q}`}
                title="Signaler une panne"
                hint="Équipement, gravité, photo"
                icon={<Wrench className="h-6 w-6" aria-hidden />}
              />
            )}
            <BigLink
              href={`/maintenance/couts${q}`}
              title="Coûts de maintenance"
              hint="Par mois, année, équipement et réparateur"
              icon={<Receipt className="h-6 w-6" aria-hidden />}
            />
          </div>
          {quotes.length > 0 && (
            <Card className="min-w-0 border-warning/40" data-pending-quotes>
              <CardTitle hint={canApprove ? "à valider par vous" : "en attente de la direction"}>
                Devis à valider ({quotes.length})
              </CardTitle>
              <ul className="divide-y divide-border">
                {quotes.map((x) => (
                  <li key={x.id} className="py-3">
                    <Link
                      href={`/maintenance/pannes/${x.issueId}`}
                      className="flex flex-wrap items-center gap-2 text-sm hover:text-accent"
                    >
                      <span className="font-semibold">{x.equipmentName}</span>
                      <span className="min-w-0 flex-1 truncate">{x.title}</span>
                      <span className="text-xs text-muted">
                        {x.repairer} ·{" "}
                        {x.amountHt
                          ? `${formatEUR(Money.of(x.amountHt))} HT`
                          : `${formatEUR(Money.of(x.amountTtc!))} TTC`}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card className="min-w-0">
            <CardTitle hint="non réparées">Pannes en cours ({issues.length})</CardTitle>
            {!issues.length ? (
              <p className="text-sm text-muted">Aucune panne en cours.</p>
            ) : (
              <ul className="divide-y divide-border">
                {issues.map((i) => (
                  <li key={i.id} className="py-3">
                    <Link
                      href={`/maintenance/pannes/${i.id}`}
                      className="flex flex-wrap items-center gap-2 text-sm hover:text-accent"
                    >
                      <Badge
                        tone={i.severity === "bloquant" ? "danger" : i.severity === "genant" ? "warning" : "neutral"}
                      >
                        {issueSeverityLabel(i.severity).split(" (")[0]}
                      </Badge>
                      <span className="font-semibold">{i.equipmentName}</span>
                      <span className="min-w-0 flex-1 truncate">{i.title}</span>
                      <span className="text-xs text-muted">
                        {issueStatusLabel(i.status)} · {fmtDateTime(i.reportedAt)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="min-w-0">
            <CardTitle
              hint={
                cost && cost.totalHt !== null
                  ? `Coût des interventions sur 12 mois : ${formatEUR(Money.of(cost.totalHt))} HT (${pluriel(cost.priced, "chiffrée")} sur ${cost.count})`
                  : "Coût sur 12 mois : donnée manquante"
              }
            >
              Registre des équipements
            </CardTitle>
            {!reg.length ? (
              <EmptyState
                title="Aucun équipement"
                action={
                  canManage ? (
                    <Link href={`/haccp/equipements${q}`} className="text-sm text-accent hover:underline">
                      Ajouter les équipements
                    </Link>
                  ) : undefined
                }
              >
                Les équipements se créent dans HACCP › Équipements (frigos, four, lave-vaisselle, hotte…).
              </EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className={tableClass + " [&_th]:whitespace-nowrap"}>
                  <thead>
                    <tr>
                      <th>Équipement</th>
                      <th>Type</th>
                      <th>Pannes</th>
                      <th>Dernier entretien</th>
                      <th>Prochain entretien</th>
                      <th>Garantie</th>
                      <th className="!text-right">Coût 12 mois HT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reg.map((r) => (
                      <tr key={r.equipment.id}>
                        <td className="min-w-40">
                          <Link
                            href={`/maintenance/equipements/${r.equipment.id}`}
                            className="font-medium hover:text-accent"
                          >
                            {r.equipment.name}
                          </Link>
                          {r.equipment.location && <p className="text-xs text-muted">{r.equipment.location}</p>}
                        </td>
                        <td className="text-xs">{equipmentKindLabel(r.equipment.kind)}</td>
                        <td>
                          {r.openIssues ? (
                            <Badge tone={r.blockingIssues ? "danger" : "warning"}>{r.openIssues} en cours</Badge>
                          ) : (
                            <span className="text-xs text-muted">—</span>
                          )}
                        </td>
                        <td className="num">{fr(r.lastServiceOn)}</td>
                        <td>
                          {r.nextDue ? (
                            <>
                              <span className="num">{fr(r.nextDue)}</span>{" "}
                              {r.due === "overdue" ? (
                                <Badge tone="danger">en retard</Badge>
                              ) : r.due === "soon" ? (
                                <Badge tone="warning">bientôt</Badge>
                              ) : null}
                            </>
                          ) : (
                            <span className="text-xs text-muted">Non planifié</span>
                          )}
                        </td>
                        <td className="text-xs">
                          {r.equipment.warrantyUntil
                            ? r.underWarranty
                              ? `jusqu'au ${fr(r.equipment.warrantyUntil)}`
                              : "terminée"
                            : "—"}
                        </td>
                        <td className="num text-right whitespace-nowrap" data-cost={r.equipment.name}>
                          {r.cost12Ht !== null ? (
                            formatEUR(Money.of(r.cost12Ht))
                          ) : (
                            <span className="text-xs text-muted">—</span>
                          )}
                          {r.verdict?.replace && (
                            <>
                              <br />
                              <Badge tone="warning">à remplacer ?</Badge>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

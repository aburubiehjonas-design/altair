import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listIncidents } from "@/lib/services/incidents";
import { listIssues } from "@/lib/services/maintenance";
import { ACCIDENT_NOTICE, INCIDENT_KINDS, INCIDENT_SEVERITIES, incidentKindLabel, incidentSeverityLabel } from "@/lib/ops/service";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker, fmtDateTime } from "../../haccp/ui";
import { CloseIncidentForm, IncidentForm } from "../forms";

export const metadata: Metadata = { title: "Registre des incidents" };
const minus = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export default async function IncidentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("maintenance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canReport = hasPermission(s.ctx, "maintenance.report"), canManage = hasPermission(s.ctx, "maintenance.manage");
  const today = todayParis();
  const [rows, issues] = est ? await Promise.all([listIncidents(s.ctx, est.id, { from: minus(today, 89), to: today }), listIssues(s.ctx, est.id, { openOnly: true })]) : [[], []];
  const olderOpen = est ? (await listIncidents(s.ctx, est.id, { openOnly: true })).filter((o) => !rows.some((r) => r.id === o.id)) : [];
  const all = [...olderOpen, ...rows];
  return (
    <>
      <PageHeader eyebrow="ALTAIR Service du jour" title="Registre des incidents"
        description="Réclamation, accident, casse, vol, sécurité, hygiène : noté sur le moment avec photo, suivi jusqu'à la clôture. Les pannes d'équipement restent dans Maintenance."
        actions={<EstablishmentPicker action="/service/incidents" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="grid max-w-6xl gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
          <div className="min-w-0 space-y-6">
            <Card>
              <CardTitle hint="ouverts d'abord, puis 90 derniers jours">Incidents</CardTitle>
              {!all.length ? <EmptyState title="Aucun incident enregistré" /> : (
                <ul className="space-y-3">{all.map((i) => (
                  <li key={i.id} className={`rounded-xl border p-4 ${i.status === "ouvert" && i.severity === "grave" ? "border-danger/30 bg-danger/8" : "border-border bg-surface-2/60"}`}>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                      <span>{fmtDateTime(i.occurredAt)}</span><Badge>{incidentKindLabel(i.kind)}</Badge>
                      <Badge tone={i.severity === "grave" ? "danger" : i.severity === "important" ? "warning" : "neutral"}>{incidentSeverityLabel(i.severity)}</Badge>
                      <Badge tone={i.status === "ouvert" ? "warning" : "success"}>{i.status === "ouvert" ? "Ouvert" : "Clos"}</Badge><span>par {i.by}</span>
                    </div>
                    <p className="mt-2 font-semibold text-fg">{i.title}</p>
                    {i.description && <p className="whitespace-pre-line text-sm">{i.description}</p>}
                    {i.actionsTaken && <p className="text-sm text-muted">Sur le moment : {i.actionsTaken}</p>}
                    {i.accident && (
                      <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2" data-accident>
                        {([["Personne blessée", i.accident.victim], ["Témoins", i.accident.witnesses], ["Lésion", i.accident.injury], ["Soins", i.accident.care],
                          ["Arrêt de travail", i.accident.stoppage === "oui" ? "Oui" : i.accident.stoppage === "non" ? "Non" : "Pas encore connu"]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="inline text-muted">{k} : </dt><dd className="inline">{v}</dd></div>)}
                      </dl>
                    )}
                    {i.notifiedCount > 0 && <p className="mt-1 text-xs text-muted">{i.notifiedCount} responsable(s) ou RH prévenu(s) au signalement.</p>}
                    {i.kind === "accident" && i.status === "ouvert" && <p className="mt-1 text-xs text-warning">{ACCIDENT_NOTICE}</p>}
                    {i.hasPhoto && (
                      <a href={`/service/photo?type=incident&id=${i.id}`} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/service/photo?type=incident&id=${i.id}`} alt="Photo de l'incident" className="mt-2 h-28 w-40 rounded-xl border border-border object-cover" />
                      </a>
                    )}
                    {i.closedAt && <p className="mt-1 text-xs text-success">Clos par {i.closedBy} le {fmtDateTime(i.closedAt)} : {i.followUp}</p>}
                    {i.status === "ouvert" && canManage && <CloseIncidentForm id={i.id} />}
                  </li>
                ))}</ul>
              )}
            </Card>
            {issues.length > 0 && (
              <Card>
                <CardTitle hint="module Maintenance">Pannes d&apos;équipement en cours</CardTitle>
                <ul className="divide-y divide-border text-sm">{issues.map((p) => (
                  <li key={p.id} className="py-3"><a href={`/maintenance/pannes/${p.id}`} className="font-medium hover:text-accent">{p.equipmentName} : {p.title}</a> <span className="text-xs text-muted">· {fmtDateTime(p.reportedAt)}</span></li>
                ))}</ul>
              </Card>
            )}
          </div>
          {canReport && <Card id="signaler" className="h-fit min-w-0"><CardTitle>Signaler un incident</CardTitle><IncidentForm establishmentId={est.id} kinds={INCIDENT_KINDS} severities={INCIDENT_SEVERITIES} notice={ACCIDENT_NOTICE} /></Card>}
        </div>
      )}
    </>
  );
}

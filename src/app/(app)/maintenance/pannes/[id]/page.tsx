import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { MaintenanceError, getIssue, listInterventions } from "@/lib/services/maintenance";
import { INTERVENTION_KINDS, interventionKindLabel, issueSeverityLabel, issueStatusLabel } from "@/lib/ops/rules";
import { Money, formatEUR } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { fmtDateTime } from "../../../haccp/ui";
import { InterventionForm, IssueStatusForm } from "../../forms";

export const metadata: Metadata = { title: "Panne" };

export default async function IssuePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("maintenance.view");
  const { id } = await params;
  const sp = await searchParams;
  let issue;
  try { issue = await getIssue(s.ctx, id); } catch (e) { if (e instanceof MaintenanceError) notFound(); throw e; }
  const canManage = hasPermission(s.ctx.role, "maintenance.manage");
  const interventions = canManage || hasPermission(s.ctx.role, "maintenance.view") ? await listInterventions(s.ctx, issue.establishmentId, { issueId: issue.id }) : [];
  return (
    <>
      <PageHeader eyebrow="ALTAIR Maintenance" title={issue.title} description={`${issue.equipmentName} · signalée le ${fmtDateTime(issue.reportedAt)} par ${issue.by}`} />
      {sp.ok === "1" && <div className="mb-4"><Alert tone="success" title="Panne signalée. La direction la voit dans Maintenance et dans les Alertes." /></div>}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card className="min-w-0">
          <CardTitle>Panne</CardTitle>
          <p className="mb-2 flex flex-wrap gap-2"><Badge tone={issue.severity === "bloquant" ? "danger" : issue.severity === "genant" ? "warning" : "neutral"}>{issueSeverityLabel(issue.severity)}</Badge><Badge tone={issue.status === "resolu" ? "success" : "neutral"}>{issueStatusLabel(issue.status)}</Badge></p>
          {issue.description && <p className="mb-3 whitespace-pre-line text-sm">{issue.description}</p>}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {issue.hasPhoto && <a href={`/maintenance/photo/${issue.id}`} target="_blank" rel="noopener"><img src={`/maintenance/photo/${issue.id}`} alt="Photo de la panne" className="mb-3 max-h-72 rounded-lg border border-border" /></a>}
          {issue.status === "resolu" && <p className="text-sm text-success">Réparée le {fmtDateTime(issue.resolvedAt!)} : {issue.resolution}</p>}
          {canManage && <div className="mt-4"><IssueStatusForm id={issue.id} status={issue.status} /></div>}
          <p className="mt-4 text-sm"><Link href={`/maintenance/equipements/${issue.equipmentId}`} className="text-accent hover:underline">Fiche de l&apos;équipement</Link></p>
        </Card>
        <Card className="min-w-0">
          <CardTitle>Interventions</CardTitle>
          {interventions.length > 0 && <ul className="mb-4 divide-y divide-border text-sm">{interventions.map(({ i, by }) => (
            <li key={i.id} className={`py-2 ${i.cancelledAt ? "opacity-50" : ""}`}>
              <p className="font-medium">{i.performedOn.split("-").reverse().join("/")} · {interventionKindLabel(i.kind)}{i.costHt && ` · ${formatEUR(Money.of(i.costHt))} HT`}</p>
              <p className="text-xs text-muted">{i.description}{i.provider && ` · ${i.provider}`} · saisi par {by}</p>
            </li>
          ))}</ul>}
          {canManage ? <InterventionForm equipment={[{ id: issue.equipmentId, name: issue.equipmentName }]} kinds={INTERVENTION_KINDS} issueId={issue.status !== "resolu" ? issue.id : undefined} today={todayParis()} defaultKind="curative" />
            : !interventions.length && <p className="text-sm text-muted">Aucune intervention enregistrée.</p>}
        </Card>
      </div>
    </>
  );
}

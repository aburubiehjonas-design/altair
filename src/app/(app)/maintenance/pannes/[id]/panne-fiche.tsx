/** Fiche d'une panne : ce qui est signalé, qui appeler, les interventions. */
import Link from "next/link";
import { AddFold } from "@/components/ui/add-fold";
import { Img } from "@/components/ui/img";
import { equipmentForCorrection, listInterventions } from "@/lib/services/compliance/maintenance";
import { whoToCall } from "@/lib/services/compliance/maintenance-contacts";
import { INTERVENTION_KINDS, ISSUE_SEVERITIES, issueSeverityLabel, issueStatusLabel } from "@/lib/ops/rules";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import { CorrectIssueForm, InterventionForm, IssueStatusForm } from "../../forms";
import { InterventionList } from "../../intervention-list";

import { Phone } from "lucide-react";
import { telHref } from "@/lib/administratif/directory";
import { linkButton } from "../../../administratif/admin-shell";
import { fr, type Panne } from "./panne-commun";

export function SignalementPanne({
  issue,
  taken,
  canManage,
  canCorrect,
  others,
}: {
  issue: Panne["issue"];
  taken: { by: string; at: Date } | undefined;
  canManage: boolean;
  canCorrect: boolean;
  others: Awaited<ReturnType<typeof equipmentForCorrection>>;
}) {
  return (
    <Card className="min-w-0">
      <CardTitle>Panne</CardTitle>
      <p className="mb-2 flex flex-wrap gap-2">
        <Badge tone={issue.severity === "bloquant" ? "danger" : issue.severity === "genant" ? "warning" : "neutral"}>
          {issueSeverityLabel(issue.severity)}
        </Badge>
        <Badge tone={issue.status === "resolu" ? "success" : "neutral"}>{issueStatusLabel(issue.status)}</Badge>
      </p>
      {taken && (
        <p className="mb-3 text-sm" data-taken-by>
          Prise en charge par {taken.by} le {fmtDateTime(taken.at)}
        </p>
      )}
      {issue.description && <p className="mb-3 whitespace-pre-line text-sm">{issue.description}</p>}
      {issue.hasPhoto && (
        <a href={`/maintenance/photo/${issue.id}`} target="_blank" rel="noopener">
          <Img
            src={`/maintenance/photo/${issue.id}`}
            alt="Photo de la panne"
            className="mb-3 max-h-72 rounded-xl border border-border"
          />
        </a>
      )}
      {issue.status === "resolu" && (
        <p className="text-sm text-success">
          Réparée le {fr(todayParis(issue.resolvedAt!))} : {issue.resolution}
        </p>
      )}
      {canManage && (
        <div className="mt-4">
          <IssueStatusForm id={issue.id} status={issue.status} />
        </div>
      )}
      {canCorrect && (
        <div className="mt-2">
          <CorrectIssueForm issue={issue} equipment={others} severities={ISSUE_SEVERITIES} />
        </div>
      )}
    </Card>
  );
}

export function QuiAppeler({
  issue,
  callable,
  canManage,
  today,
}: {
  issue: Panne["issue"];
  callable: Awaited<ReturnType<typeof whoToCall>>;
  canManage: boolean;
  today: string;
}) {
  return (
    <Card className="min-w-0" data-who-to-call>
      <CardTitle>Qui appeler</CardTitle>
      {issue.warrantyUntil && issue.warrantyUntil >= today && (
        <div className="mb-3">
          <Alert
            tone="info"
            title={`Sous garantie jusqu'au ${fr(issue.warrantyUntil)} : demandez la prise en charge avant de payer.`}
          />
        </div>
      )}
      {callable.length ? (
        <ul className="space-y-3">
          {callable.map((c) => (
            <li key={c.name} className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <span className="min-w-0 break-words text-sm">
                <span className="font-medium">{c.name}</span>
                <span className="block text-xs text-muted">{c.why}</span>
              </span>
              {c.phone ? (
                <a href={telHref(c.phone)} className={linkButton()}>
                  <Phone className="h-4 w-4" aria-hidden />
                  Appeler le {c.phone}
                </a>
              ) : (
                <span className="text-xs text-muted">Numéro : donnée manquante</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">Aucun dépanneur noté pour cet équipement.</p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link
          href={`/administratif/pannes/${issue.equipmentId}`}
          className="inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline lg:min-h-8"
        >
          {canManage && !issue.servicePartner ? "Noter le dépanneur" : "Fiche de l'équipement"}
        </Link>
      </div>
    </Card>
  );
}

export function InterventionsPanne({
  data,
  interventions,
  facturee,
  canManage,
  today,
}: {
  data: Panne;
  canManage: boolean;
  today: string;
  interventions: Awaited<ReturnType<typeof listInterventions>>;
  facturee: boolean;
}) {
  const { issue, costs } = data;
  return (
    <Card className="min-w-0">
      <CardTitle>Interventions</CardTitle>
      {interventions.length > 0 && (
        <div className="mb-4">
          <InterventionList rows={interventions} costs={costs} manage={canManage} />
        </div>
      )}
      {facturee && interventions.some((x) => x.i.costHt && !x.i.cancelledAt) && (
        <p className="mb-3 text-xs text-muted">
          Le coût de ces interventions n&apos;est pas compté : la facture rattachée fait foi.
        </p>
      )}
      {canManage ? (
        <AddFold label="Noter une intervention">
          <InterventionForm
            equipment={[{ id: issue.equipmentId, name: issue.equipmentName }]}
            kinds={INTERVENTION_KINDS}
            issueId={issue.id}
            repaired={issue.status === "resolu"}
            today={today}
            defaultKind="curative"
          />
        </AddFold>
      ) : (
        !interventions.length && <p className="text-sm text-muted">Aucune intervention enregistrée.</p>
      )}
    </Card>
  );
}

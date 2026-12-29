/** Fiche d'une panne : ce qui est signalé, qui appeler, les interventions. */
import { telHref } from "@/lib/contact";
import Link from "next/link";
import { AddFold } from "@/components/ui/add-fold";
import { ActionForm } from "@/components/ui/action-form";
import { Img } from "@/components/ui/img";
import { equipmentForCorrection } from "@/lib/services/compliance/maintenance-signalements";
import { listInterventions } from "@/lib/services/compliance/maintenance-lecture";
import { whoToCall } from "@/lib/services/compliance/maintenance-contacts";
import type { issueNotes, pastRepairs } from "@/lib/services/compliance/maintenance-suivi";
import { INTERVENTION_KINDS, ISSUE_SEVERITIES, issueSeverityLabel, issueStatusLabel } from "@/lib/ops/rules";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import { CorrectIssueForm, InterventionForm, IssueStatusForm } from "../../forms";
import { addIssueNoteAction, addPrecisionAction } from "../../actions";
import { LongList } from "../../../administratif/long-list";
import { InterventionList } from "../../intervention-list";

import { MessageSquare, Phone } from "lucide-react";
import { CopyButton } from "@/components/ui/copy-button";
import { callMessage, plateOf, smsHref } from "@/lib/maintenance/call";
import { dayWords, newsText, withReplaced } from "@/lib/maintenance/passage";
import { isPremises } from "@/lib/maintenance/rules";
import { linkButton } from "../../../administratif/admin-shell";
import { fr, type Panne } from "./panne-commun";

/** Les trois dernières nouvelles ; les plus anciennes repliées, et un jour de passage changé dit comme tel (C06-458). */
function Nouvelles({ notes }: { notes: NonNullable<ReturnType<Awaited<ReturnType<typeof issueNotes>>["get"]>> }) {
  const all = withReplaced(notes);
  const list = (rows: typeof all) => (
    <ul className="space-y-1.5" data-issue-notes>
      {rows.map((n) => (
        <li key={n.id} className="break-words text-sm">
          <span className={n.replaced ? "text-muted" : "font-medium"}>{newsText(n)}</span>
          {n.replaced && <span className="text-xs text-muted"> (date changée depuis)</span>}{" "}
          <span className="text-xs text-muted">
            {n.by}, le {fmtDateTime(n.at)}
          </span>
        </li>
      ))}
    </ul>
  );
  if (!all.length) return null;
  const older = all.slice(3);
  return (
    <div className="mb-3">
      {list(older.length > 1 ? all.slice(0, 3) : all)}
      {older.length > 1 && (
        <details className="mt-1" data-older-news>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-accent hover:underline lg:min-h-8">
            {older.length} nouvelles plus anciennes
          </summary>
          {list(older)}
        </details>
      )}
    </div>
  );
}

export function SignalementPanne({
  issue,
  taken,
  notes,
  visit,
  today,
  canManage,
  canCorrect,
  precision,
  others,
}: {
  issue: Panne["issue"];
  taken: { by: string; at: Date; gone: boolean } | undefined;
  notes: NonNullable<ReturnType<Awaited<ReturnType<typeof issueNotes>>["get"]>>;
  /** Jour du prochain passage du dépanneur, ou null. */
  visit: string | null;
  today: string;
  canManage: boolean;
  canCorrect: boolean;
  /** Ce que l'équipe peut encore dire, sans gérer la panne : une précision, ou qu'elle n'est pas réparée. */
  precision: "precision" | "revenue" | null;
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
          {taken.gone && (
            <strong className="font-medium">
              , qui n&apos;a plus accès à ALTAIR : à suivre par quelqu&apos;un d&apos;autre
            </strong>
          )}
        </p>
      )}
      {visit && (
        <div className="mb-3" data-planned-visit={visit}>
          <Alert
            tone={visit < today ? "warning" : "info"}
            title={
              visit < today
                ? `Le dépanneur devait passer ${dayWords(visit)}`
                : `Le dépanneur passe ${visit === today ? "aujourd'hui" : dayWords(visit)}`
            }
          >
            {visit < today &&
              (canManage
                ? "Notez l'intervention plus bas, ou donnez la nouvelle date."
                : "Rien n'est encore noté sur ce passage : demandez à la direction s'il a eu lieu.")}
          </Alert>
        </div>
      )}
      <Nouvelles notes={notes} />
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
      {canManage && issue.status !== "resolu" && (
        <div className="mt-3">
          <AddFold label="Donner une nouvelle à l'équipe">
            <ActionForm action={addIssueNoteAction} hidden={{ id: issue.id }} submit="Noter" reset>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="iss-v">Jour du passage, s&apos;il est connu</Label>
                  <Input id="iss-v" name="visitOn" type="date" min={today} />
                </div>
                <div>
                  <Label htmlFor="iss-n">Nouvelle</Label>
                  <Input id="iss-n" name="note" maxLength={300} placeholder="Vers 14 h, pièce commandée" />
                </div>
              </div>
              {visit && (
                <label className="flex min-h-11 items-center gap-3 text-sm lg:min-h-8">
                  <input type="checkbox" name="visitOff" className="h-5 w-5 shrink-0" />
                  Le passage prévu {dayWords(visit)} est annulé
                </label>
              )}
            </ActionForm>
          </AddFold>
        </div>
      )}
      {precision && (
        <div className="mt-3" data-precision={precision}>
          <AddFold label={precision === "revenue" ? "Toujours en panne ?" : "Ajouter une précision"}>
            <ActionForm
              action={addPrecisionAction}
              hidden={{ id: issue.id }}
              submit={precision === "revenue" ? "Rouvrir la panne" : "Envoyer aux responsables"}
              reset
            >
              <Label htmlFor="iss-p" required>
                Ce que vous voyez
              </Label>
              <Input
                id="iss-p"
                name="note"
                required
                minLength={3}
                maxLength={300}
                placeholder="Ne démarre plus du tout"
              />
            </ActionForm>
          </AddFold>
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
  const premises = isPremises({ name: issue.equipmentName, kind: issue.equipmentKind });
  const plate = premises ? null : plateOf(issue);
  const message = callMessage(issue, premises);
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
            <li key={`${c.name} ${c.phone}`} className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <span className="min-w-0 break-words text-sm">
                <span className="font-medium">{c.name}</span>
                <span className="block text-xs text-muted">{c.why}</span>
              </span>
              {c.phone ? (
                <span className="flex flex-wrap gap-2">
                  <a href={telHref(c.phone)} className={linkButton()}>
                    <Phone className="h-4 w-4" aria-hidden />
                    Appeler le {c.phone}
                  </a>
                  {smsHref(c.phone, message) && (
                    <a
                      href={smsHref(c.phone, message)!}
                      className={linkButton("secondary")}
                      aria-label={`Préparer un SMS pour ${c.name}`}
                    >
                      <MessageSquare className="h-4 w-4" aria-hidden />
                      Écrire un SMS
                    </a>
                  )}
                </span>
              ) : (
                <span className="text-xs text-muted">Numéro : donnée manquante</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">Aucun dépanneur noté pour cet équipement.</p>
      )}
      {!premises && (
        <p className="mt-3 break-words text-sm" data-plate>
          <span className="text-muted">À lui donner :</span> {plate ?? "marque et modèle, donnée manquante"}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link
          href={`/administratif/pannes/${issue.equipmentId}`}
          className="inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline lg:min-h-8"
        >
          {canManage && !issue.servicePartner ? "Noter le dépanneur" : "Fiche de l'équipement"}
        </Link>
        <CopyButton text={message} label="Copier le message" />
      </div>
    </Card>
  );
}

export function DejaRepare({ name, past }: { name: string; past: Awaited<ReturnType<typeof pastRepairs>> }) {
  return (
    <Card className="min-w-0" data-past-repairs>
      <CardTitle hint={name}>Déjà réparé ({past.length})</CardTitle>
      <LongList
        first={3}
        rows={past.map((x) => (
          <li key={x.id}>
            <Link href={`/maintenance/pannes/${x.id}`} className="block py-2.5 text-sm hover:text-accent">
              <span className="block break-words font-medium">{x.title}</span>
              <span className="block break-words text-xs text-muted">
                {fr(x.resolvedAt && todayParis(x.resolvedAt))} : {x.resolution ?? "Donnée manquante"}
              </span>
            </Link>
          </li>
        ))}
      />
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

import { RestaurantFiche } from "@/components/ui/lien-ici";
import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { MaintenanceError } from "@/lib/services/compliance/maintenance";
import { canCorrectIssue, equipmentForCorrection } from "@/lib/services/compliance/maintenance-signalements";
import { issuesTakenBy, listInterventions } from "@/lib/services/compliance/maintenance-lecture";
import { plannedVisits } from "@/lib/services/compliance/maintenance-passages";
import { canSayStillBroken, issueNotes, pastRepairs } from "@/lib/services/compliance/maintenance-suivi";
import { whoToCall } from "@/lib/services/compliance/maintenance-contacts";
import { issueRepairs } from "@/lib/services/compliance/maintenance-repairs";
import { TEAM_STAGES, isPremises, skippedStages, stagesFor } from "@/lib/maintenance/rules";
import { siPersonne } from "@/lib/notify/prevenu";
import { todayParis } from "@/lib/web/scope";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";

import { DevisPanne } from "./panne-devis";
import { Stages } from "./panne-etapes";
import { FacturePanne } from "./panne-facture";
import { DejaRepare, InterventionsPanne, QuiAppeler, SignalementPanne } from "./panne-fiche";
import type { IssueNote } from "@/lib/services/compliance/maintenance-suivi";
import type { RepairContact } from "@/lib/services/compliance/maintenance-contacts";

export const metadata: Metadata = { title: "Panne" };

/** La panne, ses interventions et sa facture. */
function PanneColumn({
  issue,
  taken,
  notes,
  visit,
  today,
  canManage,
  canCorrect,
  s,
  others,
  callable,
  past,
  data,
  interventions,
  active,
}: {
  issue: Awaited<ReturnType<typeof issueRepairs>>["issue"];
  taken: { by: string; at: Date; gone: boolean } | undefined;
  notes: IssueNote[];
  visit: string | null;
  today: string;
  canManage: boolean;
  canCorrect: boolean;
  s: Awaited<ReturnType<typeof requirePage>>;
  others: never[] | { id: string; name: string }[];
  callable: never[] | RepairContact[];
  past: never[] | { id: string; title: string; resolution: string | null; resolvedAt: Date | null }[];
  data: Awaited<ReturnType<typeof issueRepairs>>;
  interventions: Awaited<ReturnType<typeof listInterventions>>;
  active: Awaited<ReturnType<typeof issueRepairs>>["invoices"][number] | null;
}) {
  return (
    <div className="min-w-0 space-y-6">
      <SignalementPanne
        issue={issue}
        taken={taken}
        notes={notes}
        visit={visit}
        today={today}
        canManage={canManage}
        canCorrect={canCorrect}
        precision={
          canManage || issue.retired || !hasPermission(s.ctx, "maintenance.report")
            ? null
            : issue.status !== "resolu"
              ? "precision"
              : canSayStillBroken(issue)
                ? "revenue"
                : null
        }
        others={others}
      />

      {issue.status !== "resolu" && !issue.retired && (
        <QuiAppeler issue={issue} callable={callable} canManage={canManage} today={today} />
      )}
      {past.length > 0 && <DejaRepare name={issue.equipmentName} past={past} />}
      <InterventionsPanne
        data={data}
        interventions={interventions}
        facturee={!!active}
        canManage={canManage}
        today={today}
      />
    </div>
  );
}

export default async function IssuePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("maintenance.view");
  const { id } = await params;
  const sp = await searchParams;
  // Rien ne dit « prévenus » quand personne n'a reçu l'alerte (C16-231).
  const chef = hasPermission(s.ctx, "maintenance.manage") || hasPermission(s.ctx, "maintenance.approve");
  const suite = new Map([
    ["1", " La direction et les responsables maintenance sont prévenus."],
    ["personne", siPersonne(false, chef)],
    ["deja", ""],
  ]).get(String(sp.ok));
  let data;
  try {
    data = await issueRepairs(s.ctx, id);
  } catch (e) {
    if (e instanceof MaintenanceError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  const { issue, costs, invoices, validated, stage, closed, waitingInvoice, pricedVisit } = data;
  const canManage = hasPermission(s.ctx, "maintenance.manage"),
    canApprove = hasPermission(s.ctx, "maintenance.approve");
  const canCorrect = canCorrectIssue(s.ctx, issue);
  const [interventions, others, callable, taken, notes, past, visit] = await Promise.all([
    listInterventions(s.ctx, issue.establishmentId, { issueId: issue.id }),
    canCorrect ? equipmentForCorrection(s.ctx, issue.id) : [],
    issue.status !== "resolu" && !issue.retired ? whoToCall(s.ctx, issue, validated?.repairer ?? null) : [],
    issuesTakenBy(s.ctx, [issue]).then((m) => m.get(issue.id)),
    issueNotes(s.ctx, [issue.id]).then((m) => m.get(issue.id) ?? []),
    // Les locaux réunissent tout : une ampoule n'éclaire pas une fuite.
    isPremises({ name: issue.equipmentName, kind: issue.equipmentKind }) ? [] : pastRepairs(s.ctx, issue),
    issue.status === "resolu"
      ? null
      : plannedVisits(s.ctx.organizationId, "maintenance_issue", [issue.id]).then((m) => m.get(issue.id) ?? null),
  ]);
  const active = invoices.find((i) => !i.cancelledAt) ?? null;
  const today = todayParis();
  return (
    <>
      <RestaurantFiche id={issue.establishmentId} />
      {!hasPermission(s.ctx, "compliance.view") && (
        // L'équipe n'a pas le menu Administratif, donc pas de fil d'Ariane.
        <Link
          href={`/administratif/pannes?e=${issue.establishmentId}`}
          className="mb-1 inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline lg:min-h-8"
        >
          ‹ Pannes et entretien
        </Link>
      )}
      <PageHeader
        title={issue.title}
        meta={`${issue.equipmentName} · signalée le ${fmtDateTime(issue.reportedAt)} par ${issue.by}`}
      />
      {suite !== undefined && (
        <div className="mb-4">
          <Alert tone={sp.ok === "personne" && suite ? "warning" : "success"} title={`Panne signalée.${suite}`} />
        </div>
      )}

      <div className={costs ? undefined : "max-w-3xl"}>
        {costs ? (
          <Stages stage={stage} closed={closed} skipped={skippedStages(data)} stages={stagesFor(issue.status)} />
        ) : (
          // L'équipe ne voit pas les devis : rien n'est dit d'eux.
          <Stages stage={issue.status} closed={issue.status === "resolu"} stages={TEAM_STAGES} />
        )}
      </div>
      {costs && closed && issue.status === "resolu" && (
        <div className="mb-4">
          <Alert
            tone="success"
            title={
              active
                ? "Panne clôturée : réparée et facture rattachée."
                : pricedVisit
                  ? "Panne clôturée : réparée, coût noté avec l'intervention."
                  : "Panne clôturée : réparée, aucun devis validé (pas de facture attendue)."
            }
          />
        </div>
      )}
      {costs && waitingInvoice && (
        <div className="mb-4">
          <Alert tone="info" title="Réparée : facture du réparateur attendue.">
            {[
              data.invoicesArrive &&
                "Elle se rattache toute seule dès qu'elle arrive dans Pennylane (même réparateur, montant proche du devis validé).",
              canManage &&
                (data.invoicesArrive
                  ? "Vous pouvez aussi déposer le PDF plus bas."
                  : "Déposez-la plus bas dès que vous la recevez."),
            ]
              .filter(Boolean)
              .join(" ")}
          </Alert>
        </div>
      )}

      {issue.status !== "resolu" && issue.retired && (
        <div className="mb-4">
          <Alert tone="info" title="Cet équipement a été retiré : sa panne n'est plus rappelée." />
        </div>
      )}
      <div className={costs ? "grid grid-cols-1 items-start gap-6 xl:grid-cols-2" : "max-w-3xl"}>
        <PanneColumn
          issue={issue}
          taken={taken}
          notes={notes}
          visit={visit}
          today={today}
          canManage={canManage}
          canCorrect={canCorrect}
          s={s}
          others={others}
          callable={callable}
          past={past}
          data={data}
          interventions={interventions}
          active={active}
        />
        {costs && (
          <div className="min-w-0 space-y-6">
            <DevisPanne
              data={data}
              facturee={!!active || pricedVisit}
              today={today}
              canManage={canManage}
              canApprove={canApprove}
            />
            <FacturePanne data={data} active={active} canManage={canManage} today={today} />
          </div>
        )}
      </div>
    </>
  );
}

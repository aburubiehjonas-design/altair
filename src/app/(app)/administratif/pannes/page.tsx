import type { Metadata } from "next";
import Link from "next/link";
import { Euro, Wrench } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { equipmentRegister, retiredEquipment } from "@/lib/services/compliance/maintenance";
import { issuesTakenBy, listInterventions, listIssues } from "@/lib/services/compliance/maintenance-lecture";
import { pendingQuotes, seesRepairCosts } from "@/lib/services/compliance/maintenance-repairs";
import { REGISTER_CHOICES } from "@/lib/admin/safety";
import { INTERVENTION_KINDS } from "@/lib/ops/rules";
import { byNaturalName } from "@/lib/maintenance/choice";
import { lastDate } from "@/lib/maintenance/rules";
import { AddFold } from "@/components/ui/add-fold";
import { Ailleurs } from "@/components/ui/ailleurs";
import { PhoneFold } from "@/components/ui/phone-fold";
import { Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { COMMON_EQUIPMENT, missingCommon } from "@/lib/maintenance/starter";
import { pluriel } from "@/lib/format/pluriel";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { pickEstablishment } from "../../rh/rh-shell";
import { issueNotes } from "@/lib/services/compliance/maintenance-suivi";
import { plannedVisits } from "@/lib/services/compliance/maintenance-passages";
import { dayWords, newsText, pastVisitText, visitMoment } from "@/lib/maintenance/passage";
import { InterventionForm } from "../../maintenance/forms";
import { AdminShell, linkButton } from "../admin-shell";
import { LongList } from "../long-list";
import {
  DevisAValider,
  EquipementsCourants,
  EquipementsRetires,
  Historique,
  IssueRow,
  LigneEntretien,
  NouvelEquipement,
} from "./parties";

export const metadata: Metadata = { title: "Administratif · Pannes et entretien" };
/** Administratif › Pannes et entretien (audit 360°, chantier 06) : pannes en cours, devis, entretiens prévus et historique. */
export default async function IssuesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("maintenance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(s.ctx, p);
  const manage = can("maintenance.manage");
  const today = todayParis();
  const costs = seesRepairCosts(s.ctx);
  const [issues, quotes, equipment, done, retired] = await Promise.all([
    listIssues(s.ctx, est.id),
    costs ? pendingQuotes(s.ctx, [est.id]) : [],
    equipmentRegister(s.ctx, est.id),
    listInterventions(s.ctx, est.id).then((l) =>
      l.filter((x) => !x.i.cancelledAt).map((x) => ({ ...x.i, equipmentName: x.equipmentName })),
    ),
    retiredEquipment(s.ctx, est.id),
  ]);
  const open = issues.filter((i) => i.status !== "resolu" && !i.retired);
  const [taken, notes, visits, services] = await Promise.all([
    issuesTakenBy(s.ctx, open),
    issueNotes(
      s.ctx,
      open.map((i) => i.id),
    ),
    plannedVisits(
      s.ctx.organizationId,
      "maintenance_issue",
      open.map((i) => i.id),
    ),
    plannedVisits(
      s.ctx.organizationId,
      "equipment",
      equipment.map((r) => r.equipment.id),
    ),
  ]);
  // La dernière nouvelle, et le passage prévu si elle n'en parle pas.
  const newsOf = (id: string) => {
    const last = notes.get(id)?.[0],
      on = visits.get(id);
    return [
      on && last?.visitOn !== on && `Passage prévu ${dayWords(on)}`,
      last && newsText(last),
      on && visitMoment(on, today) === "passe" && `passage ${pastVisitText(manage)}`,
    ]
      .filter(Boolean)
      .join(" · ");
  };
  // Un équipement retiré garde ses pannes dans l'historique : elles ne sont plus à suivre.
  // La plus récemment réparée d'abord : c'est la date affichée (C06-438).
  const fixed = issues.filter((i) => i.status === "resolu" || i.retired).sort((a, b) => lastDate(b) - lastDate(a));
  // Un rendez-vous pris compte autant que la date calculée : sans lui, un passage demain restait en bas de liste (C12-237).
  const next = (r: (typeof equipment)[number]) =>
    [r.nextDue, services.get(r.equipment.id)].reduce((a, b) => (a && b ? (a < b ? a : b) : a || b), null) ?? "9999";
  const planned = [...equipment].sort(
    (a, b) => next(a).localeCompare(next(b)) || byNaturalName(a.equipment, b.equipment),
  );
  // Proposés tant qu'il en manque plusieurs : ensuite, le formulaire simple suffit.
  const missing = missingCommon(equipment.map((r) => r.equipment));
  const common = missing.length >= COMMON_EQUIPMENT.length / 2 ? missing : [];
  const takerOf = (id: string) => {
    const t = taken.get(id);
    return t && (t.gone ? `${t.by} (accès retiré)` : t.by);
  };
  return (
    <AdminShell
      path="/administratif/pannes"
      title="Pannes et entretien"
      description={`Une panne se signale au téléphone avec une photo, puis se suit jusqu'à la ${manage ? "facture" : "réparation"}.`}
      est={est}
      ests={scope.establishments}
      menu={can("compliance.view")}
      actions={
        <>
          {can("maintenance.report") && (
            <Link href={`/maintenance/panne?e=${est.id}`} className={linkButton("primary")}>
              <Wrench className="h-4 w-4" aria-hidden />
              Signaler une panne
            </Link>
          )}
          {costs && (
            <Link href={`/administratif/pannes/couts?e=${est.id}`} className={linkButton("secondary")}>
              <Euro className="h-4 w-4" aria-hidden />
              Coûts de l&apos;année
            </Link>
          )}
        </>
      }
    >
      <Ailleurs
        here={est.id}
        restaurants={scope.establishments}
        count={async (id) => (await listIssues(s.ctx, id, { openOnly: true })).length}
        label={(n) => `${pluriel(n, "panne")} en cours`}
        href={(id) => `/administratif/pannes?e=${id}`}
      />
      {quotes.length > 0 && <DevisAValider quotes={quotes} mine={can("maintenance.approve")} />}
      <div className="grid items-start gap-x-5 xl:grid-cols-2">
        <Card className="mb-5 min-w-0" data-open-issues>
          <CardTitle>Pannes en cours ({open.length})</CardTitle>
          {open.length ? (
            <LongList
              rows={open.map((i) => (
                <IssueRow key={i.id} i={i} taken={takerOf(i.id)} news={newsOf(i.id)} />
              ))}
            />
          ) : (
            <p className="text-sm text-muted">Aucune panne en cours.</p>
          )}
        </Card>
        <Card className="mb-5 min-w-0" data-maintenance-plan>
          <CardTitle hint="La prochaine date vient du dernier entretien noté">Entretien des équipements</CardTitle>
          {equipment.length ? (
            <PhoneFold label={pluriel(equipment.length, "équipement")}>
              <LongList
                rows={planned.map((r) => (
                  <LigneEntretien
                    key={r.equipment.id}
                    r={r}
                    visit={services.get(r.equipment.id)}
                    today={today}
                    costs={costs}
                    manage={manage}
                  />
                ))}
              />
            </PhoneFold>
          ) : (
            <p className="text-sm text-muted">
              Aucun équipement. Une panne des locaux se signale déjà. Ajoutez vos équipements pour suivre leurs pannes
              et leur entretien.
            </p>
          )}
          {retired.length > 0 && <EquipementsRetires retired={retired} />}
          {manage && equipment.length > 0 && (
            <div className="mt-3">
              <AddFold label="Noter un entretien ou une réparation">
                <InterventionForm
                  establishmentId={est.id}
                  equipment={equipment.map((r) => ({
                    id: r.equipment.id,
                    name: r.equipment.name,
                    kind: r.equipment.kind,
                    every: r.equipment.serviceEveryMonths,
                  }))}
                  kinds={INTERVENTION_KINDS}
                  known={open.map((i) => ({ id: i.id, equipmentId: i.equipmentId, title: i.title }))}
                  registerTopics={can("compliance.manage") ? REGISTER_CHOICES : []}
                  today={today}
                />
              </AddFold>
            </div>
          )}
          {manage && can("haccp.manage") && common.length > 0 && (
            <div className="mt-3" data-common-equipment>
              <EquipementsCourants est={est.id} common={common} open={!equipment.length} />
            </div>
          )}
          {manage && can("haccp.manage") && (
            <div className="mt-2">
              <NouvelEquipement est={est.id} />
            </div>
          )}
        </Card>
      </div>
      {(fixed.length > 0 || done.length > 0) && <Historique fixed={fixed} done={done} costs={costs} />}
    </AdminShell>
  );
}

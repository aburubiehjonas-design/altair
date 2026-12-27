import type { Metadata } from "next";
import Link from "next/link";
import { Euro, Wrench } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  equipmentRegister,
  issuesTakenBy,
  listInterventions,
  listIssues,
  retiredEquipment,
} from "@/lib/services/compliance/maintenance";
import { pendingQuotes, seesRepairCosts } from "@/lib/services/compliance/maintenance-repairs";
import { EQUIPMENT_KINDS } from "@/lib/haccp/rules";
import { REGISTER_CHOICES } from "@/lib/admin/safety";
import { INTERVENTION_KINDS, interventionKindLabel, issueSeverityLabel, issueStatusLabel } from "@/lib/ops/rules";
import { Money, formatEUR } from "@/lib/finance";
import { byNaturalName } from "@/lib/maintenance/choice";
import { AddFold } from "@/components/ui/add-fold";
import { Ailleurs } from "@/components/ui/ailleurs";
import { ActionForm } from "@/components/ui/action-form";
import { PhoneFold } from "@/components/ui/phone-fold";
import { Badge, Card, CardTitle, EmptyState, Input, Label, Select } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import { COMMON_EQUIPMENT, missingCommon } from "@/lib/maintenance/starter";
import { pluriel } from "@/lib/format/pluriel";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { pickEstablishment } from "../../rh/rh-shell";
import { issueNotes } from "@/lib/services/compliance/maintenance-suivi";
import { plannedVisits } from "@/lib/services/compliance/maintenance-passages";
import { dayWords, newsText } from "@/lib/maintenance/passage";
import { InterventionForm } from "../../maintenance/forms";
import { AdminShell, linkButton } from "../admin-shell";
import { LongList, opener } from "../long-list";
import { addCommonEquipmentAction, addEquipmentAction } from "./actions";

export const metadata: Metadata = { title: "Administratif · Pannes et entretien" };
const fr = (iso: string) => iso.split("-").reverse().join("/");

type Issue = Awaited<ReturnType<typeof listIssues>>[number];
function IssueRow({ i, taken, news }: { i: Issue; taken?: string; news?: string }) {
  return (
    <li data-issue={i.status}>
      <Link
        href={`/maintenance/pannes/${i.id}`}
        className="flex min-h-14 items-center justify-between gap-3 py-2.5 text-sm hover:text-accent"
      >
        <span className="min-w-0">
          <span className="block break-words font-medium">
            {i.equipmentName} <span className="font-normal text-muted">· {i.title}</span>
          </span>
          <span className="block text-xs text-muted">
            {i.retired && i.status !== "resolu" ? "Équipement retiré" : issueStatusLabel(i.status)}
            {taken && ` par ${taken}`} · {taken && "signalée "}le {fmtDateTime(i.reportedAt)}
          </span>
          {news && (
            <span className="mt-0.5 block break-words text-xs font-medium" data-issue-news>
              {news}
            </span>
          )}
        </span>
        {i.status !== "resolu" && !i.retired && (
          <Badge tone={i.severity === "bloquant" ? "danger" : i.severity === "genant" ? "warning" : "neutral"}>
            {issueSeverityLabel(i.severity).split(" (")[0]}
          </Badge>
        )}
      </Link>
    </li>
  );
}

/** Lignes d'historique affichées ; au-delà, la page le dit au lieu de laisser croire que tout est là. */
const SHOWN = 100;
const part = "mb-1 text-sm font-semibold text-muted";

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
    return [on && last?.visitOn !== on && `Passage prévu ${dayWords(on)}`, last && newsText(last)]
      .filter(Boolean)
      .join(" · ");
  };
  // Un équipement retiré garde ses pannes dans l'historique : elles ne sont plus à suivre.
  const fixed = issues.filter((i) => i.status === "resolu" || i.retired);
  const planned = [...equipment].sort(
    (a, b) => (a.nextDue ?? "9999").localeCompare(b.nextDue ?? "9999") || byNaturalName(a.equipment, b.equipment),
  );
  // Proposés tant qu'il en manque plusieurs : ensuite, le formulaire simple suffit.
  const missing = missingCommon(equipment.map((r) => r.equipment));
  const common = missing.length >= COMMON_EQUIPMENT.length / 2 ? missing : [];
  return (
    <AdminShell
      path="/administratif/pannes"
      title="Pannes et entretien"
      description="Une panne se signale au téléphone avec une photo, puis se suit jusqu'à la facture."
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
        count={async (id) => (await listIssues(s.ctx, id)).filter((i) => i.status !== "resolu" && !i.retired).length}
        label={(n) => `${pluriel(n, "panne")} en cours`}
        href={(id) => `/administratif/pannes?e=${id}`}
      />
      {quotes.length > 0 && (
        <Card className="mb-5" data-pending-quotes>
          <CardTitle hint={can("maintenance.approve") ? "À valider par vous" : "En attente de la direction"}>
            Devis à valider ({quotes.length})
          </CardTitle>
          <ul className="divide-y divide-border">
            {quotes.map((x) => (
              <li key={x.id}>
                <Link
                  href={`/maintenance/pannes/${x.issueId}`}
                  className="flex min-h-14 items-center justify-between gap-3 py-2.5 text-sm hover:text-accent"
                >
                  <span className="min-w-0">
                    <span className="block break-words font-medium">{x.equipmentName}</span>
                    <span className="block break-words text-xs text-muted">
                      {x.title} · {x.repairer}
                    </span>
                  </span>
                  <span className="num shrink-0 font-semibold">
                    {x.amountHt
                      ? `${formatEUR(Money.of(x.amountHt))} HT`
                      : x.amountTtc
                        ? `${formatEUR(Money.of(x.amountTtc))} TTC`
                        : "Donnée manquante"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="grid items-start gap-x-5 xl:grid-cols-2">
        <Card className="mb-5 min-w-0" data-open-issues>
          <CardTitle>Pannes en cours ({open.length})</CardTitle>
          {open.length ? (
            <LongList
              rows={open.map((i) => (
                <IssueRow key={i.id} i={i} taken={taken.get(i.id)?.by} news={newsOf(i.id)} />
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
                  <li key={r.equipment.id} data-equipment={r.equipment.name}>
                    <Link
                      href={`/administratif/pannes/${r.equipment.id}`}
                      className="flex min-h-14 items-center justify-between gap-3 py-2.5 text-sm hover:text-accent"
                    >
                      <span className="min-w-0">
                        <span className="block break-words font-medium">{r.equipment.name}</span>
                        <span className="block text-xs text-muted first-letter:uppercase">
                          {[
                            r.equipment.location,
                            r.lastServiceOn ? `dernier passage le ${fr(r.lastServiceOn)}` : "aucun passage noté",
                            services.has(r.equipment.id) && `passage prévu ${dayWords(services.get(r.equipment.id)!)}`,
                            costs && r.cost12Ht && `${formatEUR(Money.of(r.cost12Ht))} HT sur 12 mois`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                      {r.nextDue ? (
                        <Badge tone={r.due === "overdue" ? "danger" : r.due === "soon" ? "warning" : "neutral"}>
                          {r.due === "overdue" ? "En retard, " : ""}
                          {fr(r.nextDue)}
                        </Badge>
                      ) : (
                        <span className="shrink-0 text-xs text-muted">Non prévu</span>
                      )}
                    </Link>
                  </li>
                ))}
              />
            </PhoneFold>
          ) : (
            <p className="text-sm text-muted">
              Aucun équipement. Une panne des locaux se signale déjà. Ajoutez vos équipements pour suivre leurs pannes
              et leur entretien.
            </p>
          )}
          {retired.length > 0 && (
            <details className="mt-2" data-retired-equipment>
              <summary className={opener}>Équipements retirés ({retired.length})</summary>
              <LongList
                rows={retired.map((x) => (
                  <li key={x.id}>
                    <Link
                      href={`/administratif/pannes/${x.id}`}
                      className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm hover:text-accent"
                    >
                      <span className="min-w-0 break-words">{x.name}</span>
                      <span className="shrink-0 text-xs text-muted">retiré le {fr(todayParis(x.archivedAt!))}</span>
                    </Link>
                  </li>
                ))}
              />
            </details>
          )}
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
                  today={todayParis()}
                />
              </AddFold>
            </div>
          )}
          {manage && can("haccp.manage") && common.length > 0 && (
            <div className="mt-3" data-common-equipment>
              <AddFold label="Ajouter les équipements courants" open={!equipment.length}>
                <ActionForm
                  action={addCommonEquipmentAction}
                  hidden={{ establishmentId: est.id }}
                  submit="Ajouter les équipements cochés"
                  reset
                  uneFois
                >
                  <fieldset className="min-w-0">
                    <legend className="mb-1 text-xs text-muted">
                      Cochez ce que vous avez. Le nom et l&apos;emplacement se changent ensuite sur chaque fiche.
                    </legend>
                    <div className="grid gap-x-4 sm:grid-cols-2">
                      {common.map((c) => (
                        <label key={c.code} className="flex min-h-11 items-center gap-3 text-sm lg:min-h-8">
                          <input type="checkbox" name="common" value={c.code} className="h-5 w-5 shrink-0" />
                          {c.name}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </ActionForm>
              </AddFold>
            </div>
          )}
          {manage && can("haccp.manage") && (
            <div className="mt-2">
              <AddFold label="Ajouter un équipement">
                <ActionForm
                  action={addEquipmentAction}
                  hidden={{ establishmentId: est.id }}
                  submit="Ajouter l'équipement"
                  reset
                  uneFois
                >
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <Label htmlFor="eq-n" required>
                        Nom
                      </Label>
                      <Input id="eq-n" name="name" required maxLength={80} placeholder="Hotte de cuisine" />
                    </div>
                    <div>
                      <Label htmlFor="eq-k" required>
                        Type
                      </Label>
                      <Select id="eq-k" name="kind" required defaultValue="hotte">
                        {EQUIPMENT_KINDS.filter((k) => k.min === null && k.max === null).map((k) => (
                          <option key={k.code} value={k.code}>
                            {k.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="eq-l">Emplacement</Label>
                      <Input id="eq-l" name="location" maxLength={80} />
                    </div>
                  </div>
                  <p className="text-xs text-muted">
                    Les frigos et congélateurs s&apos;ajoutent dans HACCP, avec leurs températures.
                  </p>
                </ActionForm>
              </AddFold>
            </div>
          )}
        </Card>
      </div>
      {(fixed.length > 0 || done.length > 0) && (
        <Card data-maintenance-history>
          <CardTitle>Historique</CardTitle>
          <PhoneFold
            label={`${pluriel(fixed.length, "panne passée", "pannes passées")}, ${pluriel(done.length, "intervention")}`}
          >
            <div
              className={fixed.length && done.length ? "grid items-start gap-x-8 gap-y-6 xl:grid-cols-2" : undefined}
            >
              {fixed.length > 0 && (
                <section className="min-w-0">
                  <h3 className={part}>Pannes passées</h3>
                  <LongList
                    rows={fixed.slice(0, SHOWN).map((i) => (
                      <IssueRow key={i.id} i={i} />
                    ))}
                  />
                </section>
              )}
              {done.length > 0 && (
                <section className="min-w-0">
                  <h3 className={part}>Interventions</h3>
                  <LongList
                    rows={done.slice(0, SHOWN).map((x) => (
                      <li key={x.id} className="py-2.5 text-sm" data-intervention>
                        <p className="break-words font-medium">
                          {fr(x.performedOn)} · {x.equipmentName}
                        </p>
                        <p className="break-words text-xs text-muted">
                          {[
                            interventionKindLabel(x.kind),
                            x.description,
                            x.provider,
                            costs && x.costHt && `${formatEUR(Money.of(x.costHt))} HT`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </li>
                    ))}
                  />
                </section>
              )}
            </div>
            {Math.max(fixed.length, done.length) > SHOWN && (
              <p className="text-xs text-muted">Les {SHOWN} dernières lignes de chaque liste sont affichées.</p>
            )}
          </PhoneFold>
        </Card>
      )}
    </AdminShell>
  );
}

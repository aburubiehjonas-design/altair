import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  DUERP_DISCLAIMER,
  DUERP_TEMPLATE,
  DUERP_SEND_RULE,
  DUERP_UPDATE_RULE,
  PRIORITY_LABEL,
  PRIORITY_TONE,
  actionStatusLabel,
  hazardLabel,
} from "@/lib/compliance/duerp";
import { duerpSources, getDuerp, removedFromDuerp } from "@/lib/services/compliance/compliance-duerp";
import { ShieldAlert } from "lucide-react";
import { AddFold, rowActions } from "@/components/ui/add-fold";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, Label } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import {
  archiveUnitAction,
  completeAction,
  copyDuerpAction,
  duerpSentAction,
  loadTemplateAction,
  publishAction,
  restoreRiskAction,
  restoreUnitAction,
  saveUnitAction,
} from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { OpenedSince } from "@/components/ui/opened-since";
import { PhoneFold } from "@/components/ui/phone-fold";
import { LongList } from "../../administratif/long-list";
import { EvaluateCard } from "./evaluate-card";
import { RiskAdd, RiskEdit } from "./risk-forms";
import { opener, small } from "./styles";
import { RhShell, pickEstablishment } from "../rh-shell";

export const metadata: Metadata = { title: "DUERP" };
const fr = (iso: string) => iso.split("-").reverse().join("/");

type Duerp = Awaited<ReturnType<typeof getDuerp>>;

/** Envoi de la dernière version au service de santé au travail : la date s'y garde, avec un retour en arrière (C06-166). */
function SentLine({ v, manage }: { v: Duerp["versions"][number]; manage: boolean }) {
  return (
    <div className="mt-3 border-t border-border pt-3" data-duerp-sent={v.sentAt ? "oui" : "non"}>
      <p>
        {v.sentAt
          ? `Version ${v.versionNo} envoyée au service de santé au travail, noté le ${v.sentAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.`
          : DUERP_SEND_RULE}
      </p>
      {manage && (
        <ActionForm
          action={duerpSentAction}
          hidden={v.sentAt ? { id: v.id, sent: "non" } : { id: v.id }}
          submit={v.sentAt ? "Annuler cet envoi" : `J'ai envoyé la version ${v.versionNo}`}
          buttonClass={small}
          className="mt-2"
        />
      )}
    </div>
  );
}

/** Où en est le document : jamais publié, modifié depuis, plus d'un an, ou à jour. Le rythme est celui de service-public. */
function StateCard({ d, manage }: { d: Duerp; manage: boolean }) {
  const last = d.versions[0];
  const on = last?.publishedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
  const text = {
    jamais: {
      title: "Aucune version publiée",
      body: "Un contrôleur demande une version publiée : le brouillon ci-dessous ne suffit pas.",
    },
    a_publier: {
      title: "Modifié depuis la dernière version",
      body: `La version ${last?.versionNo} du ${on} ne contient pas vos derniers changements.`,
    },
    a_relire: { title: "À relire", body: `La version ${last?.versionNo} date du ${on}, il y a plus d'un an.` },
    a_jour: d.counts.toEvaluate
      ? {
          title: "Version publiée, évaluation à finir",
          body: `Version ${last?.versionNo} publiée le ${on}. Reste à évaluer : ${pluriel(d.counts.toEvaluate, "risque")}.`,
        }
      : { title: "À jour", body: `Version ${last?.versionNo} publiée le ${on}.` },
  }[d.state];
  return (
    <div className="mb-5" data-duerp-state={d.state}>
      <Alert tone={d.state === "a_jour" && !d.counts.toEvaluate ? "success" : "warning"} title={text.title}>
        <p>{text.body}</p>
        <p className="mt-1 text-xs">{DUERP_UPDATE_RULE}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {last && (
            <a href={`/rh/duerp/pdf?e=${d.establishment.id}&v=${last.versionNo}`} className={small}>
              Télécharger la version {last.versionNo}
            </a>
          )}
          {manage && d.counts.toEvaluate > 0 && (
            <a href="#evaluer" className={small}>
              Évaluer les risques
            </a>
          )}
          {manage && d.state !== "a_jour" && d.counts.risks > 0 && (
            <a href="#publier" className={small}>
              Publier une version
            </a>
          )}
        </div>
        {last && <SentLine v={last} manage={manage} />}
      </Alert>
    </div>
  );
}

/** Actions de prévention à mener, toutes unités réunies : la plus urgente d'abord, terminée en un geste. */
function ActionsCard({ d, manage }: { d: Duerp; manage: boolean }) {
  const open = d.units
    .flatMap((u) => u.risks.map((r) => ({ ...r, unit: u.name })))
    .filter((r) => r.plannedAction && r.actionStatus !== "faite")
    .sort((a, b) => (a.actionDue ?? "9999").localeCompare(b.actionDue ?? "9999"));
  if (!open.length) return null;
  return (
    <Card id="actions" className="mb-5 scroll-mt-24" data-duerp-actions>
      <CardTitle hint="De la plus urgente à la plus lointaine">Actions à mener ({open.length})</CardTitle>
      <LongList
        first={5}
        rows={open.map((r) => (
          <li
            key={r.id}
            className="flex flex-col gap-2 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between"
            data-duerp-action={r.plannedAction}
          >
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                <span className="min-w-0 break-words">{r.plannedAction}</span>
                {r.late && <Badge tone="danger">En retard</Badge>}
              </p>
              <p className="break-words text-xs text-muted">
                {[
                  r.unit,
                  r.situation,
                  r.actionOwner,
                  r.actionDue ? `pour le ${fr(r.actionDue)}` : "sans date",
                  actionStatusLabel(r.actionStatus).toLowerCase(),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {manage && (
                <ActionForm
                  action={completeAction}
                  hidden={{ id: r.id }}
                  submit="Marquer terminée"
                  buttonClass={small}
                />
              )}
            </div>
          </li>
        ))}
      />
    </Card>
  );
}

/** Retirés par erreur : l'évaluation et l'action reviennent telles quelles. */
function RemovedCard({ removed }: { removed: Awaited<ReturnType<typeof removedFromDuerp>> }) {
  const rows = [
    ...removed.units.map((u) => ({
      id: u.id,
      at: u.at!,
      title: u.name,
      detail: `unité de travail, ${pluriel(u.risks, "risque")}`,
      action: restoreUnitAction,
    })),
    ...removed.risks.map((r) => ({
      id: r.id,
      at: r.at!,
      title: r.situation,
      detail: `${hazardLabel(r.hazard)} · ${r.unit}`,
      action: restoreRiskAction,
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  if (!rows.length) return null;
  return (
    <Card className="mb-5" data-duerp-removed>
      <details>
        <summary className={opener}>Retirés du brouillon ({rows.length})</summary>
        <LongList
          first={5}
          rows={rows.map((r) => (
            <li
              key={r.id}
              className="flex flex-col gap-2 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="break-words font-medium">{r.title}</p>
                <p className="break-words text-xs text-muted">
                  {r.detail} · retiré le {r.at.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
                </p>
              </div>
              <ActionForm action={r.action} hidden={{ id: r.id }} submit="Remettre" buttonClass={small} />
            </li>
          ))}
        />
      </details>
    </Card>
  );
}

/** DUERP (§15.4) : brouillon modifiable par unité de travail, versions publiées figées. Modèle à valider par un professionnel. */
export default async function DuerpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const manage = hasPermission(s.ctx, "compliance.manage");
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est)
    return (
      <EmptyState title="Aucun établissement">
        Créez d&apos;abord un restaurant dans Réglages › Mes restaurants.
      </EmptyState>
    );
  const [d, removed] = await Promise.all([getDuerp(s.ctx, est.id), manage ? removedFromDuerp(s.ctx, est.id) : null]);
  const sources =
    manage && !d.units.length
      ? await duerpSources(
          s.ctx,
          scope.establishments.filter((e) => e.id !== est.id),
        )
      : [];
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="duerp"
      title="Document unique (DUERP)"
      description="Évaluation des risques professionnels par unité de travail, avec l'historique des versions publiées."
    >
      <p className="mb-4 flex items-start gap-2 text-sm text-muted" data-duerp-disclaimer>
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
        {DUERP_DISCLAIMER}
      </p>
      {d.units.length > 0 && <StateCard d={d} manage={manage} />}
      {d.units.length > 0 && (
        <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="duerp-counts">
          {[
            ["Risques", d.counts.risks],
            ["À évaluer", d.counts.toEvaluate],
            ["Priorité élevée", d.counts.high],
            ["Actions ouvertes", d.counts.openActions],
          ].map(([l, n]) => (
            <Card key={String(l)}>
              <p className="text-xs text-muted">{l}</p>
              <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">{n}</p>
              {l === "Actions ouvertes" && d.counts.lateActions > 0 && (
                <p className="mt-1 text-xs font-semibold text-danger" data-late-actions>
                  dont {d.counts.lateActions} en retard
                </p>
              )}
            </Card>
          ))}
        </div>
      )}

      {manage && d.counts.toEvaluate > 0 && (
        <EvaluateCard
          key={d.establishment.id}
          risks={d.units.flatMap((u) =>
            u.risks
              .filter((r) => r.priority === "a_evaluer")
              .map((r) => ({
                id: r.id,
                unitId: u.id,
                unit: u.name,
                hazard: r.hazard,
                hazardLabel: hazardLabel(r.hazard),
                situation: r.situation,
                existingMeasures: r.existingMeasures ?? "",
                gravity: r.gravity,
                probability: r.probability,
                plannedAction: r.plannedAction ?? "",
                actionOwner: r.actionOwner ?? "",
                actionDue: r.actionDue ?? "",
                actionStatus: r.actionStatus ?? "",
              })),
          )}
        />
      )}

      <ActionsCard d={d} manage={manage} />

      {!d.units.length && (
        <Card className="mb-5">
          <CardTitle hint="Unités et dangers génériques d'un restaurant, sans cotation : à revoir un par un">
            Démarrer
          </CardTitle>
          {manage ? (
            <ActionForm
              action={loadTemplateAction}
              hidden={{ establishmentId: d.establishment.id }}
              submit="Charger le modèle restaurant"
            >
              <fieldset className="min-w-0" data-template-units>
                <legend className="mb-1 text-sm text-muted">
                  Décochez ce que vous n&apos;avez pas. Chaque ligne se modifie ensuite.
                </legend>
                <div className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
                  {DUERP_TEMPLATE.map((t) => (
                    <label key={t.unit} className="flex min-h-11 items-center gap-3 text-sm lg:min-h-8">
                      <input type="checkbox" name="units" value={t.unit} defaultChecked className="h-5 w-5 shrink-0" />
                      <span>
                        {t.unit} <span className="text-muted">· {pluriel(t.risks.length, "risque")}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </ActionForm>
          ) : (
            <p className="text-sm text-muted">
              Aucune unité de travail. Demandez au responsable de l&apos;établissement de commencer le DUERP.
            </p>
          )}
          {sources.length > 0 && (
            <div className="mt-4 border-t border-border pt-3" data-duerp-sources>
              <h3 className="text-sm font-semibold">Ou reprendre un de vos restaurants</h3>
              <p className="mb-2 text-xs text-muted">
                Ses unités et ses risques sont copiés, sans ses notes ni ses mesures : elles se décident sur place.
              </p>
              <ul className="space-y-2">
                {sources.map((x) => (
                  <li key={x.id}>
                    <ActionForm
                      action={copyDuerpAction}
                      hidden={{ establishmentId: d.establishment.id, from: x.id }}
                      submit={`Reprendre ${x.name} (${pluriel(x.risks, "risque")})`}
                      buttonClass={small}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )}

      {/* Sur grand écran, les unités de travail deux par deux : la page est moitié moins longue (C02-208). */}
      {d.units.length > 0 && (
        <div className="mb-5 grid grid-cols-1 items-start gap-5 xl:grid-cols-2" data-duerp-units>
          {d.units.map((u) => (
            <Card key={u.id} data-unit={u.name}>
              <CardTitle
                hint={
                  [u.description, u.headcount !== null ? `${pluriel(u.headcount, "personne exposée")}` : null]
                    .filter(Boolean)
                    .join(" · ") || undefined
                }
              >
                {u.name}
              </CardTitle>
              <PhoneFold
                label={`${pluriel(u.risks.length, "risque")}${u.risks.some((r) => r.priority === "a_evaluer") ? ` · ${u.risks.filter((r) => r.priority === "a_evaluer").length} à évaluer` : ""}${u.risks.some((r) => r.late) ? " · action en retard" : ""}`}
              >
                {u.risks.length ? (
                  <ul className="divide-y divide-border">
                    {u.risks.map((r) => (
                      <li key={r.id} className="py-3 text-sm" data-risk={r.situation}>
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0 sm:flex-1">
                            <p className="font-medium">
                              {hazardLabel(r.hazard)} <span className="font-normal text-muted">· {r.situation}</span>
                            </p>
                            <p className="mt-0.5 text-xs text-muted">
                              Mesures existantes : {r.existingMeasures ?? "à compléter"}
                              {r.fromTemplate && r.priority === "a_evaluer" ? " · Proposé par le modèle" : ""}
                            </p>
                            {r.plannedAction && (
                              <p className="mt-0.5 text-xs">
                                Action : {r.plannedAction}
                                {r.actionOwner ? ` · ${r.actionOwner}` : ""}
                                {r.actionDue ? ` · ${fr(r.actionDue)}` : ""} · {actionStatusLabel(r.actionStatus)}
                              </p>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {r.late && <Badge tone="danger">En retard</Badge>}
                            <Badge tone={PRIORITY_TONE[r.priority]}>
                              {PRIORITY_LABEL[r.priority]}
                              {r.score !== null ? ` (${r.gravity}×${r.probability})` : ""}
                            </Badge>
                          </div>
                        </div>
                        {manage && <RiskEdit r={r} unitId={u.id} />}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted">Aucun risque saisi pour cette unité.</p>
                )}
                {manage && (
                  <div className={`mt-3 ${rowActions}`}>
                    <RiskAdd unitId={u.id} unit={u.name} />
                    <details>
                      <summary className={opener} aria-label={`Modifier ou supprimer l'unité : ${u.name}`}>
                        Modifier ou supprimer l&apos;unité
                      </summary>
                      <div className="mt-2 space-y-2">
                        <ActionForm
                          action={saveUnitAction}
                          hidden={{ establishmentId: d.establishment.id, id: u.id }}
                          submit="Enregistrer"
                          className="rounded-xl border border-border bg-surface-2/60 p-4"
                          buttonClass={small}
                        >
                          <OpenedSince />
                          <div>
                            <Label htmlFor={`un-${u.id}`} required>
                              Nom
                            </Label>
                            <Input id={`un-${u.id}`} name="name" maxLength={80} required defaultValue={u.name} />
                          </div>
                          <div>
                            <Label htmlFor={`ud-${u.id}`}>Description</Label>
                            <Input
                              id={`ud-${u.id}`}
                              name="description"
                              maxLength={300}
                              defaultValue={u.description ?? ""}
                            />
                          </div>
                          <div>
                            <Label htmlFor={`uh-${u.id}`}>Personnes exposées</Label>
                            <Input
                              id={`uh-${u.id}`}
                              name="headcount"
                              type="number"
                              min={0}
                              defaultValue={u.headcount ?? ""}
                            />
                          </div>
                        </ActionForm>
                        <ActionForm
                          action={archiveUnitAction}
                          hidden={{ id: u.id }}
                          submit="Supprimer l'unité et ses risques"
                          buttonClass={small}
                          confirm="Supprimer cette unité et ses risques du brouillon ? Les versions publiées restent intactes."
                        />
                      </div>
                    </details>
                  </div>
                )}
              </PhoneFold>
            </Card>
          ))}
        </div>
      )}

      {manage && (
        <div className="mb-5">
          <AddFold
            label={
              d.units.length
                ? "Ajouter une unité de travail"
                : "Partir d'une page blanche : ajouter une unité de travail"
            }
          >
            <ActionForm
              action={saveUnitAction}
              hidden={{ establishmentId: d.establishment.id }}
              submit="Ajouter l'unité"
              reset
              buttonClass={small}
            >
              <div className="grid gap-3 md:grid-cols-3">
                <div>
                  <Label htmlFor="nu-name" required>
                    Nom
                  </Label>
                  <Input id="nu-name" name="name" maxLength={80} required />
                </div>
                <div>
                  <Label htmlFor="nu-desc">Description</Label>
                  <Input id="nu-desc" name="description" maxLength={300} />
                </div>
                <div>
                  <Label htmlFor="nu-h">Personnes exposées</Label>
                  <Input id="nu-h" name="headcount" type="number" min={0} />
                </div>
              </div>
            </ActionForm>
          </AddFold>
        </div>
      )}

      {removed && <RemovedCard removed={removed} />}

      <Card>
        <CardTitle hint="Chaque version publiée est figée et reste téléchargeable. Votre équipe ouvre la dernière dans Mon espace, Documents">
          Versions publiées
        </CardTitle>
        <span id="publier" className="block scroll-mt-24" />
        {manage && d.counts.risks > 0 && (
          <ActionForm
            action={publishAction}
            hidden={{ establishmentId: d.establishment.id }}
            submit="Publier une nouvelle version"
            reset
            className="mb-4 rounded-xl border border-border bg-surface-2/60 p-4"
          >
            <div>
              <Label htmlFor="pub-note" required>
                Motif de cette version
              </Label>
              <Input id="pub-note" name="note" maxLength={500} required placeholder="Mise à jour annuelle, accident…" />
            </div>
            {d.counts.toEvaluate > 0 && (
              <p className="text-xs text-warning">
                {pluriel(d.counts.toEvaluate, "risque")} encore « à évaluer » : ils seront publiés tels quels.
              </p>
            )}
          </ActionForm>
        )}
        {d.versions.length ? (
          <ul className="divide-y divide-border text-sm" data-testid="duerp-versions">
            {d.versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">Version {v.versionNo}</span> ·{" "}
                  {v.publishedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })} · {v.publishedByName} ·{" "}
                  <span className="text-muted">
                    {v.note}
                    {v.sentAt &&
                      ` · envoyée au service de santé au travail (${v.sentAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })})`}
                  </span>
                </span>
                <a href={`/rh/duerp/pdf?e=${d.establishment.id}&v=${v.versionNo}`} className={small}>
                  PDF
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">Aucune version publiée.</p>
        )}
      </Card>
    </RhShell>
  );
}

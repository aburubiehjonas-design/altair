import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  ACTION_STATUSES,
  DUERP_DISCLAIMER,
  DUERP_UPDATE_RULE,
  GRAVITY,
  HAZARDS,
  PRIORITY_LABEL,
  PRIORITY_TONE,
  PROBABILITY,
  actionStatusLabel,
  hazardLabel,
} from "@/lib/compliance/duerp";
import { getDuerp, removedFromDuerp } from "@/lib/services/compliance/compliance-duerp";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, Label, Select } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import {
  archiveRiskAction,
  archiveUnitAction,
  completeAction,
  loadTemplateAction,
  publishAction,
  restoreRiskAction,
  restoreUnitAction,
  saveRiskAction,
  saveUnitAction,
} from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { OpenedSince } from "@/components/ui/opened-since";
import { PhoneFold } from "@/components/ui/phone-fold";
import { LongList } from "../../administratif/long-list";
import { RhShell, pickEstablishment } from "../rh-shell";

export const metadata: Metadata = { title: "DUERP" };
const small =
  "inline-flex h-11 items-center justify-center lg:h-9 rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
const opener = "flex min-h-11 cursor-pointer items-center text-sm font-medium text-accent lg:min-h-8 lg:text-xs";
const area = "w-full rounded-btn border border-border px-3 py-2 text-sm text-fg";
const fr = (iso: string) => iso.split("-").reverse().join("/");

type Duerp = Awaited<ReturnType<typeof getDuerp>>;
type Risk = Awaited<ReturnType<typeof getDuerp>>["units"][number]["risks"][number];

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
          {manage && d.state !== "a_jour" && d.counts.risks > 0 && (
            <a href="#publier" className={small}>
              Publier une version
            </a>
          )}
        </div>
      </Alert>
    </div>
  );
}

function RiskFields({ k, r }: { k: string; r?: Risk }) {
  return (
    <div className="grid gap-2 md:grid-cols-2">
      <div>
        <Label htmlFor={`g-${k}`} aide="À quel point une personne peut se blesser si l'accident arrive.">
          Gravité (évaluée par l&apos;établissement)
        </Label>
        <Select id={`g-${k}`} name="gravity" defaultValue={r?.gravity ? String(r.gravity) : ""}>
          <option value="">À évaluer</option>
          {GRAVITY.map((g, i) => (
            <option key={g} value={i + 1}>
              {i + 1} · {g}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor={`p-${k}`} aide="Est-ce que cet accident peut arriver souvent ou presque jamais ?">
          Probabilité
        </Label>
        <Select id={`p-${k}`} name="probability" defaultValue={r?.probability ? String(r.probability) : ""}>
          <option value="">À évaluer</option>
          {PROBABILITY.map((p, i) => (
            <option key={p} value={i + 1}>
              {i + 1} · {p}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor={`hz-${k}`} required>
          Famille de danger
        </Label>
        <Select id={`hz-${k}`} name="hazard" defaultValue={r?.hazard ?? "autre"}>
          {HAZARDS.map((h) => (
            <option key={h.code} value={h.code}>
              {h.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor={`si-${k}`} required>
          Situation dangereuse
        </Label>
        <Input id={`si-${k}`} name="situation" maxLength={500} required defaultValue={r?.situation ?? ""} />
      </div>
      <div className="md:col-span-2">
        <Label htmlFor={`me-${k}`}>Mesures de prévention existantes</Label>
        <textarea
          id={`me-${k}`}
          name="existingMeasures"
          maxLength={1000}
          rows={2}
          className={area}
          defaultValue={r?.existingMeasures ?? ""}
        />
      </div>
      <div className="md:col-span-2">
        <Label htmlFor={`a-${k}`}>Action de prévention prévue</Label>
        <Input id={`a-${k}`} name="plannedAction" maxLength={1000} defaultValue={r?.plannedAction ?? ""} />
      </div>
      <div>
        <Label htmlFor={`o-${k}`}>Responsable</Label>
        <Input id={`o-${k}`} name="actionOwner" maxLength={120} defaultValue={r?.actionOwner ?? ""} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor={`d-${k}`}>Échéance</Label>
          <Input id={`d-${k}`} name="actionDue" type="date" defaultValue={r?.actionDue ?? ""} />
        </div>
        <div>
          <Label htmlFor={`s-${k}`}>État</Label>
          <Select id={`s-${k}`} name="actionStatus" defaultValue={r?.actionStatus ?? ""}>
            <option value="">—</option>
            {ACTION_STATUSES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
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
    <Card className="mb-5" data-duerp-actions>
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
                <ActionForm action={completeAction} hidden={{ id: r.id }} submit="Terminée" buttonClass={small} />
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
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="duerp"
      title="Document unique (DUERP)"
      description="Évaluation des risques professionnels par unité de travail, avec l'historique des versions publiées."
    >
      <div className="mb-5">
        <Alert tone="warning" title="Modèle à valider par un professionnel">
          {DUERP_DISCLAIMER}
        </Alert>
      </div>
      {d.units.length > 0 && <StateCard d={d} manage={manage} />}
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
              <p className="text-sm text-muted">
                Cuisine, plonge, salle et terrasse, bar, réserve et livraisons, administration. Vous pourrez ensuite
                modifier, supprimer ou ajouter chaque ligne.
              </p>
            </ActionForm>
          ) : (
            <p className="text-sm text-muted">
              Aucune unité de travail. Demandez au responsable de l&apos;établissement de commencer le DUERP.
            </p>
          )}
        </Card>
      )}

      {d.units.map((u) => (
        <Card key={u.id} className="mb-5" data-unit={u.name}>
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
                    {manage && (
                      <details className="mt-1">
                        <summary className={opener}>Évaluer ou modifier</summary>
                        <div className="mt-2 grid gap-3 lg:grid-cols-[1fr_auto]">
                          <ActionForm
                            action={saveRiskAction}
                            hidden={{ id: r.id, unitId: u.id }}
                            submit="Enregistrer"
                            className="rounded-xl border border-border bg-surface-2/60 p-4"
                          >
                            <OpenedSince />
                            <RiskFields k={r.id} r={r} />
                          </ActionForm>
                          <ActionForm
                            action={archiveRiskAction}
                            hidden={{ id: r.id }}
                            submit="Retirer ce risque"
                            buttonClass={small}
                            confirm="Retirer ce risque du brouillon ? Les versions publiées restent intactes."
                          />
                        </div>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Aucun risque saisi pour cette unité.</p>
            )}
            {manage && (
              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <details>
                  <summary className={opener}>Ajouter un risque</summary>
                  <ActionForm
                    action={saveRiskAction}
                    hidden={{ unitId: u.id }}
                    submit="Ajouter"
                    reset
                    className="mt-2 rounded-xl border border-border bg-surface-2/60 p-4"
                  >
                    <RiskFields k={`new-${u.id}`} />
                  </ActionForm>
                </details>
                <details>
                  <summary className={opener}>Modifier ou supprimer l&apos;unité</summary>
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

      {manage && (
        <Card className="mb-5">
          <CardTitle hint={d.units.length ? undefined : "Pour partir d'une page blanche, sans le modèle"}>
            Ajouter une unité de travail
          </CardTitle>
          <ActionForm
            action={saveUnitAction}
            hidden={{ establishmentId: d.establishment.id }}
            submit="Ajouter l'unité"
            reset
            className="grid gap-2 md:grid-cols-3"
            buttonClass={small}
          >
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
          </ActionForm>
        </Card>
      )}

      {removed && <RemovedCard removed={removed} />}

      <Card>
        <CardTitle hint="Chaque version publiée est figée et reste téléchargeable">Versions publiées</CardTitle>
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
              <Input
                id="pub-note"
                name="note"
                maxLength={500}
                required
                placeholder="Création, mise à jour annuelle, accident, nouvel équipement…"
              />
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
                  <span className="text-muted">{v.note}</span>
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

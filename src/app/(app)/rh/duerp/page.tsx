import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  ACTION_STATUSES,
  DUERP_DISCLAIMER,
  GRAVITY,
  HAZARDS,
  PRIORITY_LABEL,
  PRIORITY_TONE,
  PROBABILITY,
  actionStatusLabel,
  hazardLabel,
} from "@/lib/compliance/duerp";
import { getDuerp } from "@/lib/services/compliance/compliance-duerp";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  buttonClass,
} from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import {
  archiveRiskAction,
  archiveUnitAction,
  loadTemplateAction,
  publishAction,
  saveRiskAction,
  saveUnitAction,
} from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "DUERP" };
const small =
  "inline-flex h-8 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
const area = "w-full rounded-btn border border-border px-3 py-2 text-sm text-fg";
const fr = (iso: string) => iso.split("-").reverse().join("/");

type Risk = Awaited<ReturnType<typeof getDuerp>>["units"][number]["risks"][number];

function RiskFields({ k, r }: { k: string; r?: Risk }) {
  return (
    <div className="grid gap-2 md:grid-cols-2">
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
      <div>
        <Label htmlFor={`g-${k}`}>Gravité (évaluée par l&apos;établissement)</Label>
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
        <Label htmlFor={`p-${k}`}>Probabilité</Label>
        <Select id={`p-${k}`} name="probability" defaultValue={r?.probability ? String(r.probability) : ""}>
          <option value="">À évaluer</option>
          {PROBABILITY.map((p, i) => (
            <option key={p} value={i + 1}>
              {i + 1} · {p}
            </option>
          ))}
        </Select>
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

/** DUERP (§15.4) : brouillon modifiable par unité de travail, versions publiées figées. Modèle à valider par un professionnel. */
export default async function DuerpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const manage = hasPermission(s.ctx, "compliance.manage");
  const est = scope.establishments.find((e) => e.id === scope.selection);
  const d = est ? await getDuerp(s.ctx, est.id) : null;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Conformité"
        title="Document unique (DUERP)"
        description="Évaluation des risques professionnels par unité de travail, avec l'historique des versions publiées."
        actions={
          scope.establishments.length > 1 ? (
            <form method="get" className="flex items-end gap-2">
              <div>
                <label htmlFor="du-e" className="mb-1.5 block text-meta font-medium text-fg">
                  Établissement
                </label>
                <Select id="du-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-meta">
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
              </div>
              <SubmitOnChange />
              <button data-soc-fallback className={buttonClass("secondary", "sm") + " h-9"}>
                Afficher
              </button>
            </form>
          ) : undefined
        }
      />
      <div className="mb-5">
        <Alert tone="warning" title="Modèle à valider par un professionnel">
          {DUERP_DISCLAIMER}
        </Alert>
      </div>
      {!d ? (
        <EmptyState title="Aucun établissement">Créez d&apos;abord un établissement dans Administration.</EmptyState>
      ) : (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-4" data-testid="duerp-counts">
            {[
              ["Risques", d.counts.risks],
              ["À évaluer", d.counts.toEvaluate],
              ["Priorité élevée", d.counts.high],
              ["Actions ouvertes", d.counts.openActions],
            ].map(([l, n]) => (
              <Card key={String(l)}>
                <p className="text-xs text-muted">{l}</p>
                <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">{n}</p>
              </Card>
            ))}
          </div>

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
              {u.risks.length ? (
                <ul className="divide-y divide-border">
                  {u.risks.map((r) => (
                    <li key={r.id} className="py-3 text-sm" data-risk={r.situation}>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">
                            {hazardLabel(r.hazard)} <span className="font-normal text-muted">· {r.situation}</span>
                          </p>
                          <p className="mt-0.5 text-xs text-muted">
                            Mesures existantes : {r.existingMeasures ?? "à compléter"}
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
                          {r.fromTemplate && <Badge tone="neutral">Proposé par le modèle</Badge>}
                          <Badge tone={PRIORITY_TONE[r.priority]}>
                            {PRIORITY_LABEL[r.priority]}
                            {r.score !== null ? ` (${r.gravity}×${r.probability})` : ""}
                          </Badge>
                        </div>
                      </div>
                      {manage && (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-xs text-accent">Évaluer ou modifier</summary>
                          <div className="mt-2 grid gap-3 lg:grid-cols-[1fr_auto]">
                            <ActionForm
                              action={saveRiskAction}
                              hidden={{ id: r.id, unitId: u.id }}
                              submit="Enregistrer"
                              className="rounded-xl border border-border bg-surface-2/60 p-4"
                              buttonClass={small}
                            >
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
                    <summary className="cursor-pointer text-xs text-accent">Ajouter un risque</summary>
                    <ActionForm
                      action={saveRiskAction}
                      hidden={{ unitId: u.id }}
                      submit="Ajouter"
                      reset
                      className="mt-2 rounded-xl border border-border bg-surface-2/60 p-4"
                      buttonClass={small}
                    >
                      <RiskFields k={`new-${u.id}`} />
                    </ActionForm>
                  </details>
                  <details>
                    <summary className="cursor-pointer text-xs text-accent">Modifier ou supprimer l&apos;unité</summary>
                    <div className="mt-2 space-y-2">
                      <ActionForm
                        action={saveUnitAction}
                        hidden={{ establishmentId: d.establishment.id, id: u.id }}
                        submit="Enregistrer"
                        className="rounded-xl border border-border bg-surface-2/60 p-4"
                        buttonClass={small}
                      >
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
            </Card>
          ))}

          {manage && d.units.length > 0 && (
            <Card className="mb-5">
              <CardTitle>Ajouter une unité de travail</CardTitle>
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

          <Card>
            <CardTitle hint="Chaque version publiée est figée et reste téléchargeable">Versions publiées</CardTitle>
            {manage && d.counts.risks > 0 && (
              <ActionForm
                action={publishAction}
                hidden={{ establishmentId: d.establishment.id }}
                submit="Publier une nouvelle version"
                reset
                className="mb-4 rounded-xl border border-border bg-surface-2/60 p-4"
                buttonClass={small}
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
        </>
      )}
    </>
  );
}

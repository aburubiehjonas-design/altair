import { DitEnregistre } from "@/components/haccp/dit-enregistre";
import { OpenedSince } from "@/components/ui/opened-since";
import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import { heure } from "@/lib/haccp/now";
import Link from "next/link";
import { ChevronDown, ChevronUp } from "lucide-react";
import { PhoneFold } from "@/components/ui/phone-fold";
import { requirePage } from "@/lib/auth/session";
import { cleaningPlan } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { CLEANING_FREQUENCIES, cleaningFrequencyLabel } from "@/lib/haccp/rules";
import { Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../../scope-data";
import {
  archiveCleaningAction,
  cleaningPresetAction,
  deleteCleaningAction,
  editCleaningAction,
  moveCleaningAction,
  saveCleaningTaskAction,
  saveZoneAction,
} from "../../actions";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";

export const metadata: Metadata = { title: "Modifier le plan de nettoyage" };

const iconBtn =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-btn text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent";
const textBtn = "inline-flex h-8 shrink-0 items-center rounded-btn px-2.5 text-xs font-semibold";

/** Monter, descendre, modifier, supprimer (ou réactiver un élément retiré) : une rangée de boutons par zone et par poste. */
function Controls({
  kind,
  id,
  name,
  archived,
  first,
  last,
  editHref,
}: {
  kind: "zone" | "task";
  id: string;
  name: string;
  archived: boolean;
  first: boolean;
  last: boolean;
  editHref: string;
}) {
  if (archived) {
    return (
      <form action={archiveCleaningAction} className="inline">
        <FormPending />
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="archived" value="0" />
        <button type="submit" className={`${textBtn} text-muted hover:bg-surface-2 hover:text-fg`}>
          Réactiver
        </button>
      </form>
    );
  }
  return (
    // Au téléphone, les boutons d'une zone passent toujours sous son nom : à côté d'un nom court, dessous sinon (C01-252).
    <span
      className={`inline-flex items-center gap-0.5 max-sm:-ml-2.5 ${kind === "zone" ? "max-sm:w-full" : ""}`}
      data-plan-controls={name}
    >
      <form action={moveCleaningAction}>
        <FormPending />
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="dir" value="up" />
        <button type="submit" disabled={first} aria-label={`Monter ${name}`} className={iconBtn}>
          <ChevronUp className="h-4 w-4" />
        </button>
      </form>
      <form action={moveCleaningAction}>
        <FormPending />
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="dir" value="down" />
        <button type="submit" disabled={last} aria-label={`Descendre ${name}`} className={iconBtn}>
          <ChevronDown className="h-4 w-4" />
        </button>
      </form>
      <Link href={editHref} aria-label={`Modifier ${name}`} className={`${textBtn} text-accent hover:bg-accent-soft`}>
        Modifier
      </Link>
      <ActionForm
        action={deleteCleaningAction}
        hidden={{ kind, id }}
        className="flex flex-col space-y-0"
        submit="Supprimer"
        quoi={name}
        pending="…"
        confirm={
          kind === "zone"
            ? `Supprimer la zone « ${name} » et ses postes ? Les passages déjà enregistrés restent au registre.`
            : `Supprimer « ${name} » ? Les passages déjà enregistrés restent au registre.`
        }
        buttonClass={`${textBtn} text-danger hover:bg-danger/10 disabled:opacity-50`}
      />
    </span>
  );
}

export default async function CleaningPlanPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const all = est ? await cleaningPlan(s.ctx, est.id, { includeArchived: true }) : [];
  const showArchived = sp.archives === "1";
  const archivedCount = all.reduce(
    (n, z) => n + (z.zone.archivedAt ? 1 : z.tasks.filter((t) => t.archivedAt).length),
    0,
  );
  const plan = showArchived
    ? all
    : all.filter((z) => !z.zone.archivedAt).map((z) => ({ ...z, tasks: z.tasks.filter((t) => !t.archivedAt) }));
  const active = all.filter((z) => !z.zone.archivedAt);
  const editTask =
    typeof sp.poste === "string"
      ? all.flatMap((z) => z.tasks).find((t) => t.id === sp.poste && !t.archivedAt)
      : undefined;
  const editZone = typeof sp.zone === "string" ? active.find((z) => z.zone.id === sp.zone)?.zone : undefined;
  const base = est ? `/haccp/nettoyage/plan?e=${est.id}${showArchived ? "&archives=1" : ""}` : "/haccp/nettoyage/plan";
  return (
    <>
      {sp.fait === "1" && <DitEnregistre texte="Plan de nettoyage modifié." />}
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Modifier le plan de nettoyage"
        actions={
          <>
            <EstablishmentPicker
              action="/haccp/nettoyage/plan"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
            {est && (
              <Link
                href={`/haccp/nettoyage?e=${est.id}`}
                className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 self-end"
              >
                Retour au nettoyage
              </Link>
            )}
          </>
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
          <div className="space-y-4">
            {!all.length && (
              <EmptyState title="Aucune zone">
                <div className="mt-3">
                  <ActionForm
                    action={cleaningPresetAction}
                    hidden={{ establishmentId: est.id }}
                    submit="Créer un plan type"
                  />
                </div>
              </EmptyState>
            )}
            {archivedCount > 0 && (
              <p className="text-right">
                <Link
                  href={`/haccp/nettoyage/plan?e=${est.id}${showArchived ? "" : "&archives=1"}`}
                  className="text-xs text-muted hover:text-fg"
                >
                  {showArchived ? "Masquer les retirés" : `Retirés (${archivedCount})`}
                </Link>
              </p>
            )}
            {plan.map(({ zone, tasks }) => {
              const zi = active.findIndex((z) => z.zone.id === zone.id);
              const live = tasks.filter((t) => !t.archivedAt);
              return (
                <Card key={zone.id} className={zone.archivedAt ? "ligne-annulee" : undefined}>
                  <CardTitle
                    wrap
                    action={
                      <Controls
                        kind="zone"
                        id={zone.id}
                        name={zone.name}
                        archived={!!zone.archivedAt}
                        first={zi <= 0}
                        last={zi === active.length - 1}
                        editHref={`${base}&zone=${zone.id}`}
                      />
                    }
                  >
                    {zone.name}
                    {zone.archivedAt && <Badge className="ml-2">Retirée</Badge>}
                  </CardTitle>
                  <ul className="divide-y divide-border/60">
                    {tasks.map((t) => {
                      const ti = live.findIndex((x) => x.id === t.id);
                      return (
                        <li
                          key={t.id}
                          // Tour 3 (HACCP 100/100) : au téléphone, les boutons passent sous le nom au lieu de le serrer
                          // sur un tiers de la largeur (page de 3 800 px).
                          className={`flex flex-col py-2.5 first:pt-0 last:pb-0 max-sm:pb-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3 ${t.archivedAt ? "ligne-annulee" : ""}`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">
                              {t.name}
                              {t.archivedAt && <Badge className="ml-2">Retiré</Badge>}
                            </p>
                            <p className="text-xs text-muted">
                              {cleaningFrequencyLabel(t.frequency)}
                              {t.method ? ` · ${t.method}` : ""}
                              {t.dueBy ? ` · avant ${heure(t.dueBy)}` : ""}
                            </p>
                          </div>
                          {!zone.archivedAt && (
                            <Controls
                              kind="task"
                              id={t.id}
                              name={t.name}
                              archived={!!t.archivedAt}
                              first={ti <= 0}
                              last={ti === live.length - 1}
                              editHref={`${base}&poste=${t.id}`}
                            />
                          )}
                        </li>
                      );
                    })}
                    {!tasks.length && <li className="py-2 text-sm text-muted">Aucun poste.</li>}
                  </ul>
                </Card>
              );
            })}
          </div>
          {/* C01-050 : sur tablette, le plan vient avant le formulaire d'ajout ; en modification, le formulaire passe en tête. */}
          <div
            className={`space-y-6 xl:order-none xl:self-start ${editTask || editZone ? "order-first" : "max-sm:order-first"}`}
          >
            {editTask ? (
              <Card>
                <CardTitle
                  action={
                    <Link href={base} className="text-xs text-muted hover:text-fg">
                      Annuler
                    </Link>
                  }
                >
                  Modifier « {editTask.name} »
                </CardTitle>
                <ActionForm
                  key={editTask.id}
                  action={editCleaningAction}
                  hidden={{ kind: "task", id: editTask.id, establishmentId: est.id }}
                  submit="Enregistrer"
                >
                  <OpenedSince />
                  <div>
                    <Label htmlFor="et-zone" required>
                      Zone
                    </Label>
                    <Select id="et-zone" name="zoneId" defaultValue={editTask.zoneId}>
                      {active.map((z) => (
                        <option key={z.zone.id} value={z.zone.id}>
                          {z.zone.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="et-name" required>
                      Poste à nettoyer
                    </Label>
                    <Input id="et-name" name="name" required maxLength={120} defaultValue={editTask.name} />
                  </div>
                  <div>
                    <Label htmlFor="et-freq" required>
                      Fréquence
                    </Label>
                    <Select id="et-freq" name="frequency" defaultValue={editTask.frequency}>
                      {CLEANING_FREQUENCIES.map((f) => (
                        <option key={f.code} value={f.code}>
                          {f.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="et-method">Méthode, produit, dosage</Label>
                    <Input id="et-method" name="method" maxLength={300} defaultValue={editTask.method ?? ""} />
                  </div>
                  <div>
                    <Label htmlFor="et-due">À faire avant (facultatif)</Label>
                    <Input id="et-due" name="dueBy" type="time" defaultValue={editTask.dueBy ?? ""} />
                  </div>
                </ActionForm>
              </Card>
            ) : editZone ? (
              <Card>
                <CardTitle
                  action={
                    <Link href={base} className="text-xs text-muted hover:text-fg">
                      Annuler
                    </Link>
                  }
                >
                  Renommer la zone
                </CardTitle>
                <ActionForm
                  key={editZone.id}
                  action={editCleaningAction}
                  hidden={{ kind: "zone", id: editZone.id, establishmentId: est.id }}
                  submit="Enregistrer"
                >
                  <OpenedSince />
                  <div>
                    <Label htmlFor="ez-name" required>
                      Nom
                    </Label>
                    <Input id="ez-name" name="name" required maxLength={80} defaultValue={editZone.name} />
                  </div>
                </ActionForm>
              </Card>
            ) : (
              <PhoneFold label="Ajouter un poste ou une zone">
                <Card>
                  <CardTitle>Ajouter un poste</CardTitle>
                  {!active.length ? (
                    <p className="text-sm text-muted">Créez d&apos;abord une zone.</p>
                  ) : (
                    <ActionForm action={saveCleaningTaskAction} submit="Ajouter le poste" reset>
                      <div>
                        <Label htmlFor="ct-zone" required>
                          Zone
                        </Label>
                        <Select id="ct-zone" name="zoneId">
                          {active.map((z) => (
                            <option key={z.zone.id} value={z.zone.id}>
                              {z.zone.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor="ct-name" required>
                          Poste à nettoyer
                        </Label>
                        <Input
                          id="ct-name"
                          name="name"
                          required
                          maxLength={120}
                          placeholder="Ex. Trancheuse, Plan de travail froid"
                        />
                      </div>
                      <div>
                        <Label htmlFor="ct-freq" required>
                          Fréquence
                        </Label>
                        <Select id="ct-freq" name="frequency" defaultValue="jour">
                          {CLEANING_FREQUENCIES.map((f) => (
                            <option key={f.code} value={f.code}>
                              {f.label}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor="ct-method">Méthode, produit, dosage</Label>
                        <Input
                          id="ct-method"
                          name="method"
                          maxLength={300}
                          placeholder="Ex. Désinfectant X, 2 %, rinçage"
                        />
                      </div>
                      <div>
                        <Label htmlFor="ct-due">À faire avant (facultatif)</Label>
                        <Input id="ct-due" name="dueBy" type="time" />
                      </div>
                    </ActionForm>
                  )}
                </Card>
                <Card>
                  <CardTitle>Ajouter une zone</CardTitle>
                  <ActionForm
                    action={saveZoneAction}
                    hidden={{ establishmentId: est.id }}
                    submit="Ajouter la zone"
                    reset
                  >
                    <div>
                      <Label htmlFor="cz-name" required>
                        Nom
                      </Label>
                      <Input id="cz-name" name="name" required maxLength={80} placeholder="Ex. Cuisine, Plonge, Cave" />
                    </div>
                  </ActionForm>
                </Card>
              </PhoneFold>
            )}
          </div>
        </div>
      )}
    </>
  );
}

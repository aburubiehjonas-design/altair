import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Circle, Zap } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listOnboardingSteps, listOnboardings } from "@/lib/services/team/team-development";
import { AUTO_CHECKS, frDate } from "@/lib/team/development";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { DevelopmentNav, fieldLabel } from "@/components/team/development-nav";
import { loadScope } from "../../scope-data";
import {
  addStepAction,
  archiveStepAction,
  onboardingItemAction,
  saveDefaultStepsAction,
  startOnboardingAction,
} from "../developpement-actions";

export const metadata: Metadata = { title: "Intégration des nouveaux" };
const autoLabel = (c: string | null) => AUTO_CHECKS.find((a) => a.code === c)?.label ?? null;
const offset = (n: number) => (n === 0 ? "le jour d'arrivée" : n < 0 ? `${-n} j avant` : `J+${n}`);

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const today = todayParis();
  const canManage = hasPermission(s.ctx, "team.manage");
  const [{ inProgress, toStart }, template] = await Promise.all([
    listOnboardings(s.ctx, scope.establishmentIds, today),
    listOnboardingSteps(s.ctx),
  ]);
  const small = buttonClass("ghost", "sm");

  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Intégration des nouveaux"
        description="Un parcours par nouvel arrivant, daté à partir de son arrivée. Les étapes marquées d'un éclair se cochent toutes seules dès que la donnée existe dans ALTAIR (DPAE, contrat signé, espace salarié, code de pointage, visite médicale, formation hygiène)."
      />
      <DevelopmentNav canManage={canManage} />

      {toStart.length > 0 && (
        <Card className="mb-6">
          <CardTitle hint="Arrivés depuis moins de 60 jours, sans parcours">À démarrer</CardTitle>
          <ul className="divide-y divide-border/60 text-sm">
            {toStart.map((t) => (
              <li
                key={t.employee.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
                data-to-start={t.employee.id}
              >
                <span>
                  <Link href={`/equipe/${t.employee.id}`} className="font-medium hover:text-accent">
                    {t.employee.firstName} {t.employee.lastName}
                  </Link>
                  <span className="text-xs text-muted">
                    {" "}
                    · {t.employee.team}
                    {t.hiredOn ? ` · arrivé(e) le ${frDate(t.hiredOn)}` : " · aucun contrat saisi"}
                  </span>
                </span>
                {canManage && (
                  <ActionForm
                    action={startOnboardingAction}
                    hidden={{ employeeId: t.employee.id }}
                    submit="Démarrer le parcours"
                    buttonClass={buttonClass("secondary", "sm")}
                    className="flex items-end gap-2 space-y-0"
                  >
                    <Input
                      type="date"
                      name="startDate"
                      defaultValue={t.hiredOn ?? today}
                      aria-label="Date d'arrivée"
                      className="h-8 text-xs"
                    />
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {!inProgress.length ? (
        <EmptyState title="Aucun parcours en cours">
          Un parcours démarre tout seul à l&apos;embauche d&apos;un candidat (Recrutement), ou avec « Démarrer le
          parcours » pour un salarié déjà créé.
        </EmptyState>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {inProgress.map((o) => (
            <Card key={o.employee.id} data-onboarding={o.employee.id}>
              <CardTitle
                hint={`${o.progress.done} / ${o.progress.total} faites${o.progress.late ? ` · ${o.progress.late} en retard` : ""}`}
              >
                <Link href={`/equipe/${o.employee.id}`} className="hover:text-accent">
                  {o.employee.firstName} {o.employee.lastName}
                </Link>
              </CardTitle>
              <p className="-mt-2 mb-3 text-xs text-muted">
                {o.position ?? o.employee.team}
                {o.hiredOn ? ` · arrivé(e) le ${frDate(o.hiredOn)}` : ""}
                {scope.establishments.length > 1 ? ` · ${o.establishmentName}` : ""}
              </p>
              <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                <div
                  className="h-full bg-accent"
                  style={{ width: `${Math.round((o.progress.done / Math.max(1, o.progress.total)) * 100)}%` }}
                />
              </div>
              <ul className="space-y-1.5 text-sm">
                {o.items.map((i) => {
                  const late = !i.doneAt && i.dueOn < today;
                  return (
                    <li key={i.id} className="flex items-start gap-2" data-item={i.id} data-done={i.doneAt ? "1" : "0"}>
                      {i.doneAt ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label="Fait" />
                      ) : (
                        <Circle
                          className={`mt-0.5 h-4 w-4 shrink-0 ${late ? "text-danger" : "text-muted"}`}
                          aria-label="À faire"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className={i.doneAt ? "text-muted line-through" : ""}>
                          {i.label}{" "}
                          {i.autoCheck && (
                            <Zap className="inline h-3 w-3 text-accent" aria-label="Coché automatiquement" />
                          )}
                        </p>
                        <p className={`text-xs ${late ? "text-danger" : "text-muted"}`}>
                          {i.doneAt
                            ? `${i.doneHow === "auto" ? "Constaté par ALTAIR" : "Fait"} le ${frDate(i.doneAt.toISOString().slice(0, 10))}`
                            : `${late ? "En retard, prévu" : "Prévu"} le ${frDate(i.dueOn)}`}
                          {!i.doneAt && i.autoCheck ? ` · ${autoLabel(i.autoCheck)}` : ""}
                        </p>
                      </div>
                      {canManage && (!i.doneAt || i.doneHow === "manuel") && (
                        <ActionForm
                          action={onboardingItemAction}
                          hidden={{ id: i.id, done: i.doneAt ? "0" : "1" }}
                          submit={i.doneAt ? "Décocher" : "Fait"}
                          buttonClass={small}
                          className="space-y-0"
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          ))}
        </div>
      )}

      <Card className="mt-6">
        <CardTitle
          hint={template.saved ? "Modèle de votre organisation" : "Modèle proposé par ALTAIR (pas encore enregistré)"}
        >
          Étapes du parcours
        </CardTitle>
        <ul className="divide-y divide-border/60 text-sm">
          {template.steps.map((st, n) => (
            <li key={st.id ?? n} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
              <span>
                {st.label}{" "}
                <span className="text-xs text-muted">
                  · {offset(st.dayOffset)}
                  {st.team ? ` · ${st.team} seulement` : ""}
                </span>{" "}
                {st.autoCheck && (
                  <Badge tone="accent">
                    <Zap className="h-3 w-3" /> automatique
                  </Badge>
                )}
              </span>
              {canManage && st.id && (
                <ActionForm
                  action={archiveStepAction}
                  hidden={{ id: st.id }}
                  submit="Retirer"
                  buttonClass={small}
                  className="space-y-0"
                />
              )}
            </li>
          ))}
        </ul>
        {canManage && !template.saved && (
          <ActionForm
            action={saveDefaultStepsAction}
            submit="Utiliser ce modèle et le modifier"
            buttonClass={buttonClass("secondary", "sm")}
            className="mt-3"
          />
        )}
        {canManage && template.saved && (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm text-accent">Ajouter une étape</summary>
            <ActionForm action={addStepAction} submit="Ajouter" reset className="mt-3 grid gap-2 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="st-l" className={fieldLabel}>
                  Étape
                </label>
                <Input id="st-l" name="label" required className="h-9 w-full" />
              </div>
              <div>
                <label htmlFor="st-d" className={fieldLabel}>
                  Jours après l&apos;arrivée (négatif = avant)
                </label>
                <Input
                  id="st-d"
                  name="dayOffset"
                  type="number"
                  min={-60}
                  max={365}
                  defaultValue={0}
                  className="h-9 w-full"
                />
              </div>
              <div>
                <label htmlFor="st-t" className={fieldLabel}>
                  Équipe (vide = toutes)
                </label>
                <Input id="st-t" name="team" className="h-9 w-full" />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="st-a" className={fieldLabel}>
                  Cocher automatiquement quand…
                </label>
                <Select id="st-a" name="autoCheck" className="h-9 w-full text-sm">
                  <option value="">Jamais (case à cocher)</option>
                  {AUTO_CHECKS.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.label}
                    </option>
                  ))}
                </Select>
              </div>
            </ActionForm>
          </details>
        )}
        <p className="mt-3 text-xs text-muted">
          Repères : DPAE avant l&apos;embauche (C. trav. L1221-10) ; visite d&apos;information et de prévention dans les
          3 mois (R4624-10). Un changement du modèle vaut pour les prochains parcours.
        </p>
      </Card>
    </>
  );
}

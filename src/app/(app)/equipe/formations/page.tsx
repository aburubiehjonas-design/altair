import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listTrainings } from "@/lib/services/team/team-development";
import { listEmployees } from "@/lib/services/team/team";
import {
  TRAINING_CATEGORIES,
  TRAINING_STATE_LABEL,
  TRAINING_VALIDITY_SOURCE,
  frDate,
  trainingCategoryLabel,
  type TrainingState,
} from "@/lib/team/development";
import { formatEUR, Money } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { DevelopmentNav, fieldLabel, textareaClass } from "@/components/team/development-nav";
import { loadScope } from "../../scope-data";
import { addTrainingAction, cancelTrainingAction, completeTrainingAction } from "../developpement-actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Formations" };
const TONE: Record<TrainingState, "success" | "warning" | "danger" | "neutral" | "info"> = {
  a_jour: "success",
  a_renouveler: "warning",
  expiree: "danger",
  sans_echeance: "neutral",
  prevue: "info",
  annulee: "neutral",
};

export default async function TrainingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const p = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const today = todayParis();
  const canManage = hasPermission(s.ctx, "team.manage");
  const [{ rows, summary }, staff] = await Promise.all([
    listTrainings(s.ctx, scope.establishmentIds, today, { employeeId: p("salarie") || undefined }),
    listEmployees(s.ctx, scope.establishmentIds, { status: "actifs" }),
  ]);
  const filter = p("etat");
  const shown = rows.filter(
    (r) => (filter ? r.state === filter : r.status !== "annulee") && (!p("cat") || r.category === p("cat")),
  );
  const costs = rows.filter((r) => r.status === "realisee" && r.cost).map((r) => Money.of(r.cost!));
  // Couverture hygiène : au moins une personne formée par établissement (décret 2011-731) ; on montre qui l'est.
  const hygieneDone = new Set(
    rows.filter((r) => r.category === "hygiene" && r.status === "realisee").map((r) => r.employeeId),
  );

  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Formations"
        description="Qui a suivi quelle formation, quand la renouveler, et les attestations rangées dans le dossier de chaque salarié. Le registre de conformité reprend cette liste."
      />
      <DevelopmentNav canManage={canManage} />
      {(summary.expired > 0 || summary.soon > 0) && (
        <div className="mb-4">
          <Alert
            tone={summary.expired ? "danger" : "warning"}
            title={`${pluriel(summary.expired, "formation expirée")}, ${summary.soon} à renouveler dans les 60 jours`}
          >
            Planifiez le recyclage ci-dessous (statut « Prévue ») : l&apos;alerte disparaît quand la nouvelle session
            est faite.
          </Alert>
        </div>
      )}
      <section aria-label="Indicateurs" className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-meta font-medium text-muted">Formations réalisées</p>
          <p className="num mt-2 text-h2 font-bold leading-tight tracking-[-0.035em] text-fg">{summary.done}</p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Heures de formation</p>
          <p className="num mt-2 text-h2 font-bold leading-tight tracking-[-0.035em] text-fg">
            {summary.hours === null ? "Donnée manquante" : `${summary.hours.replace(".", ",")} h`}
          </p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Coût saisi</p>
          <p className="num mt-2 text-h2 font-bold leading-tight tracking-[-0.035em] text-fg">
            {costs.length ? formatEUR(Money.sum(costs)) : "Donnée manquante"}
          </p>
          <p className="mt-1 text-xs text-muted">Montants saisis, hors prise en charge OPCO.</p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Formés à l&apos;hygiène</p>
          <p className="num mt-2 text-h2 font-bold leading-tight tracking-[-0.035em] text-fg">
            {staff.filter((x) => hygieneDone.has(x.employee.id)).length} / {staff.length}
          </p>
          <p className="mt-1 text-xs text-muted">Au moins une personne formée par établissement (décret 2011-731).</p>
        </Card>
      </section>

      <div className="grid items-start gap-6 xl:grid-cols-[1fr_22rem]">
        <Card>
          <form
            method="get"
            className="mb-4 flex flex-wrap items-end gap-2 [&>div]:min-w-36 [&>div]:flex-1"
            aria-label="Filtrer les formations"
          >
            {scope.establishments.length > 1 && (
              <div>
                <label htmlFor="f-e" className={fieldLabel}>
                  Établissement
                </label>
                <Select id="f-e" name="e" defaultValue={scope.selection} className="h-9 text-meta">
                  <option value="all">Tous</option>
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div>
              <label htmlFor="f-s" className={fieldLabel}>
                Salarié
              </label>
              <Select id="f-s" name="salarie" defaultValue={p("salarie")} className="h-9 text-meta">
                <option value="">Tous</option>
                {staff.map((x) => (
                  <option key={x.employee.id} value={x.employee.id}>
                    {x.employee.firstName} {x.employee.lastName}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="f-c" className={fieldLabel}>
                Catégorie
              </label>
              <Select id="f-c" name="cat" defaultValue={p("cat")} className="h-9 text-meta">
                <option value="">Toutes</option>
                {TRAINING_CATEGORIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="f-t" className={fieldLabel}>
                État
              </label>
              <Select id="f-t" name="etat" defaultValue={filter} className="h-9 text-meta">
                <option value="">Tous (sauf annulées)</option>
                {Object.entries(TRAINING_STATE_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </div>
            <button className={buttonClass("secondary", "sm") + " h-9"}>Filtrer</button>
          </form>
          {!shown.length ? (
            <EmptyState title="Aucune formation">
              {canManage
                ? "Enregistrez les formations déjà suivies (hygiène, SST, permis d'exploitation…) avec leur attestation."
                : undefined}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className={tableClass} data-trainings>
                <thead>
                  <tr>
                    <th>Salarié</th>
                    <th>Formation</th>
                    <th>Date</th>
                    <th>Échéance</th>
                    <th>État</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((t) => (
                    <tr key={t.id} data-training={t.id}>
                      <td>
                        <Link href={`/equipe/${t.employeeId}`} className="font-medium hover:text-accent">
                          {t.employeeName}
                        </Link>
                        <p className="text-xs text-muted">{t.team}</p>
                      </td>
                      <td>
                        {t.title}
                        <p className="text-xs text-muted">
                          {trainingCategoryLabel(t.category)}
                          {t.provider ? ` · ${t.provider}` : ""}
                          {t.hours ? ` · ${t.hours.replace(".", ",")} h` : ""}
                          {t.fileId ? " · attestation dans le dossier" : ""}
                        </p>
                      </td>
                      <td className="text-xs">
                        {t.status === "prevue" ? `prévue le ${frDate(t.plannedOn)}` : frDate(t.doneOn)}
                      </td>
                      <td className="text-xs">
                        {t.validUntil ? frDate(t.validUntil) : <span className="text-muted">—</span>}
                      </td>
                      <td>
                        <Badge tone={TONE[t.state]}>
                          {t.superseded ? "Renouvelée" : TRAINING_STATE_LABEL[t.state]}
                        </Badge>
                      </td>
                      <td className="min-w-40">
                        {canManage && t.status === "prevue" && (
                          <details>
                            <summary className="cursor-pointer text-xs text-accent">Marquer faite</summary>
                            <ActionForm
                              action={completeTrainingAction}
                              hidden={{ id: t.id }}
                              submit="Enregistrer"
                              buttonClass={buttonClass("secondary", "sm")}
                              className="mt-2"
                            >
                              <Input
                                type="date"
                                name="doneOn"
                                required
                                defaultValue={t.plannedOn ?? today}
                                aria-label="Date de réalisation"
                                className="h-8 w-full text-xs"
                              />
                              <Input
                                type="date"
                                name="validUntil"
                                aria-label="Échéance (vide = proposée)"
                                title="Vide : échéance proposée selon la catégorie"
                                className="h-8 w-full text-xs"
                              />
                            </ActionForm>
                            <ActionForm
                              action={cancelTrainingAction}
                              hidden={{ id: t.id }}
                              submit="Annuler la formation"
                              buttonClass={buttonClass("ghost", "sm")}
                            />
                          </details>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs text-muted">
            Échéances proposées : {TRAINING_VALIDITY_SOURCE} Pour les autres formations, saisissez l&apos;échéance si
            l&apos;organisme en indique une.
          </p>
        </Card>

        {canManage && (
          <Card>
            <CardTitle>Enregistrer une formation</CardTitle>
            {!staff.length ? (
              <p className="text-sm text-muted">Créez d&apos;abord les fiches salariés.</p>
            ) : (
              <ActionForm action={addTrainingAction} submit="Enregistrer" reset>
                <div>
                  <label htmlFor="t-emp" className={fieldLabel}>
                    Salarié
                  </label>
                  <Select
                    id="t-emp"
                    name="employeeId"
                    required
                    defaultValue={p("salarie")}
                    className="h-9 w-full text-sm"
                  >
                    <option value="">Choisir…</option>
                    {staff.map((x) => (
                      <option key={x.employee.id} value={x.employee.id}>
                        {x.employee.firstName} {x.employee.lastName}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label htmlFor="t-cat" className={fieldLabel}>
                    Catégorie
                  </label>
                  <Select id="t-cat" name="category" className="h-9 w-full text-sm">
                    {TRAINING_CATEGORIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label htmlFor="t-title" className={fieldLabel}>
                    Intitulé
                  </label>
                  <Input
                    id="t-title"
                    name="title"
                    required
                    placeholder="Hygiène alimentaire 14 h, SST initial…"
                    className="h-9 w-full"
                  />
                </div>
                <div>
                  <label htmlFor="t-st" className={fieldLabel}>
                    Statut
                  </label>
                  <Select id="t-st" name="status" className="h-9 w-full text-sm">
                    <option value="realisee">Réalisée</option>
                    <option value="prevue">Prévue</option>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="t-done" className={fieldLabel}>
                      Faite le
                    </label>
                    <Input id="t-done" name="doneOn" type="date" className="h-9 w-full" />
                  </div>
                  <div>
                    <label htmlFor="t-plan" className={fieldLabel}>
                      Prévue le
                    </label>
                    <Input id="t-plan" name="plannedOn" type="date" className="h-9 w-full" />
                  </div>
                </div>
                <div>
                  <label htmlFor="t-valid" className={fieldLabel}>
                    À renouveler avant (vide = proposé)
                  </label>
                  <Input id="t-valid" name="validUntil" type="date" className="h-9 w-full" />
                </div>
                <div>
                  <label htmlFor="t-prov" className={fieldLabel}>
                    Organisme
                  </label>
                  <Input id="t-prov" name="provider" className="h-9 w-full" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="t-h" className={fieldLabel}>
                      Durée (h)
                    </label>
                    <Input id="t-h" name="hours" inputMode="decimal" className="h-9 w-full" />
                  </div>
                  <div>
                    <label htmlFor="t-cost" className={fieldLabel}>
                      Coût HT (€)
                    </label>
                    <Input id="t-cost" name="cost" inputMode="decimal" className="h-9 w-full" />
                  </div>
                </div>
                <div>
                  <label htmlFor="t-fund" className={fieldLabel}>
                    Financement
                  </label>
                  <Input id="t-fund" name="fundedBy" placeholder="OPCO AKTO, entreprise, CPF…" className="h-9 w-full" />
                </div>
                <div>
                  <label htmlFor="t-file" className={fieldLabel}>
                    Attestation (PDF ou photo, 5 Mo)
                  </label>
                  <input
                    id="t-file"
                    name="file"
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    className="block w-full text-sm text-muted file:mr-3 file:h-9 file:cursor-pointer file:rounded-btn file:border file:border-solid file:border-border file:bg-surface file:px-4 file:text-sm file:font-semibold file:text-fg"
                  />
                </div>
                <textarea
                  name="notes"
                  rows={2}
                  placeholder="Remarques"
                  aria-label="Remarques"
                  className={textareaClass}
                />
              </ActionForm>
            )}
          </Card>
        )}
      </div>
    </>
  );
}

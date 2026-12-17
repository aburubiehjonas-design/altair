import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listCandidates, listOpenings } from "@/lib/services/team/team-development";
import { teamNames } from "@/lib/services/team/team";
import {
  CANDIDATE_RETENTION_SOURCE,
  CANDIDATE_SOURCES,
  CANDIDATE_STAGES,
  OPENING_STATUSES,
  frDate,
  isOpenStage,
  sourceLabel,
  stageLabel,
} from "@/lib/team/development";
import { CONTRACT_KINDS, contractKindLabel } from "@/lib/team/hr";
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
import {
  addCandidateAction,
  createOpeningAction,
  deleteCandidateAction,
  hireCandidateAction,
  moveCandidateAction,
  openingStatusAction,
  purgeCandidatesAction,
  updateCandidateAction,
} from "../developpement-actions";
import { formatPhone } from "@/lib/contact";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Recrutement" };
const small = buttonClass("secondary", "sm");
const parisDateTime = (d: Date | null) =>
  d ? d.toLocaleString("sv-SE", { timeZone: "Europe/Paris" }).slice(0, 16).replace(" ", "T") : "";
const frDateTime = (d: Date | null) =>
  d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : "";

export default async function RecruitmentPage({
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
  const showClosed = p("tous") === "1";
  const [openings, { rows, stats, expired }, teams] = await Promise.all([
    listOpenings(s.ctx, scope.establishmentIds),
    listCandidates(
      s.ctx,
      scope.establishmentIds,
      { openingId: p("poste") || undefined, stage: p("etape") || undefined, closed: showClosed },
      today,
    ),
    teamNames(s.ctx),
  ]);
  const openOpenings = openings.filter((o) => o.status === "ouvert");
  const defaultEst = scope.selection !== "all" ? scope.selection : (scope.establishments[0]?.id ?? "");
  const qs = (extra: Record<string, string>) =>
    `?${new URLSearchParams({ ...(scope.selection !== "all" ? { e: scope.selection } : {}), ...extra })}`;

  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Recrutement"
        description="Postes à pourvoir et candidats suivis par étape, jusqu'à l'embauche : la fiche salarié et le parcours d'intégration se créent en un clic."
      />
      <DevelopmentNav canManage={canManage} />
      {expired > 0 && (
        <div className="mb-4">
          <Alert tone="warning" title={`${pluriel(expired, "candidature")} non retenue(s) de plus de 2 ans`}>
            Elles doivent être effacées, sauf accord du candidat pour les garder plus longtemps.{" "}
            {CANDIDATE_RETENTION_SOURCE}
            {canManage && (
              <ActionForm
                action={purgeCandidatesAction}
                hidden={{ scope: scope.selection }}
                submit="Effacer ces candidatures"
                className="mt-2"
                buttonClass={small}
                confirm="Effacer définitivement ces candidatures ?"
              />
            )}
          </Alert>
        </div>
      )}

      <section aria-label="Indicateurs" className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-meta font-medium text-muted">Postes ouverts</p>
          <p className="num mt-2 text-h2 font-bold leading-tight tracking-[-0.035em] text-fg">{openOpenings.length}</p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Candidats en cours</p>
          <p className="num mt-2 text-h2 font-bold leading-tight tracking-[-0.035em] text-fg">{stats.open}</p>
          <p className="mt-1 text-xs text-muted">
            {CANDIDATE_STAGES.filter((x) => x.open && stats.byStage[x.code])
              .map((x) => `${stats.byStage[x.code]} ${x.label.toLowerCase()}`)
              .join(" · ") || "Aucun"}
          </p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Embauches</p>
          <p className="num mt-2 text-h2 font-bold leading-tight tracking-[-0.035em] text-fg">{stats.hired}</p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Délai moyen d&apos;embauche</p>
          <p className="num mt-2 text-h2 font-bold leading-tight tracking-[-0.035em] text-fg">
            {stats.averageDaysToHire === null ? "Donnée manquante" : `${stats.averageDaysToHire} j`}
          </p>
          <p className="mt-1 text-xs text-muted">De la candidature à l&apos;embauche, candidats suivis dans ALTAIR.</p>
        </Card>
      </section>

      <div className="grid items-start gap-6 xl:grid-cols-[1fr_22rem]">
        <Card>
          <CardTitle
            hint={showClosed ? "Toutes les étapes" : "En cours"}
            action={
              <Link href={qs(showClosed ? {} : { tous: "1" })} className="text-xs text-accent hover:underline">
                {showClosed ? "Voir seulement en cours" : "Voir aussi les clôturés"}
              </Link>
            }
          >
            Candidats
          </CardTitle>
          <form method="get" className="mb-4 flex flex-wrap items-end gap-2" aria-label="Filtrer les candidats">
            {scope.establishments.length > 1 && (
              <div>
                <label htmlFor="r-e" className={fieldLabel}>
                  Établissement
                </label>
                <Select id="r-e" name="e" defaultValue={scope.selection} className="h-9 text-meta">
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
              <label htmlFor="r-p" className={fieldLabel}>
                Poste
              </label>
              <Select id="r-p" name="poste" defaultValue={p("poste")} className="h-9 text-meta">
                <option value="">Tous</option>
                {openings.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="r-s" className={fieldLabel}>
                Étape
              </label>
              <Select id="r-s" name="etape" defaultValue={p("etape")} className="h-9 text-meta">
                <option value="">En cours</option>
                {CANDIDATE_STAGES.map((x) => (
                  <option key={x.code} value={x.code}>
                    {x.label}
                  </option>
                ))}
              </Select>
            </div>
            <button className={small + " !h-10"}>Filtrer</button>
          </form>
          {!rows.length ? (
            <EmptyState title="Aucun candidat">
              {canManage
                ? "Ajoutez chaque CV reçu (Indeed, France Travail, candidature déposée…) avec le formulaire à droite."
                : undefined}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className={tableClass} data-candidates>
                <thead>
                  <tr>
                    <th>Candidat</th>
                    <th>Poste</th>
                    <th>Étape</th>
                    <th>Entretien</th>
                    <th>Note</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id} data-candidate={c.id}>
                      <td>
                        <p className="font-medium">
                          {c.firstName} {c.lastName}
                        </p>
                        <p className="text-xs text-muted">
                          {sourceLabel(c.source)} · reçu le {frDate(c.createdAt.toISOString().slice(0, 10))}
                          {scope.establishments.length > 1 ? ` · ${c.establishmentName}` : ""}
                        </p>
                        {(c.phone || c.email) && (
                          <p className="text-xs">
                            {c.phone && (
                              <a href={`tel:${c.phone}`} className="hover:text-accent">
                                {formatPhone(c.phone)}
                              </a>
                            )}
                            {c.phone && c.email ? " · " : ""}
                            {c.email && (
                              <a href={`mailto:${c.email}`} className="hover:text-accent">
                                {c.email}
                              </a>
                            )}
                          </p>
                        )}
                        {c.expired && (
                          <Badge tone="warning" className="mt-1">
                            Plus de 2 ans : à effacer
                          </Badge>
                        )}
                      </td>
                      <td className="text-xs">
                        {c.opening ?? <span className="text-muted">Candidature spontanée</span>}
                      </td>
                      <td>
                        <Badge tone={c.stage === "embauche" ? "success" : isOpenStage(c.stage) ? "neutral" : "warning"}>
                          {stageLabel(c.stage)}
                        </Badge>
                        {c.refusalReason && <p className="mt-1 text-xs text-muted">{c.refusalReason}</p>}
                        {c.employeeId && (
                          <p className="mt-1 text-xs">
                            <Link href={`/equipe/${c.employeeId}`} className="text-accent hover:underline">
                              Fiche salarié
                            </Link>
                          </p>
                        )}
                      </td>
                      <td className="text-xs">{frDateTime(c.interviewAt) || <span className="text-muted">—</span>}</td>
                      <td className="num text-xs">
                        {c.rating ? `${c.rating} / 5` : <span className="text-muted">—</span>}
                      </td>
                      <td className="min-w-56">
                        {canManage && c.stage !== "embauche" && (
                          <details>
                            <summary className="cursor-pointer text-xs text-accent">Suivre</summary>
                            <div className="mt-2 space-y-3">
                              {isOpenStage(c.stage) && (
                                <ActionForm
                                  action={moveCandidateAction}
                                  hidden={{ id: c.id }}
                                  submit="Changer d'étape"
                                  buttonClass={small}
                                >
                                  <Select
                                    name="stage"
                                    defaultValue={c.stage}
                                    aria-label="Nouvelle étape"
                                    className="h-8 w-full text-xs"
                                  >
                                    {CANDIDATE_STAGES.filter((x) => x.code !== "embauche").map((x) => (
                                      <option key={x.code} value={x.code}>
                                        {x.label}
                                      </option>
                                    ))}
                                  </Select>
                                  <Input
                                    name="reason"
                                    placeholder="Motif (si non retenu)"
                                    aria-label="Motif"
                                    className="h-8 w-full text-xs"
                                  />
                                </ActionForm>
                              )}
                              <ActionForm
                                action={updateCandidateAction}
                                hidden={{ id: c.id }}
                                submit="Enregistrer"
                                buttonClass={small}
                              >
                                <label className={fieldLabel} htmlFor={`iv-${c.id}`}>
                                  Entretien (date et heure)
                                </label>
                                <Input
                                  id={`iv-${c.id}`}
                                  type="datetime-local"
                                  name="interviewAt"
                                  defaultValue={parisDateTime(c.interviewAt)}
                                  className="h-8 w-full text-xs"
                                />
                                <label className={fieldLabel} htmlFor={`rt-${c.id}`}>
                                  Appréciation
                                </label>
                                <Select
                                  id={`rt-${c.id}`}
                                  name="rating"
                                  defaultValue={c.rating ? String(c.rating) : ""}
                                  className="h-8 w-full text-xs"
                                >
                                  <option value="">—</option>
                                  {[1, 2, 3, 4, 5].map((n) => (
                                    <option key={n} value={n}>
                                      {n} / 5
                                    </option>
                                  ))}
                                </Select>
                                <Input
                                  name="phone"
                                  defaultValue={formatPhone(c.phone)}
                                  placeholder="Téléphone"
                                  aria-label="Téléphone"
                                  className="h-8 w-full text-xs"
                                />
                                <Input
                                  name="email"
                                  defaultValue={c.email ?? ""}
                                  placeholder="E-mail"
                                  aria-label="E-mail"
                                  className="h-8 w-full text-xs"
                                />
                                <textarea
                                  name="notes"
                                  defaultValue={c.notes ?? ""}
                                  rows={3}
                                  placeholder="Notes d'entretien, disponibilités…"
                                  aria-label="Notes"
                                  className={textareaClass + " text-xs"}
                                />
                              </ActionForm>
                              {isOpenStage(c.stage) && (
                                <ActionForm
                                  action={hireCandidateAction}
                                  hidden={{ id: c.id }}
                                  submit="Embaucher"
                                  buttonClass={buttonClass("primary", "sm")}
                                >
                                  <p className="text-xs text-muted">
                                    Crée la fiche salarié et démarre son intégration. Le contrat et la DPAE se
                                    saisissent ensuite sur la fiche.
                                  </p>
                                  <label className={fieldLabel} htmlFor={`hd-${c.id}`}>
                                    Date d&apos;arrivée
                                  </label>
                                  <Input
                                    id={`hd-${c.id}`}
                                    type="date"
                                    name="startDate"
                                    required
                                    defaultValue={today}
                                    className="h-8 w-full text-xs"
                                  />
                                  <label className={fieldLabel} htmlFor={`ht-${c.id}`}>
                                    Équipe
                                  </label>
                                  <Input
                                    id={`ht-${c.id}`}
                                    name="team"
                                    required
                                    list="teams"
                                    defaultValue={openings.find((o) => o.title === c.opening)?.team ?? ""}
                                    className="h-8 w-full text-xs"
                                  />
                                  <Input
                                    name="birthName"
                                    placeholder={`Nom de naissance (si différent de ${c.lastName})`}
                                    aria-label="Nom de naissance"
                                    className="h-8 w-full text-xs"
                                  />
                                </ActionForm>
                              )}
                              <ActionForm
                                action={deleteCandidateAction}
                                hidden={{ id: c.id }}
                                submit="Effacer la candidature"
                                buttonClass={buttonClass("ghost", "sm")}
                                confirm="Effacer définitivement cette candidature (demande du candidat) ?"
                              />
                            </div>
                          </details>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <datalist id="teams">
            {teams.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </Card>

        <div className="space-y-6">
          {canManage && (
            <Card>
              <CardTitle>Ajouter un candidat</CardTitle>
              <ActionForm action={addCandidateAction} submit="Ajouter" reset>
                {scope.establishments.length > 1 ? (
                  <div>
                    <label htmlFor="c-e" className={fieldLabel}>
                      Établissement
                    </label>
                    <Select id="c-e" name="establishmentId" defaultValue={defaultEst} className="h-9 w-full text-sm">
                      {scope.establishments.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : (
                  <input type="hidden" name="establishmentId" value={defaultEst} />
                )}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="c-f" className={fieldLabel}>
                      Prénom
                    </label>
                    <Input id="c-f" name="firstName" required className="h-9 w-full" />
                  </div>
                  <div>
                    <label htmlFor="c-l" className={fieldLabel}>
                      Nom
                    </label>
                    <Input id="c-l" name="lastName" required className="h-9 w-full" />
                  </div>
                </div>
                <div>
                  <label htmlFor="c-p" className={fieldLabel}>
                    Téléphone
                  </label>
                  <Input id="c-p" name="phone" type="tel" className="h-9 w-full" />
                </div>
                <div>
                  <label htmlFor="c-m" className={fieldLabel}>
                    E-mail
                  </label>
                  <Input id="c-m" name="email" type="email" className="h-9 w-full" />
                </div>
                <div>
                  <label htmlFor="c-o" className={fieldLabel}>
                    Poste
                  </label>
                  <Select id="c-o" name="jobOpeningId" className="h-9 w-full text-sm">
                    <option value="">Candidature spontanée</option>
                    {openOpenings.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.title}
                        {scope.establishments.length > 1 ? ` (${o.establishmentName})` : ""}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label htmlFor="c-s" className={fieldLabel}>
                    Source
                  </label>
                  <Select id="c-s" name="source" className="h-9 w-full text-sm">
                    {CANDIDATE_SOURCES.map((x) => (
                      <option key={x.code} value={x.code}>
                        {x.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <textarea
                  name="notes"
                  rows={2}
                  placeholder="Notes (expérience, disponibilités)"
                  aria-label="Notes"
                  className={textareaClass}
                />
              </ActionForm>
            </Card>
          )}
          <Card>
            <CardTitle>Postes à pourvoir</CardTitle>
            {!openings.length ? (
              <p className="text-sm text-muted">Aucun poste.</p>
            ) : (
              <ul className="divide-y divide-border/60 text-sm">
                {openings.map((o) => (
                  <li key={o.id} className="py-2" data-opening={o.id}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-medium">{o.title}</p>
                        <p className="text-xs text-muted">
                          {o.team} · {contractKindLabel(o.contractKind)}
                          {o.weeklyHours ? ` · ${String(Number(o.weeklyHours)).replace(".", ",")} h` : ""}
                          {o.startWanted ? ` · dès le ${frDate(o.startWanted)}` : ""}
                          {scope.establishments.length > 1 ? ` · ${o.establishmentName}` : ""}
                        </p>
                        <p className="text-xs">
                          <Link href={qs({ poste: o.id, tous: "1" })} className="text-accent hover:underline">
                            {pluriel(o.candidates, "candidat")}, {o.inProgress} en cours
                          </Link>
                        </p>
                      </div>
                      <Badge tone={o.status === "ouvert" ? "success" : "neutral"}>
                        {OPENING_STATUSES.find((x) => x.code === o.status)?.label}
                      </Badge>
                    </div>
                    {canManage && (
                      <ActionForm
                        action={openingStatusAction}
                        hidden={{ id: o.id, status: o.status === "ouvert" ? "ferme" : "ouvert" }}
                        submit={o.status === "ouvert" ? "Fermer le poste" : "Rouvrir"}
                        buttonClass={buttonClass("ghost", "sm")}
                        className="mt-1"
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canManage && (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm text-accent">Ouvrir un poste</summary>
                <ActionForm action={createOpeningAction} submit="Ouvrir le poste" reset className="mt-3">
                  {scope.establishments.length > 1 ? (
                    <div>
                      <label htmlFor="o-e" className={fieldLabel}>
                        Établissement
                      </label>
                      <Select id="o-e" name="establishmentId" defaultValue={defaultEst} className="h-9 w-full text-sm">
                        {scope.establishments.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  ) : (
                    <input type="hidden" name="establishmentId" value={defaultEst} />
                  )}
                  <div>
                    <label htmlFor="o-t" className={fieldLabel}>
                      Intitulé
                    </label>
                    <Input
                      id="o-t"
                      name="title"
                      required
                      placeholder="Chef de rang, commis de cuisine…"
                      className="h-9 w-full"
                    />
                  </div>
                  <div>
                    <label htmlFor="o-team" className={fieldLabel}>
                      Équipe
                    </label>
                    <Input id="o-team" name="team" required list="teams" className="h-9 w-full" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="o-k" className={fieldLabel}>
                        Contrat
                      </label>
                      <Select id="o-k" name="contractKind" className="h-9 w-full text-sm">
                        {CONTRACT_KINDS.filter((k) => k.code !== "dirigeant").map((k) => (
                          <option key={k.code} value={k.code}>
                            {k.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <label htmlFor="o-h" className={fieldLabel}>
                        Heures / semaine
                      </label>
                      <Input id="o-h" name="weeklyHours" inputMode="decimal" className="h-9 w-full" />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="o-s" className={fieldLabel}>
                      Arrivée souhaitée
                    </label>
                    <Input id="o-s" name="startWanted" type="date" className="h-9 w-full" />
                  </div>
                  <textarea
                    name="description"
                    rows={4}
                    placeholder="Missions, horaires, profil recherché (texte de l'annonce)"
                    aria-label="Description"
                    className={textareaClass}
                  />
                </ActionForm>
              </details>
            )}
          </Card>
          <p className="text-xs text-muted">
            Publication automatique sur Indeed ou France Travail : pas de connexion vérifiée à ce jour, copiez le texte
            de l&apos;annonce. {CANDIDATE_RETENTION_SOURCE}
          </p>
        </div>
      </div>
    </>
  );
}

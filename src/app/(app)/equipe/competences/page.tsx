import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { skillMatrix } from "@/lib/services/team/team-development";
import { teamNames } from "@/lib/services/team/team";
import { AUTONOMOUS_LEVEL, MIN_COVERAGE, SKILL_LEVELS, skillLevelLabel } from "@/lib/team/development";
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
import { DevelopmentNav, fieldLabel } from "@/components/team/development-nav";
import { loadScope } from "../../scope-data";
import { addSkillAction, archiveSkillAction, installSkillsAction, saveSkillGridAction } from "../developpement-actions";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Compétences" };
const CELL = [
  "bg-surface-3 text-muted",
  "bg-warning/12 text-warning",
  "bg-info/12 text-info",
  "bg-success/12 text-success",
  "bg-accent-soft text-accent",
];

function GridWrapper({ canManage, children }: { canManage: boolean; children: ReactNode }) {
  return canManage ? (
    <ActionForm action={saveSkillGridAction} submit="Enregistrer la grille" buttonClass={buttonClass("primary", "sm")}>
      {children}
    </ActionForm>
  ) : (
    <div>{children}</div>
  );
}

export default async function SkillsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const teams = await teamNames(s.ctx);
  const team = typeof sp.equipe === "string" && sp.equipe ? sp.equipe : null;
  const canManage = hasPermission(s.ctx, "team.manage");
  const m = await skillMatrix(s.ctx, scope.establishmentIds, team);
  const fragile = m.skills.filter((k) => k.coverage.fragile && m.employees.some((e) => m.relevant(k.id, e.team)));

  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Compétences"
        description="Qui sait tenir quel poste, de « en formation » à « référent ». Les postes tenus par moins de deux personnes autonomes sont signalés : une absence suffit à les bloquer."
      />
      <DevelopmentNav canManage={canManage} />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-2" aria-label="Filtrer">
        {scope.establishments.length > 1 && (
          <div>
            <label htmlFor="k-e" className={fieldLabel}>
              Établissement
            </label>
            <Select id="k-e" name="e" defaultValue={scope.selection} className="h-9 text-meta">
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
          <label htmlFor="k-t" className={fieldLabel}>
            Équipe
          </label>
          <Select id="k-t" name="equipe" defaultValue={team ?? ""} className="h-9 text-meta">
            <option value="">Toutes</option>
            {teams.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Select>
        </div>
        <SubmitOnChange />
        <button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button>
      </form>

      {!m.skills.length ? (
        <EmptyState
          title="Aucune compétence définie"
          action={
            canManage ? (
              <ActionForm
                action={installSkillsAction}
                submit="Utiliser le référentiel proposé (12 compétences salle et cuisine)"
                buttonClass={buttonClass("primary", "sm")}
              />
            ) : undefined
          }
        >
          Le référentiel proposé couvre l&apos;accueil, le service, le vin, le bar, la caisse, le garde-manger, le
          chaud, la pâtisserie, la réception des marchandises, la plonge et les allergènes. Vous pourrez l&apos;adapter.
        </EmptyState>
      ) : (
        <>
          {fragile.length > 0 && (
            <div className="mb-4">
              <Alert tone="warning" title={`${pluriel(fragile.length, "poste fragile")}`}>
                {fragile
                  .map((k) => `${k.name} (${k.coverage.autonomous} autonome${k.coverage.autonomous > 1 ? "s" : ""})`)
                  .join(" · ")}
                . Formez une deuxième personne au niveau « {skillLevelLabel(AUTONOMOUS_LEVEL)} » au moins.
              </Alert>
            </div>
          )}
          <Card>
            <CardTitle hint={`Niveaux : ${SKILL_LEVELS.map((l) => `${l.short} ${l.label.toLowerCase()}`).join(" · ")}`}>
              Grille des compétences
            </CardTitle>
            {!m.employees.length ? (
              <p className="text-sm text-muted">Aucun salarié dans ce périmètre.</p>
            ) : (
              <GridWrapper canManage={canManage}>
                <div className="overflow-x-auto">
                  <table className={tableClass} data-skill-grid>
                    <thead>
                      <tr>
                        <th>Salarié</th>
                        {m.skills.map((k) => (
                          <th key={k.id} className="min-w-28 align-bottom normal-case tracking-normal">
                            <span className="block">{k.name}</span>
                            {k.team && <span className="block font-normal text-muted">{k.team}</span>}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {m.employees.map((e) => (
                        <tr key={e.id}>
                          <td>
                            <Link href={`/equipe/${e.id}`} className="font-medium hover:text-accent">
                              {e.name}
                            </Link>
                            <p className="text-xs text-muted">{e.position ?? e.team}</p>
                          </td>
                          {m.skills.map((k) => {
                            if (!m.relevant(k.id, e.team))
                              return (
                                <td key={k.id} className="text-center text-muted">
                                  ·
                                </td>
                              );
                            const lv = m.level(e.id, k.id);
                            return (
                              <td key={k.id} className="text-center">
                                {canManage ? (
                                  <>
                                    <input
                                      type="hidden"
                                      name={`b:${e.id}:${k.id}`}
                                      value={lv === null ? "" : String(lv)}
                                    />
                                    <select
                                      name={`l:${e.id}:${k.id}`}
                                      defaultValue={lv === null ? "" : String(lv)}
                                      aria-label={`${e.name}, ${k.name}`}
                                      className={`h-8 rounded-lg border border-border px-1 text-xs ${lv === null ? "" : CELL[lv]}`}
                                    >
                                      <option value="">—</option>
                                      {SKILL_LEVELS.map((l) => (
                                        <option key={l.level} value={l.level}>
                                          {l.short} {l.label}
                                        </option>
                                      ))}
                                    </select>
                                  </>
                                ) : lv === null ? (
                                  <span className="text-muted">—</span>
                                ) : (
                                  <span
                                    className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${CELL[lv]}`}
                                    title={skillLevelLabel(lv)}
                                  >
                                    {SKILL_LEVELS[lv]!.short}
                                  </span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                      <tr className="bg-surface-2/50">
                        <td className="text-xs font-medium">Personnes autonomes</td>
                        {m.skills.map((k) => (
                          <td key={k.id} className="text-center">
                            <Badge tone={k.coverage.fragile ? "warning" : "success"}>
                              {k.coverage.autonomous}
                              {k.coverage.referents ? ` · ${k.coverage.referents} réf.` : ""}
                            </Badge>
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                </div>
              </GridWrapper>
            )}
            <p className="mt-3 text-xs text-muted">
              Seuil de fragilité : moins de {MIN_COVERAGE} personnes au niveau « {skillLevelLabel(AUTONOMOUS_LEVEL)} »
              ou plus. Les évaluations sont datées et tracées.
            </p>
          </Card>
          {canManage && (
            <Card className="mt-6 max-w-2xl">
              <CardTitle>Référentiel</CardTitle>
              <ul className="mb-3 divide-y divide-border/60 text-sm">
                {m.skills.map((k) => (
                  <li key={k.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span>
                      {k.name} {k.team && <span className="text-xs text-muted">· {k.team}</span>}
                    </span>
                    <ActionForm
                      action={archiveSkillAction}
                      hidden={{ id: k.id }}
                      submit="Retirer"
                      buttonClass={buttonClass("ghost", "sm")}
                      className="space-y-0"
                    />
                  </li>
                ))}
              </ul>
              <ActionForm
                action={addSkillAction}
                submit="Ajouter la compétence"
                reset
                className="grid gap-2 sm:grid-cols-2"
              >
                <div>
                  <label htmlFor="sk-n" className={fieldLabel}>
                    Compétence
                  </label>
                  <Input id="sk-n" name="name" required className="h-9 w-full" />
                </div>
                <div>
                  <label htmlFor="sk-t" className={fieldLabel}>
                    Équipe (vide = toutes)
                  </label>
                  <Input id="sk-t" name="team" list="sk-teams" className="h-9 w-full" />
                </div>
                <datalist id="sk-teams">
                  {teams.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </ActionForm>
            </Card>
          )}
        </>
      )}
    </>
  );
}

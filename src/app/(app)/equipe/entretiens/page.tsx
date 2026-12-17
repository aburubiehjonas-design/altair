import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { reviewBoard, reviewerCandidates } from "@/lib/services/team/team-development";
import { REVIEW_KINDS, REVIEW_RULES, frDate, reviewKindLabel } from "@/lib/team/development";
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
import { cancelReviewAction, planReviewAction, recordReviewAction, shareReviewAction } from "../developpement-actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Entretiens" };

function ReportFields({ today }: { today: string }) {
  return (
    <>
      <div>
        <label className={fieldLabel}>
          Date de l&apos;entretien
          <Input type="date" name="doneOn" required defaultValue={today} className="mt-1 h-8 w-full text-xs" />
        </label>
      </div>
      <textarea
        name="summary"
        required
        rows={4}
        placeholder="Compte rendu : bilan, points forts, points à travailler"
        aria-label="Compte rendu"
        className={textareaClass + " text-xs"}
      />
      <textarea
        name="objectives"
        rows={2}
        placeholder="Objectifs, perspectives d'évolution"
        aria-label="Objectifs"
        className={textareaClass + " text-xs"}
      />
      <textarea
        name="trainingWishes"
        rows={2}
        placeholder="Souhaits de formation"
        aria-label="Souhaits de formation"
        className={textareaClass + " text-xs"}
      />
      <textarea
        name="employeeComment"
        rows={2}
        placeholder="Commentaire du salarié"
        aria-label="Commentaire du salarié"
        className={textareaClass + " text-xs"}
      />
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" name="share" defaultChecked /> Remettre le compte rendu au salarié (PDF dans ses
        documents)
      </label>
    </>
  );
}

export default async function ReviewsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.manage");
  const scope = await loadScope(s.ctx, await searchParams);
  const today = todayParis();
  const [board, reviewers] = await Promise.all([
    reviewBoard(s.ctx, scope.establishmentIds, today),
    reviewerCandidates(s.ctx),
  ]);
  const small = buttonClass("secondary", "sm");

  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Entretiens"
        description="Les dates des entretiens de parcours professionnel sont calculées pour chaque salarié depuis son embauche. Planifiez, écrivez le compte rendu, remettez-le au salarié dans son espace."
      />
      <DevelopmentNav canManage />
      {board.late > 0 && (
        <div className="mb-4">
          <Alert tone="danger" title={`${pluriel(board.late, "entretien")} en retard et non planifié(s)`}>
            Planifiez-les ci-dessous ; un salarié peut demander l&apos;entretien à tout moment.
          </Alert>
        </div>
      )}
      {board.soon > 0 && (
        <div className="mb-4">
          <Alert tone="warning" title={`${pluriel(board.soon, "entretien")} à faire dans les 60 jours`} />
        </div>
      )}

      {board.planned.length > 0 && (
        <Card className="mb-6">
          <CardTitle>Entretiens planifiés</CardTitle>
          <ul className="divide-y divide-border/60 text-sm">
            {board.planned.map((r) => (
              <li key={r.id} className="py-2" data-planned-review={r.id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-medium">
                      {r.employee.firstName} {r.employee.lastName}
                    </span>{" "}
                    · {reviewKindLabel(r.kind)} ·{" "}
                    <span className={r.scheduledOn! < today ? "text-danger" : ""}>{frDate(r.scheduledOn)}</span>
                    {r.reviewer ? <span className="text-xs text-muted"> · avec {r.reviewer}</span> : null}
                  </span>
                  <ActionForm
                    action={cancelReviewAction}
                    hidden={{ id: r.id }}
                    submit="Annuler"
                    buttonClass={buttonClass("ghost", "sm")}
                    className="space-y-0"
                  />
                </div>
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-accent">Écrire le compte rendu</summary>
                  <ActionForm
                    action={recordReviewAction}
                    hidden={{ reviewId: r.id }}
                    submit="Enregistrer le compte rendu"
                    buttonClass={small}
                    className="mt-2 max-w-xl"
                  >
                    <ReportFields today={today} />
                  </ActionForm>
                </details>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {!board.rows.length ? (
        <EmptyState title="Aucun salarié">
          Les échéances apparaissent dès qu&apos;un salarié a un contrat (date d&apos;embauche).
        </EmptyState>
      ) : (
        <Card>
          <CardTitle hint="Salariés dans les effectifs, hors dirigeants">Échéances par salarié</CardTitle>
          <div className="overflow-x-auto">
            <table className={tableClass} data-reviews>
              <thead>
                <tr>
                  <th>Salarié</th>
                  <th>Prochaines échéances</th>
                  <th>Derniers entretiens</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {board.rows.map((row) => (
                  <tr key={row.employee.id} data-review-row={row.employee.id}>
                    <td>
                      <Link href={`/equipe/${row.employee.id}`} className="font-medium hover:text-accent">
                        {row.employee.firstName} {row.employee.lastName}
                      </Link>
                      <p className="text-xs text-muted">
                        {row.position ?? row.employee.team}
                        {row.hiredOn ? ` · embauché(e) le ${frDate(row.hiredOn)}` : ""}
                      </p>
                    </td>
                    <td className="text-xs">
                      {!row.hiredOn ? (
                        <span className="text-muted">Date d&apos;embauche : Donnée manquante (aucun contrat)</span>
                      ) : (
                        row.due.map((d) => (
                          <p key={d.kind} className="mb-1">
                            {reviewKindLabel(d.kind)} :{" "}
                            <span className={d.late && !d.planned ? "font-semibold text-danger" : ""}>
                              {frDate(d.dueOn)}
                            </span>
                            {d.planned ? (
                              <Badge tone="info" className="ml-1">
                                planifié le {frDate(d.planned.scheduledOn)}
                              </Badge>
                            ) : d.late ? (
                              <Badge tone="danger" className="ml-1">
                                en retard
                              </Badge>
                            ) : null}
                            <span className="block text-xs text-muted">{d.basis}</span>
                          </p>
                        ))
                      )}
                    </td>
                    <td className="text-xs">
                      {!row.history.length ? (
                        <span className="text-muted">Aucun</span>
                      ) : (
                        row.history.map((h) => (
                          <p key={h.id} className="mb-1">
                            {reviewKindLabel(h.kind)} ·{" "}
                            {h.status === "realise" ? frDate(h.doneOn) : `prévu ${frDate(h.scheduledOn)}`}
                            {h.status === "realise" &&
                              (h.fileId ? (
                                <span className="text-xs text-muted"> · remis au salarié</span>
                              ) : (
                                <ActionForm
                                  action={shareReviewAction}
                                  hidden={{ id: h.id }}
                                  submit="Remettre au salarié"
                                  buttonClass={buttonClass("ghost", "sm")}
                                  className="inline-block space-y-0"
                                />
                              ))}
                          </p>
                        ))
                      )}
                    </td>
                    <td className="min-w-56">
                      <details>
                        <summary className="cursor-pointer text-xs text-accent">Planifier</summary>
                        <ActionForm
                          action={planReviewAction}
                          hidden={{ employeeId: row.employee.id }}
                          submit="Planifier"
                          buttonClass={small}
                          className="mt-2"
                        >
                          <Select
                            name="kind"
                            aria-label="Type"
                            defaultValue={row.due.find((d) => d.late && !d.planned)?.kind ?? "professionnel"}
                            className="h-8 w-full text-xs"
                          >
                            {REVIEW_KINDS.map((k) => (
                              <option key={k.code} value={k.code}>
                                {k.label}
                              </option>
                            ))}
                          </Select>
                          <Input
                            type="date"
                            name="scheduledOn"
                            required
                            defaultValue={today}
                            aria-label="Date"
                            className="h-8 w-full text-xs"
                          />
                          <Select
                            name="reviewerId"
                            aria-label="Mené par"
                            defaultValue={s.ctx.userId}
                            className="h-8 w-full text-xs"
                          >
                            {reviewers.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </Select>
                        </ActionForm>
                      </details>
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs text-accent">Saisir un entretien déjà tenu</summary>
                        <ActionForm
                          action={recordReviewAction}
                          hidden={{ employeeId: row.employee.id }}
                          submit="Enregistrer"
                          buttonClass={small}
                          className="mt-2"
                        >
                          <Select name="kind" aria-label="Type" className="h-8 w-full text-xs">
                            {REVIEW_KINDS.map((k) => (
                              <option key={k.code} value={k.code}>
                                {k.label}
                              </option>
                            ))}
                          </Select>
                          <ReportFields today={today} />
                        </ActionForm>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted">
            {REVIEW_RULES.source} L&apos;entretien annuel d&apos;évaluation n&apos;est pas obligatoire : ses échéances
            s&apos;affichent dès que vous en enregistrez un.
          </p>
        </Card>
      )}
    </>
  );
}

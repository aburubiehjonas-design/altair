import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { reviewBoard, reviewerCandidates } from "@/lib/services/team/team-development";
import { REVIEW_RULES, frDate, reviewKindLabel } from "@/lib/team/development";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, EmptyState, Input, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { cancelInterviewAction, planInterviewAction, startInterviewAction } from "./actions";

export const metadata: Metadata = { title: "RH · Entretiens" };

const LEGAL = new Set(["professionnel", "etat_des_lieux"]);
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/**
 * RH › Entretiens (v0.389) : entretiens de parcours professionnel, calculés seuls depuis la date d'embauche
 * (premier dans l'année, puis tous les 4 ans ; état des lieux à 8 ans). Une ligne par salarié, une action :
 * commencer l'entretien (fiche à remplir et signer à l'écran) ou le planifier.
 */
export default async function RhInterviewsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis();
  const [board, reviewers] = await Promise.all([reviewBoard(s.ctx, [est.id], today), reviewerCandidates(s.ctx)]);
  const rows = board.rows.map((r) => ({
    ...r,
    due: r.due.filter((d) => LEGAL.has(d.kind)),
    history: r.history.filter((h) => LEGAL.has(h.kind)),
  }));
  const planned = board.planned.filter((p) => LEGAL.has(p.kind));
  const late = rows.flatMap((r) => r.due).filter((d) => d.late && !d.planned).length;
  const soonLimit = new Date(`${today}T12:00:00Z`);
  soonLimit.setUTCDate(soonLimit.getUTCDate() + 60);
  const soon = rows
    .flatMap((r) => r.due)
    .filter((d) => !d.late && !d.planned && d.dueOn <= soonLimit.toISOString().slice(0, 10)).length;
  const error = one(sp.erreur);
  const small = buttonClass("secondary", "sm");
  const kpi = (value: number, label: string, key: string, tone = "") => (
    <div className="rounded-tile bg-surface-2/70 p-4" data-kpi={key}>
      <p className={`num text-2xl font-bold ${tone}`}>{value}</p>
      <p className="text-xs text-muted">{label}</p>
    </div>
  );

  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="entretiens"
      title="Entretiens"
      description="Dates calculées seules. Commencer, remplir, signer : c'est rangé."
    >
      {error && (
        <div className="mb-4">
          <Alert tone="danger" title={error} />
        </div>
      )}
      {/* Audit design D-13 (v0.754) : les 3 chiffres sur une ligne, aussi au téléphone. */}
      <div className="mb-5 grid grid-cols-3 gap-3">
        {kpi(late, "en retard", "retard", late ? "text-danger" : "")}
        {kpi(soon, "sous 60 jours", "bientot")}
        {kpi(planned.length, "planifiés", "planifies")}
      </div>

      {planned.length > 0 && (
        <section className="mb-6" data-planned>
          <h2 className="mb-2 text-lead font-semibold">Planifiés</h2>
          <ul className="space-y-2">
            {planned.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm"
                data-planned-review={p.id}
              >
                <span className="min-w-0 flex-1">
                  <b>
                    {p.employee.firstName} {p.employee.lastName}
                  </b>{" "}
                  · {reviewKindLabel(p.kind)} ·{" "}
                  <span className={p.scheduledOn! < today ? "text-danger" : ""}>{frDate(p.scheduledOn)}</span>
                  {p.reviewer ? <span className="text-xs text-muted"> · avec {p.reviewer}</span> : null}
                </span>
                <Link href={`/rh/entretiens/${p.id}?e=${est.id}`} className={buttonClass("primary", "sm")}>
                  Ouvrir la fiche
                </Link>
                <ActionForm
                  action={cancelInterviewAction}
                  hidden={{ id: p.id }}
                  submit="Annuler"
                  buttonClass={buttonClass("ghost", "sm")}
                  className="space-y-0"
                  confirm="Annuler cet entretien ? Il sort de la liste des entretiens prévus. Vous pourrez en prévoir un autre."
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {!rows.length ? (
        <EmptyState title="Aucun salarié">
          Les échéances apparaissent dès qu&apos;un salarié a un contrat (date d&apos;embauche).
        </EmptyState>
      ) : (
        <ul className="space-y-2" data-reviews>
          {rows.map((row) => {
            const next = row.due.slice().sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0];
            const last = row.history.find((h) => h.status === "realise");
            return (
              <li
                key={row.employee.id}
                className="flex flex-wrap items-start gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm"
                data-review-row={row.employee.id}
              >
                <div className="min-w-48 flex-1">
                  <Link href={`/equipe/${row.employee.id}`} className="font-semibold hover:text-accent">
                    {row.employee.firstName} {row.employee.lastName}
                  </Link>
                  <p className="text-xs text-muted">
                    {row.position ?? row.employee.team}
                    {row.hiredOn ? ` · embauche ${frDate(row.hiredOn)}` : ""}
                  </p>
                </div>
                <div className="min-w-56 flex-1 text-xs">
                  {!row.hiredOn ? (
                    <span className="text-muted">Date d&apos;embauche : Donnée manquante (aucun contrat)</span>
                  ) : (
                    next && (
                      <p>
                        <span className="text-muted">Prochain : </span>
                        {reviewKindLabel(next.kind)} avant le{" "}
                        <b className={next.late && !next.planned ? "text-danger" : ""}>{frDate(next.dueOn)}</b>
                        {next.planned ? (
                          <Badge tone="info" className="ml-1">
                            planifié le {frDate(next.planned.scheduledOn)}
                          </Badge>
                        ) : next.late ? (
                          <Badge tone="danger" className="ml-1">
                            en retard
                          </Badge>
                        ) : null}
                      </p>
                    )
                  )}
                  <p className="mt-0.5">
                    <span className="text-muted">Dernier : </span>
                    {last ? (
                      <>
                        {frDate(last.doneOn)}
                        {last.fileId ? (
                          <a
                            href={`/fichiers/${last.fileId}`}
                            target="_blank"
                            rel="noopener"
                            className="ml-1 text-accent hover:underline"
                          >
                            {last.employeeSignedAt ? "PDF signé" : "PDF"}
                          </a>
                        ) : null}
                      </>
                    ) : (
                      "aucun"
                    )}
                  </p>
                </div>
                {row.hiredOn && (
                  <div className="flex flex-wrap items-start gap-2">
                    <form action={startInterviewAction}>
                      <FormPending />
                      <input type="hidden" name="employeeId" value={row.employee.id} />
                      <input
                        type="hidden"
                        name="kind"
                        value={next?.kind === "etat_des_lieux" && !next.planned ? "etat_des_lieux" : "professionnel"}
                      />
                      <input type="hidden" name="e" value={est.id} />
                      <button type="submit" className={buttonClass("primary", "sm")}>
                        Commencer
                      </button>
                    </form>
                    <details>
                      <summary className={`${small} cursor-pointer list-none`}>Planifier</summary>
                      <ActionForm
                        action={planInterviewAction}
                        hidden={{ employeeId: row.employee.id }}
                        submit="Planifier"
                        buttonClass={small}
                        className="mt-2 w-56"
                      >
                        <Select
                          name="kind"
                          aria-label="Type"
                          defaultValue={next?.kind ?? "professionnel"}
                          className="h-8 w-full text-xs"
                        >
                          <option value="professionnel">{reviewKindLabel("professionnel")}</option>
                          <option value="etat_des_lieux">{reviewKindLabel("etat_des_lieux")}</option>
                        </Select>
                        <Input
                          type="date"
                          name="scheduledOn"
                          required
                          defaultValue={next && next.dueOn > today ? next.dueOn : today}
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
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-4 text-xs text-muted">{REVIEW_RULES.source}</p>
    </RhShell>
  );
}

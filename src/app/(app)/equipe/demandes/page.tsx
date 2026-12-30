import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  REQUEST_STATUS_LABEL,
  canStillAccept,
  holidaysInRequest,
  listAbsenceRequests,
} from "@/lib/services/team/employee-demandes";
import { listEstablishments } from "@/lib/services/account/structure";
import { absenceLabel, postedAbsencesText } from "@/lib/team/planning";
import { awayText, plannedText, type AwayColleague } from "@/lib/team/absence-overlap";
import { ActionForm } from "@/components/ui/action-form";
import { StagedRows } from "@/components/ui/staged-rows";
import { Badge, Card, CardTitle, EmptyState, Input, PageHeader } from "@/components/ui/primitives";
import { decideRequestAction } from "../space-actions";
import { leaveBalancesFor, type LeaveRow } from "@/lib/services/team/leave";
import { cpDaysBetween, cpTakenBy, fmtDays, fmtRestHours } from "@/lib/team/leave";
import { debutDe } from "@/lib/team/leave-holidays";
import { toDecimal } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";

export const metadata: Metadata = { title: "Demandes d'absence" };
const day = (d: string) => d.split("-").reverse().join("/");
const period = (r: { startDate: string; endDate: string; part: string }) =>
  `${r.startDate === r.endDate ? `le ${day(r.startDate)}` : `du ${day(r.startDate)} au ${day(r.endDate)}`}${r.part === "matin" ? " (matin)" : r.part === "apres_midi" ? " (après-midi)" : ""}`;

const DATE = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris" });

export default async function AbsenceRequests() {
  const s = await requirePage("team.view");
  const ests = (await listEstablishments(s.ctx)).map((r) => r.e.id);
  const { pending, decided } = await listAbsenceRequests(s.ctx, ests);
  const canManage = hasPermission(s.ctx, "team.manage");
  const balances = await leaveBalancesFor(
    s.ctx,
    pending.map((p) => p.r.employeeId),
  );
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Demandes d'absence"
        description="Envoyées par les salariés depuis leur espace. Accepter une absence la pose au planning."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <LienIci
              href="/equipe/conges"
              className="inline-flex h-10 items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Compteurs de congés
            </LienIci>
            <LienIci
              href="/equipe"
              className="inline-flex max-sm:hidden h-10 items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Retour à l&apos;équipe
            </LienIci>
          </div>
        }
      />
      {!pending.length ? (
        <EmptyState title="Aucune demande en attente">
          Les nouvelles demandes apparaîtront ici et dans le menu Équipe.
        </EmptyState>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <StagedRows
            first={8}
            step={20}
            rows={pending.map(({ r, firstName, lastName, team, postalCode, kept, away, planned }) => {
              const unit = balances.get(r.employeeId)?.cp.unit ?? "ouvrables";
              const holidays = holidaysInRequest(r, unit, postalCode);
              return (
                <Card key={r.id}>
                  <CardTitle hint={`${team} · demandé le ${DATE.format(r.createdAt)}`}>
                    {firstName} {lastName}
                  </CardTitle>
                  <p className="text-sm">
                    <strong>{absenceLabel(r.kind)}</strong> {period(r)}
                  </p>
                  {r.comment && <p className="mt-1 text-sm text-muted">« {r.comment} »</p>}
                  {r.kind === "conge_paye" && (
                    <p className="mt-1 text-xs text-muted" data-request-days>
                      Compte pour {fmtDays(cpDaysBetween(r, unit))} de congés payés
                      {holidays.length > 0 &&
                        `, dont ${holidays.map((h) => `${h.label} (${day(h.date).slice(0, 5)})`).join(", ")}`}
                    </p>
                  )}
                  {kept.length > 0 && (
                    <p className="mt-2 text-xs font-semibold text-danger" data-request-kept>
                      Déjà posé sur ces jours : {postedAbsencesText(kept)}. Si vous acceptez, cette absence reste et la
                      demande ne prend que les autres jours.
                    </p>
                  )}
                  {planned.length > 0 && (
                    <p className="mt-2 text-xs font-semibold text-warning" data-request-shifts>
                      {planned.length > 1 ? "Services déjà prévus" : "Service déjà prévu"} : {plannedText(planned)}. Si
                      vous acceptez, pensez à {planned.length > 1 ? "les" : "le"} confier à quelqu&apos;un d&apos;autre
                      au planning.
                    </p>
                  )}
                  <AwayHint away={away} team={team} />
                  <LeaveHint
                    b={balances.get(r.employeeId)}
                    kind={r.kind}
                    start={r.startDate}
                    taken={cpTakenBy(r, unit, kept).toString()}
                    others={pending
                      .filter((o) => o.r.id !== r.id && o.r.employeeId === r.employeeId && o.r.kind === "conge_paye")
                      .reduce((n, o) => n.plus(cpTakenBy(o.r, unit, o.kept)), toDecimal("0"))
                      .toString()}
                  />
                  {canManage && (
                    <div className="mt-3 flex flex-wrap items-start gap-2">
                      <ActionForm
                        action={decideRequestAction}
                        hidden={{ id: r.id, decision: "accept" }}
                        submit="Accepter"
                        className="space-y-2"
                      >
                        {holidays.length > 0 && (
                          <label className="flex max-w-sm items-start gap-2 text-sm">
                            <input type="checkbox" name="holidaysOff" value="1" className="mt-0.5 size-5 shrink-0" />
                            <span>
                              Restaurant fermé {holidays.length > 1 ? "ces jours fériés" : "ce jour férié"} : ne pas
                              {holidays.length > 1 ? " les" : " le"} compter en congés
                            </span>
                          </label>
                        )}
                      </ActionForm>
                      <ActionForm
                        action={decideRequestAction}
                        hidden={{ id: r.id, decision: "refuse" }}
                        submit="Refuser"
                        className="flex flex-wrap items-start gap-2 space-y-0"
                        buttonClass="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-danger hover:text-danger"
                      >
                        <label htmlFor={`note-${r.id}`} className="sr-only">
                          Motif du refus
                        </label>
                        <Input
                          id={`note-${r.id}`}
                          name="note"
                          maxLength={500}
                          placeholder="Motif du refus (facultatif)"
                          className="h-9 w-56"
                        />
                      </ActionForm>
                    </div>
                  )}
                </Card>
              );
            })}
          />
        </div>
      )}
      {decided.length > 0 && (
        <Card className="mt-6 max-w-3xl">
          <CardTitle>Dernières réponses</CardTitle>
          <ul className="divide-y divide-border">
            {decided.map(({ r, firstName, lastName }) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  {firstName} {lastName} · {absenceLabel(r.kind)} {period(r)}
                  {r.decisionNote && <span className="block text-xs text-muted">{r.decisionNote}</span>}
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <Badge tone={r.status === "acceptee" ? "success" : r.status === "refusee" ? "danger" : "neutral"}>
                    {REQUEST_STATUS_LABEL[r.status]}
                  </Badge>
                  {/* Refus sur lequel le responsable revient : il fallait poser les jours à la main, et la demande restait refusée. */}
                  {canManage && canStillAccept(r) && (
                    <ActionForm
                      action={decideRequestAction}
                      hidden={{ id: r.id, decision: "accept" }}
                      submit="Accepter finalement"
                      quoi={`${firstName} ${lastName}, ${absenceLabel(r.kind)} ${period(r)}`}
                      className="space-y-0"
                      buttonClass="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                    />
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

/** Qui d'autre manque dans l'équipe sur ces dates : les dates seulement, jamais le motif (C02-169). */
function AwayHint({ away, team }: { away: AwayColleague[]; team: string }) {
  if (!away.length) return null;
  const posted = away.filter((a) => !a.waiting);
  const waiting = away.filter((a) => a.waiting);
  return (
    <p className={`mt-2 text-xs ${posted.length ? "font-semibold text-warning" : "text-muted"}`} data-request-away>
      {posted.length > 0 && `Déjà absent dans l'équipe ${team} : ${awayText(posted)}.`}
      {posted.length > 0 && waiting.length > 0 && " "}
      {waiting.length > 0 && `Autre demande en attente dans l'équipe ${team} : ${awayText(waiting)}.`}
    </p>
  );
}

/**
 * Solde utile à la décision : CP (total, prévisionnel, et ce qu'il en reste une fois la demande acceptée) pour un congé payé,
 * repos compensateur pour une récupération. `taken` : jours pris par cette demande ; `others` : par ses autres demandes en attente.
 */
function LeaveHint({
  b,
  kind,
  start,
  taken,
  others,
}: {
  b: LeaveRow | undefined;
  kind: string;
  /** Premier jour demandé : le solde est celui de ce mois-là. */
  start: string;
  taken: string;
  others: string;
}) {
  if (!b) return null;
  if (kind === "conge_paye" && b.cp.eligible) {
    const then = b.forecast.find((f) => f.month === start.slice(0, 7));
    const left = toDecimal(then?.projected ?? b.cp.projected).minus(taken),
      last = left.minus(others);
    const neg = left.isNegative();
    return (
      <p className={`mt-2 text-xs ${neg ? "font-semibold text-danger" : "text-muted"}`} data-request-balance>
        Solde CP : {fmtDays(b.cp.total)}
        {b.cp.upcoming !== "0.00" && <> · {fmtDays(b.cp.projected)} après les CP déjà posés</>}
        {then && ` · environ ${fmtDays(then.projected)} ${debutDe(then.month, todayParis())}, congés posés déduits`}
        {` · ${fmtDays(left.toString())} si vous acceptez`}
        {neg && " (négatif)"}
        {!neg && last.isNegative() && (
          <span className="block font-semibold text-warning" data-request-others>
            Avec ses autres demandes en attente, il manquerait {fmtDays(last.abs().toString())}.
          </span>
        )}
      </p>
    );
  }
  if (kind === "recuperation" && b.rc.shown) {
    return (
      <p
        className={`mt-2 text-xs ${b.rc.balanceMin < 0 ? "font-semibold text-danger" : "text-muted"}`}
        data-request-balance
      >
        Solde repos compensateur : {fmtRestHours(b.rc.balanceMin)}
      </p>
    );
  }
  return null;
}

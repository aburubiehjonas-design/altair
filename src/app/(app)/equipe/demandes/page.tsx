import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { REQUEST_STATUS_LABEL, listAbsenceRequests } from "@/lib/services/employee-space";
import { listEstablishments } from "@/lib/services/structure";
import { absenceLabel } from "@/lib/team/planning";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, PageHeader } from "@/components/ui/primitives";
import { decideRequestAction, decideSwapAction } from "../space-actions";
import { leaveBalancesFor, type LeaveRow } from "@/lib/services/leave";
import { fmtDays, fmtRestHours, isNegative } from "@/lib/team/leave";
import { SWAP_STATUS_LABEL, listSwaps } from "@/lib/services/shift-swaps";

export const metadata: Metadata = { title: "Demandes d'absence et échanges" };
const day = (d: string) => d.split("-").reverse().join("/");
const period = (r: { startDate: string; endDate: string; part: string }) =>
  `${r.startDate === r.endDate ? `le ${day(r.startDate)}` : `du ${day(r.startDate)} au ${day(r.endDate)}`}${r.part === "matin" ? " (matin)" : r.part === "apres_midi" ? " (après-midi)" : ""}`;

export default async function AbsenceRequests() {
  const s = await requirePage("team.view");
  const ests = (await listEstablishments(s.ctx)).map((r) => r.e.id);
  const [{ pending, decided }, swaps] = await Promise.all([listAbsenceRequests(s.ctx, ests), listSwaps(s.ctx, ests)]);
  const canManage = hasPermission(s.ctx, "team.manage");
  const balances = await leaveBalancesFor(s.ctx, pending.map((p) => p.r.employeeId));
  return (
    <>
      <PageHeader eyebrow="ALTAIR Équipe" title="Demandes d'absence et échanges" description="Envoyées par les salariés depuis leur espace. Accepter une absence la pose au planning ; valider un échange de shift modifie le planning."
        actions={<div className="flex items-center gap-3"><Link href="/equipe/conges" className="text-sm text-muted hover:text-fg">Compteurs de congés</Link><Link href="/equipe" className="text-sm text-muted hover:text-fg">Retour à l&apos;équipe</Link></div>} />
      <section aria-labelledby="h-swaps" className="mb-8" data-swaps-manager>
        <h2 id="h-swaps" className="mb-3 font-semibold">Échanges de shift{swaps.pending.length ? ` à valider (${swaps.pending.length})` : ""}</h2>
        {!swaps.pending.length ? (
          <p className="text-sm text-muted">Aucun échange à valider.{swaps.waiting.length ? ` ${swaps.waiting.length} proposition(s) attendent encore la réponse d'un collègue.` : ""}</p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {swaps.pending.map((r) => (
              <Card key={r.id}>
                <CardTitle hint={`accepté par ${r.to}`}>{r.take ? `${r.from} ⇄ ${r.to}` : `${r.from} → ${r.to}`}</CardTitle>
                <p className="text-sm">{r.take ? <>Shift du <strong>{r.give}</strong> contre le shift du <strong>{r.take}</strong></> : <>Cession du shift du <strong>{r.give}</strong></>}</p>
                {r.message && <p className="mt-1 text-sm text-muted">« {r.message} »</p>}
                {canManage && (
                  <div className="mt-3 flex flex-wrap items-start gap-2">
                    <ActionForm action={decideSwapAction} hidden={{ id: r.id, decision: "accept" }} submit="Valider l'échange" className="space-y-1" />
                    <ActionForm action={decideSwapAction} hidden={{ id: r.id, decision: "refuse" }} submit="Refuser" className="flex flex-wrap items-start gap-2 space-y-0"
                      buttonClass="inline-flex h-9 items-center rounded-lg border border-border px-4 text-sm hover:border-danger hover:text-danger">
                      <label htmlFor={`swap-note-${r.id}`} className="sr-only">Motif du refus</label>
                      <Input id={`swap-note-${r.id}`} name="note" maxLength={500} placeholder="Motif du refus (facultatif)" className="h-9 w-56" />
                    </ActionForm>
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
        {swaps.decided.length > 0 && (
          <details className="mt-3 max-w-3xl text-sm">
            <summary className="cursor-pointer text-muted">Derniers échanges tranchés</summary>
            <ul className="mt-2 divide-y divide-border">{swaps.decided.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{r.from} → {r.to} · {r.give}{r.take ? ` contre ${r.take}` : ""}{r.decisionNote && <span className="block text-xs text-muted">{r.decisionNote}</span>}</span>
                <Badge tone={r.status === "acceptee" ? "success" : r.status === "refusee" ? "danger" : "neutral"}>{SWAP_STATUS_LABEL[r.status]}</Badge>
              </li>
            ))}</ul>
          </details>
        )}
      </section>
      <h2 className="mb-3 font-semibold">Demandes d&apos;absence</h2>
      {!pending.length ? <EmptyState title="Aucune demande en attente">Les nouvelles demandes apparaîtront ici et dans le menu Équipe.</EmptyState> : (
        <div className="grid gap-4 lg:grid-cols-2">
          {pending.map(({ r, firstName, lastName, team }) => (
            <Card key={r.id}>
              <CardTitle hint={`${team} · demandé le ${r.createdAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}`}>{firstName} {lastName}</CardTitle>
              <p className="text-sm"><strong>{absenceLabel(r.kind)}</strong> {period(r)}</p>
              {r.comment && <p className="mt-1 text-sm text-muted">« {r.comment} »</p>}
              <LeaveHint b={balances.get(r.employeeId)} kind={r.kind} />
              {canManage && (
                <div className="mt-3 flex flex-wrap items-start gap-2">
                  <ActionForm action={decideRequestAction} hidden={{ id: r.id, decision: "accept" }} submit="Accepter" className="space-y-1" />
                  <ActionForm action={decideRequestAction} hidden={{ id: r.id, decision: "refuse" }} submit="Refuser" className="flex flex-wrap items-start gap-2 space-y-0"
                    buttonClass="inline-flex h-9 items-center rounded-lg border border-border px-4 text-sm hover:border-danger hover:text-danger">
                    <label htmlFor={`note-${r.id}`} className="sr-only">Motif du refus</label>
                    <Input id={`note-${r.id}`} name="note" maxLength={500} placeholder="Motif du refus (facultatif)" className="h-9 w-56" />
                  </ActionForm>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      {decided.length > 0 && (
        <Card className="mt-6 max-w-3xl">
          <CardTitle>Dernières réponses</CardTitle>
          <ul className="divide-y divide-border">
            {decided.map(({ r, firstName, lastName }) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>{firstName} {lastName} · {absenceLabel(r.kind)} {period(r)}{r.decisionNote && <span className="block text-xs text-muted">{r.decisionNote}</span>}</span>
                <Badge tone={r.status === "acceptee" ? "success" : r.status === "refusee" ? "danger" : "neutral"}>{REQUEST_STATUS_LABEL[r.status]}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

/** Solde utile à la décision : CP (total et prévisionnel) pour un congé payé, repos compensateur pour une récupération. */
function LeaveHint({ b, kind }: { b: LeaveRow | undefined; kind: string }) {
  if (!b) return null;
  if (kind === "conge_paye" && b.cp.eligible) {
    const neg = isNegative(b.cp.projected);
    return <p className={`mt-2 text-xs ${neg ? "font-semibold text-danger" : "text-muted"}`} data-request-balance>Solde CP : {fmtDays(b.cp.total)}{b.cp.upcoming !== "0.00" && <> · {fmtDays(b.cp.projected)} après les CP déjà posés</>}{neg && " (négatif)"}</p>;
  }
  if (kind === "recuperation" && (b.rc.enabled || b.rc.adjustmentsMin || b.rc.takenMin)) {
    return <p className={`mt-2 text-xs ${b.rc.balanceMin < 0 ? "font-semibold text-danger" : "text-muted"}`} data-request-balance>Solde repos compensateur : {fmtRestHours(b.rc.balanceMin)}</p>;
  }
  return null;
}

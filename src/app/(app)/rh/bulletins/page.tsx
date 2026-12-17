import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listPayslipBatches, payslipMonthStatus, previousMonth } from "@/lib/services/team/payslip-batches";
import { monthLabel } from "@/lib/team/payslip-split";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, EmptyState, Input, Label, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { uploadPayslipBatchAction } from "./actions";

export const metadata: Metadata = { title: "RH · Bulletins de paie" };

const frDateTime = (d: Date) =>
  d
    .toLocaleString("fr-FR", {
      timeZone: "Europe/Paris",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
    .replace(" ", " à ");
const STATUS: Record<string, string> = { a_verifier: "À vérifier", distribue: "Distribué", annule: "Annulé" };

/**
 * RH › Bulletins de paie (v0.400) : le PDF du cabinet déposé une seule fois, découpé par salarié ; suivi du mois
 * (déposé, manquant, ouvert par le salarié). Réservé aux rôles qui voient les données sensibles.
 */
export default async function RhPayslipsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.sensitive");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis();
  const month = typeof sp.mois === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.mois) ? sp.mois : previousMonth(today);
  const [batches, status] = await Promise.all([
    listPayslipBatches(s.ctx, est.id),
    payslipMonthStatus(s.ctx, est.id, month),
  ]);
  const missing = status.filter((r) => !r.slips).length;
  const pending = batches.filter((b) => b.status === "a_verifier");
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="bulletins"
      title="Bulletins de paie"
      description="Un seul PDF du cabinet : chaque salarié reçoit le sien."
    >
      {pending.length > 0 && (
        <Card className="mb-4 border-wait-line-2 bg-wait-mist" data-pending-batches>
          <p className="text-sm font-semibold text-wait-ink-2">À vérifier</p>
          <ul className="mt-1 space-y-1 text-sm">
            {pending.map((b) => (
              <li key={b.id}>
                <Link className="font-semibold text-accent underline" href={`/rh/bulletins/${b.id}`}>
                  {b.fileName}
                </Link>{" "}
                · {monthLabel(b.period)} ·{" "}
                {b.pages.filter((p) => (!p.employeeId && p.reason !== "recap") || p.reason === "suite").length} page(s)
                à vérifier
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card data-payslip-upload>
          <CardTitle hint="PDF du cabinet, 5 Mo max.">Déposer les bulletins</CardTitle>
          <ActionForm
            action={uploadPayslipBatchAction}
            hidden={{ establishmentId: est.id }}
            submit="Déposer"
            pending="Distribution…"
          >
            <div>
              <Label htmlFor="b-file" required>
                PDF des bulletins
              </Label>
              <Input id="b-file" name="file" type="file" accept="application/pdf,.pdf" required />
            </div>
            <div>
              <Label htmlFor="b-period">Mois de paie</Label>
              <Input id="b-period" name="period" type="month" defaultValue="" className="w-48" />
              <p className="mt-1 text-xs text-muted">Facultatif, lu dans le PDF.</p>
            </div>
          </ActionForm>
        </Card>
        <Card data-payslip-month>
          <CardTitle
            hint={
              status.length
                ? missing
                  ? `${missing} bulletin${missing > 1 ? "s" : ""} manquant${missing > 1 ? "s" : ""}`
                  : "Tous les bulletins sont déposés"
                : undefined
            }
            action={
              <form action="/rh/bulletins" className="flex items-center gap-2 text-xs">
                <input type="hidden" name="e" value={est.id} />
                <Input name="mois" type="month" defaultValue={month} className="h-8 w-40" aria-label="Mois suivi" />
                <button
                  type="submit"
                  className="inline-flex h-8 items-center rounded-full border border-border px-3 font-semibold"
                >
                  Voir
                </button>
              </form>
            }
          >
            Suivi de {monthLabel(month)}
          </CardTitle>
          {!status.length ? (
            <p className="text-sm text-muted">Aucun salarié sous contrat ce mois-ci.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Salarié</th>
                    <th>Bulletin</th>
                    <th>Lu</th>
                  </tr>
                </thead>
                <tbody>
                  {status.map((r) => (
                    <tr key={r.employeeId} data-slip-row={r.name}>
                      <td>
                        <Link
                          href={`/equipe/${r.employeeId}?onglet=documents`}
                          className="font-semibold hover:underline"
                        >
                          {r.name}
                        </Link>
                      </td>
                      <td>
                        {r.slips ? (
                          <span className="font-semibold text-ok">
                            Déposé{r.depositedAt ? ` le ${frDateTime(r.depositedAt)}` : ""}
                            {r.slips > 1 ? ` (${r.slips} fichiers)` : ""}
                          </span>
                        ) : (
                          <span className="font-semibold text-ko">Manquant</span>
                        )}
                      </td>
                      <td className="text-muted">
                        {!r.slips
                          ? ""
                          : !r.hasAccount
                            ? "Sans appli"
                            : r.firstViewedAt
                              ? `Lu le ${frDateTime(r.firstViewedAt)}`
                              : "Non lu"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      <Card className="mt-4">
        <CardTitle>Derniers dépôts</CardTitle>
        {!batches.length ? (
          <p className="text-sm text-muted">Aucun dépôt pour l&apos;instant.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass} data-batches>
              <thead>
                <tr>
                  <th>Fichier</th>
                  <th>Mois</th>
                  <th className="!text-right">Pages</th>
                  <th>Statut</th>
                  <th>Déposé le</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <Link href={`/rh/bulletins/${b.id}`} className="font-semibold hover:underline">
                        {b.fileName}
                      </Link>
                    </td>
                    <td>{monthLabel(b.period)}</td>
                    <td className="num text-right">{b.pageCount}</td>
                    <td>
                      {STATUS[b.status] ?? b.status}
                      {b.status === "distribue"
                        ? ` · ${b.distributedCount} salarié${b.distributedCount > 1 ? "s" : ""}`
                        : ""}
                    </td>
                    <td className="num">{frDateTime(b.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </RhShell>
  );
}

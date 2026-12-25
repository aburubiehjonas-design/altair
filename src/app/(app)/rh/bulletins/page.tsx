import { PhoneTable } from "@/components/ui/phone-table";
import { deMois } from "@/lib/home/dates";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listPayslipBatches, payslipMonthStatus, previousMonth } from "@/lib/services/team/payslip-batches";
import { monthLabel, needsCheck } from "@/lib/team/payslip-split";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, EmptyState, Input, Label, fileInputClass, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { uploadPayslipBatchAction } from "./actions";
import { payslipControl } from "@/lib/services/team/payslip-check";
import { fmtCheck } from "@/lib/team/payslip-check";
import { cn } from "@/components/ui/cn";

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
// Contrôle des bulletins (v0.656) : résultat du rapprochement avec les variables envoyées.
const VERDICT = {
  a_verifier: { label: "À vérifier", cls: "bg-wait-soft-2 text-wait-ink" },
  illisible: { label: "Illisible (scan)", cls: "bg-surface-2 text-muted" },
  manquant: { label: "Bulletin manquant", cls: "bg-ko-softer text-ko" },
  sans_variables: { label: "Pas dans les variables", cls: "bg-navy-mist text-navy-2" },
  conforme: { label: "Conforme", cls: "bg-ok-soft text-ok" },
} as const;
const ITEM_STATUS = {
  ecart: "différent",
  absent: "non reconnu sur le bulletin",
  en_plus: "pas dans les variables",
  ok: "identique",
};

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
  const month =
    typeof sp.mois === "string" && /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(sp.mois) ? sp.mois : previousMonth(today);
  const [batches, status, control] = await Promise.all([
    listPayslipBatches(s.ctx, est.id),
    payslipMonthStatus(s.ctx, est.id, month),
    payslipControl(s.ctx, est.id, month),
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
                {pluriel(
                  b.pages.filter((p) => (!p.employeeId && p.reason !== "recap") || needsCheck(p.reason)).length,
                  "page",
                )}{" "}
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
              <Input
                id="b-file"
                name="file"
                type="file"
                accept="application/pdf,.pdf"
                required
                className={fileInputClass}
              />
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
            wrap
            hint={
              status.length
                ? missing
                  ? `${missing} bulletin${missing > 1 ? "s" : ""} manquant${missing > 1 ? "s" : ""}`
                  : "Tous les bulletins sont déposés"
                : undefined
            }
            action={
              <form action="/rh/bulletins" className="flex flex-wrap items-center gap-2 text-xs">
                <input type="hidden" name="e" value={est.id} />
                <Input
                  name="mois"
                  type="month"
                  defaultValue={month}
                  className="h-8 w-44 shrink-0"
                  aria-label="Mois suivi"
                />
                <SubmitOnChange />
                <button
                  type="submit"
                  className="inline-flex h-8 items-center rounded-full border border-border px-3 font-semibold"
                >
                  Voir
                </button>
              </form>
            }
          >
            Suivi {deMois(monthLabel(month))}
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
                            {r.slips > 1 && (
                              <span className="block text-xs font-normal text-muted">{r.slips} fichiers</span>
                            )}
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
      <Card className="mt-4" data-payslip-control>
        <CardTitle
          hint={
            control.sent
              ? `Comparés aux variables envoyées (version ${control.sent.version}) : ${control.counts.conforme} conforme${control.counts.conforme > 1 ? "s" : ""}, ${control.counts.aVerifier} à vérifier`
              : undefined
          }
        >
          Contrôle des bulletins {deMois(monthLabel(month))}
        </CardTitle>
        {!control.sent ? (
          <p className="text-sm text-muted">
            Variables {deMois(monthLabel(month))} pas encore envoyées à la comptable : rien à comparer.{" "}
            <Link className="font-semibold text-accent underline" href={`/rh/fin-de-mois?e=${est.id}&mois=${month}`}>
              Fin de mois
            </Link>
          </p>
        ) : !control.rows.length ? (
          <p className="text-sm text-muted">Aucun salarié dans les variables envoyées.</p>
        ) : (
          <>
            <div className="@container overflow-x-auto">
              <table className={cn(tableClass, "@max-lg:table-cartes")}>
                <thead>
                  <tr>
                    <th>Salarié</th>
                    <th>Résultat</th>
                    <th>Points contrôlés</th>
                  </tr>
                </thead>
                <tbody>
                  {control.rows.map((r) => (
                    <tr key={r.employeeId} data-control-row={r.name} data-verdict={r.verdict}>
                      <td>
                        <Link
                          href={`/equipe/${r.employeeId}?onglet=documents`}
                          className="font-semibold hover:underline"
                        >
                          {r.name}
                        </Link>
                      </td>
                      <td>
                        <span
                          className={cn(
                            "inline-flex rounded-full px-2 py-0.5 text-xs font-semibold",
                            VERDICT[r.verdict].cls,
                          )}
                        >
                          {VERDICT[r.verdict].label}
                        </span>
                      </td>
                      <td className="col-span-full text-sm">
                        {!r.items.length ? (
                          <span className="text-muted">
                            {r.verdict === "illisible"
                              ? "Aucun texte dans le PDF : à comparer à l'œil."
                              : r.verdict === "manquant"
                                ? "À déposer ci-dessus."
                                : "—"}
                          </span>
                        ) : (
                          <ul className="space-y-0.5">
                            {r.items.map((i) => (
                              <li
                                key={i.key}
                                className={i.status === "ok" ? "text-muted" : "font-semibold text-wait-ink"}
                              >
                                {i.status === "ok" ? "✓ " : ""}
                                {i.label} : envoyé {fmtCheck(i.sent, i.unit)}, bulletin {fmtCheck(i.read, i.unit)}
                                {i.status !== "ok" ? ` (${ITEM_STATUS[i.status]})` : ""}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted">
              Lu dans le texte des PDF : repas, transport, acompte, primes, heures sup. et complémentaires. ALTAIR ne
              corrige rien : un écart se règle avec la comptable.
            </p>
          </>
        )}
      </Card>
      <Card className="mt-4">
        <CardTitle>Derniers dépôts</CardTitle>
        {!batches.length ? (
          <p className="text-sm text-muted">Aucun dépôt pour l&apos;instant.</p>
        ) : (
          <div className="overflow-x-auto">
            <PhoneTable className={tableClass} data-batches>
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
            </PhoneTable>
          </div>
        )}
      </Card>
    </RhShell>
  );
}

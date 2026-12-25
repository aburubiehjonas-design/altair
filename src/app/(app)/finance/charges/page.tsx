import { PhoneFold } from "@/components/ui/phone-fold";
import { PhoneTable } from "@/components/ui/phone-table";
import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { seesLaborCost } from "@/lib/team/labor-cost-privacy";
import { hasPermission } from "@/lib/auth/permissions";
import { doubleCountFlags, listExpenses } from "@/lib/services/finance/expenses";
import { payrollOverlapFlags } from "@/lib/services/team/payroll-cost";
import {
  EXPENSE_CATEGORIES,
  Money,
  formatEUR,
  isPurchaseLikeCategory,
  recurrenceLabel,
  type DataStatus,
} from "@/lib/finance";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  PageHeader,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { StatusBadge } from "@/components/finance/figure";
import { ScopeFilter } from "@/components/shell/period-filter";
import { loadScope } from "../../scope-data";
import { ExpenseForm } from "./expense-form";
import { StopExpense } from "./stop-form";
import { todayParis } from "@/lib/web/scope";
import { deleteExpenseAction, doubleCountDecisionAction } from "./actions";

export const metadata: Metadata = { title: "Charges" };
const day = (d: string) => d.split("-").reverse().join("/");

export default async function ChargesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("expenses.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const [rows, flags, payrollFlags] = await Promise.all([
    listExpenses(s.ctx, scope.establishmentIds, scope.period),
    doubleCountFlags(s.ctx, scope.establishmentIds, scope.period),
    payrollOverlapFlags(s.ctx, scope.establishmentIds, scope.period),
  ]);
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  const canCreate = hasPermission(s.ctx, "expenses.create");
  const canDelete = hasPermission(s.ctx, "expenses.delete");
  const total = Money.sum(rows.map((r) => Money.of(r.amountHt)));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Charges d'exploitation"
        description="Notez ici vos charges en attendant de relier Pennylane. Elles comptent dans le résultat estimé, mais ce n'est pas de la comptabilité."
        actions={
          <ScopeFilter
            action="/finance/charges"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
          />
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      <div className="mb-4">
        <Alert tone="info" title="Achats alimentaires et boissons : saisissez les factures dans Achats">
          Elles sont déjà comptées dans le résultat estimé. Une charge de la même catégorie qui recoupe une facture de
          la période est exclue automatiquement du résultat estimé (elle reste enregistrée) tant que vous n&apos;avez
          pas confirmé qu&apos;il s&apos;agit d&apos;un autre achat.
        </Alert>
      </div>
      <div className="grid items-start gap-6 2xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Card>
          <CardTitle hint="TVA et TTC calculés par le moteur financier.">Nouvelle charge</CardTitle>
          {!scope.establishments.length ? (
            <EmptyState title="Aucun établissement accessible" />
          ) : canCreate ? (
            <PhoneFold label="Saisir une charge">
              <ExpenseForm
                establishments={scope.establishments}
                defaults={{
                  establishmentId: scope.selection === "all" ? scope.establishments[0]!.id : scope.selection,
                  periodStart: scope.period.from,
                  periodEnd: scope.period.to,
                }}
              />
            </PhoneFold>
          ) : (
            <Alert tone="info" title="Votre rôle ne permet pas de saisir des charges." />
          )}
        </Card>
        <Card>
          <CardTitle
            hint={`Charges dont la période chevauche la sélection (récurrentes : montant par échéance) — total HT non proratisé : ${formatEUR(total)}`}
          >
            Charges enregistrées
          </CardTitle>
          {!seesLaborCost(s.ctx) && (
            <p className="mb-3 text-sm text-muted">
              Les salaires et cotisations notés par quelqu&apos;un d&apos;autre ne sont montrés qu&apos;à la direction,
              à la paie et à la finance.
            </p>
          )}
          {rows.length === 0 ? (
            <EmptyState title="Aucune charge sur cette période">
              Les catégories sans charge sont signalées comme manquantes dans le résultat estimé.
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <PhoneTable className={tableClass} roomy>
                <thead>
                  <tr>
                    <th>Catégorie / libellé</th>
                    <th>Période</th>
                    <th className="text-right">HT</th>
                    <th className="text-right">TTC</th>
                    <th>Statut</th>
                    {canDelete && (
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="w-full min-w-56 [grid-column:1/-1]">
                        <p className="font-medium">{r.label}</p>
                        {(() => {
                          const po = payrollFlags.get(r.id);
                          if (po)
                            return (
                              <div
                                className="mt-1 text-xs"
                                data-payroll-overlap={
                                  po.replaced ? "replaced" : po.partial ? "partial" : po.excluded ? "excluded" : "kept"
                                }
                              >
                                <Badge tone={po.excluded ? "warning" : "info"}>
                                  {po.replaced
                                    ? "Remplace la masse salariale estimée"
                                    : po.partial
                                      ? "Exclue sur les semaines estimées, comptée pour le reste"
                                      : po.excluded
                                        ? "Exclue : masse salariale estimée retenue"
                                        : po.decision === "keep"
                                          ? "S'ajoute à la masse salariale estimée"
                                          : "Comptée : aucune masse salariale estimée injectée"}
                                </Badge>
                                <p className="mt-1 text-muted">{po.reason} Décision dans Finance › Résultat.</p>
                              </div>
                            );
                          if (r.category === "payroll")
                            return (
                              <p className="text-xs text-muted">
                                Salaires et cotisations : aucun jour de masse salariale estimée sur la période affichée,
                                comptée dans le résultat estimé.
                              </p>
                            );
                          const f = flags.get(r.id);
                          if (!f)
                            return isPurchaseLikeCategory(r.category) ? (
                              <p className="text-xs text-muted">
                                Aucune facture d&apos;achat de la même catégorie sur la période de la charge : comptée
                                dans le résultat estimé.
                              </p>
                            ) : null;
                          return (
                            <div className="mt-1 text-xs" data-double-count={f.excluded ? "excluded" : "kept"}>
                              {f.excluded ? (
                                <Badge tone="warning">
                                  Exclue du résultat (double comptage{" "}
                                  {f.confidence === "certain" ? "certain" : "probable"})
                                </Badge>
                              ) : (
                                <Badge tone="info">
                                  Conservée
                                  {r.doubleCountDecidedAt
                                    ? ` (décision du ${new Date(r.doubleCountDecidedAt).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })})`
                                    : ""}
                                </Badge>
                              )}
                              <p className="mt-1 text-muted">{f.reason}</p>
                              {canCreate && (
                                <form action={doubleCountDecisionAction} className="mt-1 flex flex-wrap gap-1">
                                  <FormPending />
                                  <input type="hidden" name="id" value={r.id} />
                                  {f.excluded && (
                                    <button name="decision" value="keep" className={buttonClass("secondary", "sm")}>
                                      Garder
                                    </button>
                                  )}
                                  {(!f.excluded || f.decision !== "exclude") && (
                                    <button name="decision" value="exclude" className={buttonClass("ghost", "sm")}>
                                      {f.excluded ? "Confirmer l'exclusion" : "Exclure"}
                                    </button>
                                  )}
                                </form>
                              )}
                            </div>
                          );
                        })()}
                        <p className="text-xs text-muted">
                          {EXPENSE_CATEGORIES.find((c) => c.code === r.category)?.label}
                          {r.supplier ? ` · ${r.supplier}` : ""}
                          {scope.selection === "all" ? ` · ${estName.get(r.establishmentId)}` : ""}
                        </p>
                      </td>
                      <td className="num whitespace-nowrap text-xs" data-recurrence={r.recurrence}>
                        {r.recurrence === "none" ? (
                          <>
                            {day(r.periodStart)}
                            <br />
                            {day(r.periodEnd)}
                          </>
                        ) : (
                          <>
                            {recurrenceLabel(r.recurrence)}
                            <br />
                            dès le {day(r.periodStart)}
                            <br />
                            {r.recurrenceUntil ? `jusqu'au ${day(r.recurrenceUntil)}` : "sans fin"}
                          </>
                        )}
                      </td>
                      <td className="num text-right">{formatEUR(Money.of(r.amountHt))}</td>
                      <td className="num text-right text-muted">{formatEUR(Money.of(r.amountTtc))}</td>
                      <td>
                        <StatusBadge status={r.dataStatus as DataStatus} />
                      </td>
                      {canDelete && (
                        <td className="[grid-column:1/-1]">
                          {r.recurrence !== "none" && (
                            <StopExpense
                              id={r.id}
                              start={r.periodStart}
                              until={r.recurrenceUntil}
                              today={todayParis()}
                            />
                          )}
                          <details>
                            <summary className={buttonClass("ghost", "sm")}>Supprimer</summary>
                            <form
                              action={deleteExpenseAction}
                              className="mt-1 w-64 max-w-full space-y-2 rounded-2xl border border-border bg-surface p-4"
                            >
                              <FormPending />
                              <input type="hidden" name="id" value={r.id} />
                              <label htmlFor={`reason-${r.id}`} className="block text-xs text-muted">
                                Motif (obligatoire, conservé dans l&apos;audit)
                              </label>
                              <Input
                                id={`reason-${r.id}`}
                                name="reason"
                                required
                                minLength={3}
                                className="h-8 text-xs"
                              />
                              <button className={buttonClass("danger", "sm") + " w-full"}>
                                Confirmer la suppression
                              </button>
                            </form>
                          </details>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </PhoneTable>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

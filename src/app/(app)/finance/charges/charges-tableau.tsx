import { StatusBadge } from "@/components/finance/figure";
import { FormPending } from "@/components/ui/form-pending";
import { PhoneTable } from "@/components/ui/phone-table";
import { Badge, Input, buttonClass, tableClass } from "@/components/ui/primitives";
import {
  EXPENSE_CATEGORIES,
  Money,
  formatEUR,
  isPurchaseLikeCategory,
  recurrenceLabel,
  type DataStatus,
} from "@/lib/finance";
import type { doubleCountFlags, listExpenses } from "@/lib/services/finance/expenses";
import type { payrollOverlapFlags } from "@/lib/services/team/payroll-cost";
import { todayParis } from "@/lib/web/scope";
import { deleteExpenseAction, doubleCountDecisionAction } from "./actions";
import { StopExpense } from "./stop-form";

type ExpenseRow = Awaited<ReturnType<typeof listExpenses>>[number];
type DoubleCounts = Awaited<ReturnType<typeof doubleCountFlags>>;
type PayrollOverlaps = Awaited<ReturnType<typeof payrollOverlapFlags>>;

const day = (d: string) => d.split("-").reverse().join("/");

/** Les charges de la période, une ligne chacune. `estName` : seulement quand plusieurs restaurants sont affichés. */
export function ExpensesTable({
  rows,
  flags,
  payrollFlags,
  estName,
  canCreate,
  canDelete,
}: {
  rows: ExpenseRow[];
  flags: DoubleCounts;
  payrollFlags: PayrollOverlaps;
  estName: Map<string, string> | null;
  canCreate: boolean;
  canDelete: boolean;
}) {
  return (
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
                <ExpenseCounting r={r} payroll={payrollFlags.get(r.id)} f={flags.get(r.id)} canCreate={canCreate} />
                <p className="text-xs text-muted">
                  {EXPENSE_CATEGORIES.find((c) => c.code === r.category)?.label}
                  {r.supplier ? ` · ${r.supplier}` : ""}
                  {estName ? ` · ${estName.get(r.establishmentId)}` : ""}
                </p>
              </td>
              <td className="num whitespace-nowrap text-xs" data-recurrence={r.recurrence}>
                <ExpensePeriod r={r} />
              </td>
              <td className="num text-right">{formatEUR(Money.of(r.amountHt))}</td>
              <td className="num text-right text-muted">{formatEUR(Money.of(r.amountTtc))}</td>
              <td>
                <StatusBadge status={r.dataStatus as DataStatus} />
              </td>
              {canDelete && (
                <td className="[grid-column:1/-1]">
                  <ExpenseActions r={r} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </PhoneTable>
    </div>
  );
}

/** Ce que la charge devient dans le résultat : comptée, exclue ou remplacée, et la décision possible. */
function ExpenseCounting({
  r,
  payroll,
  f,
  canCreate,
}: {
  r: ExpenseRow;
  payroll: ReturnType<PayrollOverlaps["get"]>;
  f: ReturnType<DoubleCounts["get"]>;
  canCreate: boolean;
}) {
  if (payroll)
    return (
      <div
        className="mt-1 text-xs"
        data-payroll-overlap={
          payroll.replaced ? "replaced" : payroll.partial ? "partial" : payroll.excluded ? "excluded" : "kept"
        }
      >
        <Badge tone={payroll.excluded ? "warning" : "info"}>
          {payroll.replaced
            ? "Remplace la masse salariale estimée"
            : payroll.partial
              ? "Exclue sur les semaines estimées, comptée pour le reste"
              : payroll.excluded
                ? "Exclue : masse salariale estimée retenue"
                : payroll.decision === "keep"
                  ? "S'ajoute à la masse salariale estimée"
                  : "Comptée : aucune masse salariale estimée injectée"}
        </Badge>
        <p className="mt-1 text-muted">{payroll.reason} Décision dans Finance › Résultat.</p>
      </div>
    );
  if (r.category === "payroll")
    return (
      <p className="text-xs text-muted">
        Salaires et cotisations : aucun jour de masse salariale estimée sur la période affichée, comptée dans le
        résultat estimé.
      </p>
    );
  if (!f)
    return isPurchaseLikeCategory(r.category) ? (
      <p className="text-xs text-muted">
        Aucune facture d&apos;achat de la même catégorie sur la période de la charge : comptée dans le résultat estimé.
      </p>
    ) : null;
  return (
    <div className="mt-1 text-xs" data-double-count={f.excluded ? "excluded" : "kept"}>
      {f.excluded ? (
        <Badge tone="warning">
          Exclue du résultat (double comptage {f.confidence === "certain" ? "certain" : "probable"})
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
}

function ExpensePeriod({ r }: { r: ExpenseRow }) {
  return r.recurrence === "none" ? (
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
  );
}

/** Arrêter une charge qui se répète, ou la supprimer avec un motif. */
function ExpenseActions({ r }: { r: ExpenseRow }) {
  return (
    <>
      {r.recurrence !== "none" && (
        <StopExpense id={r.id} start={r.periodStart} until={r.recurrenceUntil} today={todayParis()} />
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
          <Input id={`reason-${r.id}`} name="reason" required minLength={3} className="h-8 text-xs" />
          <button className={buttonClass("danger", "sm") + " w-full"}>Confirmer la suppression</button>
        </form>
      </details>
    </>
  );
}

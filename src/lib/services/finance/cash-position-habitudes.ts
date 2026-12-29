/** Trésorerie : sorties habituelles (salaires, cotisations, loyer, achats) reconnues dans le passé (C19-001). */

import { pluriel } from "@/lib/format/pluriel";
import { canReadResult, hasPermission } from "@/lib/auth/permissions";
import { Money, prorataFactor } from "@/lib/finance";
import { addMonths, bankCategoryLabel, type BankCategory } from "@/lib/bank/rules";
import {
  ESSENTIAL_CATEGORIES,
  habitualOutflows,
  plannedOver,
  upcomingPurchases,
  type HabitualFlow,
  type PastTx,
} from "@/lib/bank/habitual";
import { type plannedFlows } from "@/lib/bank/planned";
import { addDays } from "@/lib/reservations/rules";
import { listPlanItems, statementHistory } from "@/lib/services/finance/bank-tresorerie";
import { expenseInputs } from "@/lib/services/finance/expenses";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import {
  TX_HISTORY_DAYS,
  type CashScope,
  type CashTx,
  type DueItem,
} from "@/lib/services/finance/cash-position-commun";

/** Opérations de la banque lues : Pennylane ou, sans transaction Pennylane, les relevés importés (mêmes habitudes). */
export async function bankPast({ ctx, establishmentId, today, dbx }: CashScope, history: readonly CashTx[]) {
  const past: PastTx[] = history.map((t) => ({
    date: t.date,
    amount: t.amount,
    category: t.category,
    invoiced: t.match?.kind === "invoice",
  }));
  const fromStatements = !past.length;
  if (fromStatements)
    past.push(...(await statementHistory(ctx, establishmentId, addDays(today, -TX_HISTORY_DAYS), today, dbx)));
  return { past, fromStatements };
}
export type BankPast = Awaited<ReturnType<typeof bankPast>>;

/** Loyer HT saisi dans les charges, mois par mois, sur six mois à partir de `from`. */
async function typedRent(ctx: CashScope["ctx"], establishmentId: string, from: string, dbx: CashScope["dbx"]) {
  const lastDay = (m: string) => addDays(addMonths(m, 1, 1), -1);
  const rents = hasPermission(ctx, "expenses.view")
    ? (await expenseInputs(ctx, [establishmentId], { from, to: lastDay(addMonths(from, 5, 1)) }, dbx)).filter(
        (e) => e.category === "rent",
      )
    : [];
  return (month: string) =>
    Money.sum(
      rents.map((e) =>
        Money.of(
          prorataFactor({ from: e.periodStart, to: e.periodEnd }, { from: month, to: lastDay(month) }).times(
            e.amountHt,
          ),
        ),
      ),
    );
}

/** Ajoute les sorties habituelles à l'échéancier `due` et rend celles qui manquent. */
export async function addHabitualOutflows(
  { ctx, establishmentId, today, end, dbx }: CashScope,
  { past, fromStatements }: BankPast,
  planItems: Awaited<ReturnType<typeof listPlanItems>>,
  flowsDue: ReturnType<typeof plannedFlows>,
  due: DueItem[],
) {
  const habitualWarnings: string[] = [];
  let missingOutflows: string[] = [];
  const planned = plannedOver(planItems, today, end, flowsDue.unreadFrom);
  const known = habitualOutflows(past, today, end, planned.replaced);
  const habitual = planned.keep(known);
  const purchases = upcomingPurchases(
    past,
    [
      ...due.filter((d) => d.kind === "fournisseur" && !d.overdue),
      ...flowsDue.flows
        .filter((f) => !f.late && f.item.category === "fournisseurs" && Money.of(f.item.amount).isNegative())
        .map((f) => ({ date: f.date, amount: f.item.amount })),
    ].map((d) => ({ date: d.date, amount: Money.of(d.amount).negate().toFixed() })),
    today,
    end,
  );
  for (const f of [...habitual, ...(purchases?.flows ?? [])])
    due.push({
      date: f.date,
      amount: f.amount,
      label: f.label,
      kind: "habituel",
      overdue: false,
      source: fromStatements ? "D'après les relevés importés" : "D'après les transactions Pennylane",
      estimated: true,
      ref: null,
    });
  const seen = new Set<string>([...planned.replaced, ...known.map((f) => f.category)]);
  // Une sortie reconnue dont l'échéance tombe après la période, ou déjà réglée ce mois-ci, n'est pas « absente ».
  for (const f of habitualOutflows(past, today, addDays(today, 100), planned.replaced)) seen.add(f.category);
  const needPay = !seen.has("salaires") && !seen.has("charges_sociales");
  // Loyer : seulement sans achats lus dans la banque (un loyer payé sur facture y est déjà compté avec les fournisseurs).
  const needRent = !seen.has("loyer") && !purchases;
  if ((needPay || needRent) && canReadResult(ctx)) {
    // Secours sans historique bancaire : salaires, cotisations et loyer du dernier mois complet, saisis ou lus dans les charges.
    const month = addMonths(`${today.slice(0, 7)}-01`, -1, 1);
    const books = await getOperatingResult(
      ctx,
      [establishmentId],
      { from: month, to: addDays(addMonths(month, 1, 1), -1) },
      dbx,
    );
    const fallback: HabitualFlow[] = [];
    const add = (category: BankCategory, date: string, amount: Money, label: string) =>
      fallback.push({ date, amount: amount.round().negate().toFixed(), category, label });
    const payroll = Money.of(books.payrollChargesHt.value ?? "0");
    if (needPay && payroll.compare(Money.zero()) > 0) {
      for (let k = 1; k <= 4; k++) {
        const date = addDays(addMonths(month, k + 1, 1), -1);
        if (date > end) break;
        add("salaires", date, payroll, "Salaires et cotisations (dernier mois complet)");
      }
      seen.add("salaires").add("charges_sociales");
    }
    const rent = Money.of(books.chargesByCategory.find((c) => c.category === "rent")?.amountHt ?? "0");
    if (needRent && rent.compare(Money.zero()) > 0) {
      // Payé en début de mois ; une facture du bailleur déjà à l'échéancier ce mois-là (HT à TTC) n'est pas doublée.
      const invoiced = (m: string) =>
        due.some((d) => {
          const v = Money.of(d.amount).negate();
          return (
            d.kind === "fournisseur" &&
            d.date.slice(0, 7) === m.slice(0, 7) &&
            v.compare(rent.round()) >= 0 &&
            v.compare(rent.mul("1.2").round()) <= 0
          );
        });
      // Loyer révisé déjà saisi dans les charges : les mois à venir suivent le nouveau montant (C19-516).
      const typed = await typedRent(ctx, establishmentId, month, dbx);
      const fromTyped = typed(month).round().compare(rent.round()) === 0;
      for (let k = 2; k <= 5; k++) {
        const date = addMonths(month, k, 1);
        if (date > end) break;
        if (invoiced(date)) continue;
        const next = fromTyped ? typed(date).round() : Money.zero();
        if (next.isZero() || next.compare(rent.round()) === 0)
          add("loyer", date, rent, "Loyer HT (dernier mois complet)");
        else add("loyer", date, next, "Loyer HT (charge saisie)");
      }
      seen.add("loyer");
    }
    for (const f of planned.keep(fallback))
      due.push({
        date: f.date,
        amount: f.amount,
        label: f.label,
        kind: "habituel",
        overdue: false,
        source: "Charges de la période (Mon argent)",
        estimated: true,
        ref: null,
      });
  }
  missingOutflows = ESSENTIAL_CATEGORIES.filter((c) => !seen.has(c) && !planned.categories.has(c)).map((c) =>
    bankCategoryLabel(c),
  );
  if (missingOutflows.length)
    habitualWarnings.push(
      `Solde prévu trop optimiste : ces sorties ne sont ni reconnues dans la banque ni saisies dans Flux prévus : ${missingOutflows.join(", ")}.`,
    );
  const unknown = past.filter((t) => t.date >= addDays(today, -30) && !t.category && Money.of(t.amount).isNegative());
  if (unknown.length)
    habitualWarnings.push(
      `${pluriel(unknown.length, "sortie non classée", "sorties non classées")} sur 30 jours (${Money.sum(
        unknown.map((t) => Money.of(t.amount).negate()),
      )
        .toFixed()
        .replace(".", ",")} €) : non prolongées dans la prévision.`,
    );
  const far = addDays(today, 230);
  const planNotes = [...planned.notes, ...planned.smaller(habitualOutflows(past, today, far, new Set()), far)];
  return { habitualWarnings: [...planNotes, ...habitualWarnings], missingOutflows, planNotes };
}

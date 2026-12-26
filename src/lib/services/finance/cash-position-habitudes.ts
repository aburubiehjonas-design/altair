/** Trésorerie : sorties habituelles (salaires, cotisations, loyer, achats) reconnues dans le passé (C19-001). */

import { pluriel } from "@/lib/format/pluriel";
import { hasPermission } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { addMonths, bankCategoryLabel, occurrences } from "@/lib/bank/rules";
import { classifyTransaction } from "@/lib/bank/cash-rules";
import { ESSENTIAL_CATEGORIES, habitualOutflows, upcomingPurchases, type PastTx } from "@/lib/bank/habitual";
import { addDays } from "@/lib/reservations/rules";
import { listRules } from "@/lib/services/finance/bank";
import { listPlanItems, statementHistory } from "@/lib/services/finance/bank-tresorerie";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import {
  TX_HISTORY_DAYS,
  type Rec,
  txCategories,
  type CashScope,
  type CashTx,
  type DueItem,
} from "@/lib/services/finance/cash-position-commun";

/** Ajoute les sorties habituelles à l'échéancier `due` et rend celles qui manquent. */
export async function addHabitualOutflows(
  { ctx, establishmentId, today, end, dbx }: CashScope,
  { txs, plTx, rules }: { txs: CashTx[]; plTx: Rec[]; rules: Awaited<ReturnType<typeof listRules>> },
  planItems: Awaited<ReturnType<typeof listPlanItems>>,
  due: DueItem[],
) {
  const habitualWarnings: string[] = [];
  let missingOutflows: string[] = [];
  const invoicedIds = new Set(txs.filter((t) => t.match?.kind === "invoice").map((t) => t.id));
  const categoryOf = new Map(txs.map((t) => [t.id, t.category]));
  const past: PastTx[] = plTx
    .filter((r) => r.date && r.amount && r.date >= addDays(today, -TX_HISTORY_DAYS))
    .map((r) => ({
      date: r.date!,
      amount: r.amount!,
      category: categoryOf.has(r.externalId)
        ? categoryOf.get(r.externalId)!
        : classifyTransaction({ label: r.label, amount: r.amount!, categories: txCategories(r) }, rules).category,
      invoiced: invoicedIds.has(r.externalId),
    }));
  // Sans transaction Pennylane, les relevés importés donnent les mêmes habitudes (salaires, loyer, achats).
  const fromStatements = !past.length;
  if (fromStatements)
    past.push(...(await statementHistory(ctx, establishmentId, addDays(today, -TX_HISTORY_DAYS), today, dbx)));
  const planned = new Set(
    planItems
      .filter((p) => Money.of(p.amount).isNegative() && p.category && occurrences(p, today, end).length)
      .map((p) => p.category!),
  );
  const habitual = habitualOutflows(past, today, end, planned);
  const purchases = upcomingPurchases(
    past,
    [
      ...due.filter((d) => d.kind === "fournisseur" && !d.overdue),
      ...planItems
        .filter((p) => p.category === "fournisseurs" && Money.of(p.amount).isNegative())
        .flatMap((p) => occurrences(p, today, end).map((date) => ({ date, amount: p.amount }))),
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
      source: fromStatements ? "Moyenne des relevés importés" : "Moyenne des transactions Pennylane",
      estimated: true,
      ref: null,
    });
  const seen = new Set<string>([...planned, ...habitual.map((f) => f.category)]);
  // Une sortie reconnue dont l'échéance tombe après la période, ou déjà réglée ce mois-ci, n'est pas « absente ».
  for (const f of habitualOutflows(past, today, addDays(today, 100), planned)) seen.add(f.category);
  const needPay = !seen.has("salaires") && !seen.has("charges_sociales");
  // Loyer : seulement sans achats lus dans la banque (un loyer payé sur facture y est déjà compté avec les fournisseurs).
  const needRent = !seen.has("loyer") && !purchases;
  if ((needPay || needRent) && hasPermission(ctx, "finance.view")) {
    // Secours sans historique bancaire : salaires, cotisations et loyer du dernier mois complet, saisis ou lus dans les charges.
    const month = addMonths(`${today.slice(0, 7)}-01`, -1, 1);
    const books = await getOperatingResult(
      ctx,
      [establishmentId],
      { from: month, to: addDays(addMonths(month, 1, 1), -1) },
      dbx,
    );
    const add = (date: string, amount: Money, label: string) =>
      due.push({
        date,
        amount: amount.round().negate().toFixed(),
        label,
        kind: "habituel",
        overdue: false,
        source: "Charges de la période (Mon argent)",
        estimated: true,
        ref: null,
      });
    const payroll = Money.of(books.payrollChargesHt.value ?? "0");
    if (needPay && payroll.compare(Money.zero()) > 0) {
      for (let k = 1; k <= 4; k++) {
        const date = addDays(addMonths(month, k + 1, 1), -1);
        if (date > end) break;
        add(date, payroll, "Salaires et cotisations (dernier mois complet)");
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
      for (let k = 2; k <= 5; k++) {
        const date = addMonths(month, k, 1);
        if (date > end) break;
        if (!invoiced(date)) add(date, rent, "Loyer HT (dernier mois complet)");
      }
      seen.add("loyer");
    }
  }
  missingOutflows = ESSENTIAL_CATEGORIES.filter((c) => !seen.has(c)).map((c) => bankCategoryLabel(c));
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
  return { habitualWarnings, missingOutflows };
}

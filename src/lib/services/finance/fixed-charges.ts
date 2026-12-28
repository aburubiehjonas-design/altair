/**
 * Charges fixes du mois (v0.568) : résultat estimé du mois (CA de caisse, charges, résultat) et, poste par poste, d'où
 * viennent les charges fixes : factures Pennylane rangées automatiquement (bail, énergie, eau…) ou saisie de secours.
 * Lecture seule ; la saisie passe par `createExpense` (charges récurrentes). Rien n'est jamais écrit dans Pennylane.
 */
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, canSeePayByPerson, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { loadOperatingInputs } from "@/lib/services/steering/reporting-entrees";
import { operatingResultFromInputs } from "@/lib/services/steering/reporting-resultat";
import { listExpenses } from "@/lib/services/finance/expenses";
import { pennylaneChargeLines, replacedByPennylane } from "@/lib/pennylane/categories";
import {
  EXPENSE_CATEGORIES,
  FIXED_CATEGORIES,
  Money,
  isFixedCategory,
  type ExpenseCategory,
  type Period,
} from "@/lib/finance";
import { pennylaneAnswers } from "@/lib/services/finance/pennylane-commun";

export interface FixedChargeRow {
  category: ExpenseCategory;
  label: string;
  /** Montant HT compté dans le résultat du mois (prorata), null si aucune charge de ce poste. */
  amountHt: string | null;
  /** Factures Pennylane du poste qui touchent le mois (part mensuelle). */
  pennylane: { id: string; label: string; supplier: string | null; amountHt: string }[];
  /** Au moins une saisie à la main de ce poste compte dans le montant (non remplacée par Pennylane). */
  manual: boolean;
}

export async function fixedChargesOfMonth(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  /** Les saisies sont listées jusqu'à cette date : celle d'aujourd'hui se voit tout de suite. */
  opts: { listTo?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const inputs = await loadOperatingInputs(ctx, establishmentIds, period, dbx);
  const result = operatingResultFromInputs(inputs, period, establishmentIds, canSeePayByPerson(ctx));
  const ests = new Set(establishmentIds);
  const penny = pennylaneChargeLines({
    invoices: inputs.pennylane.invoices.filter((x) => ests.has(x.establishmentId)),
    mapping: inputs.pennylane.mapping,
    altairPurchases: inputs.pennylane.altairDocs.filter((d) => ests.has(d.establishmentId)),
    spreads: inputs.pennylane.spreads,
    decisions: inputs.pennylane.decisions,
  });
  // C19-089 : la pièce d'un bien du registre des immobilisations n'est pas une charge du mois (sa dotation l'est).
  const assetRecords = new Set(
    inputs.assets.filter((a) => ests.has(a.establishmentId)).map((a) => a.pennylaneRecordId),
  );
  const pennyLines = penny.lines.filter(
    (l) =>
      !assetRecords.has(l.recordId) &&
      isFixedCategory(l.category) &&
      l.periodStart <= period.to &&
      l.periodEnd >= period.from,
  );
  // Une saisie n'est remplacée que par une facture du même restaurant : même règle que le résultat (FIN-PENNY-002, C12-144).
  const typed = replacedByPennylane(
    inputs.expenses.filter((x) => ests.has(x.establishmentId) && isFixedCategory(x.category)),
    pennyLines,
  );
  const counted = new Set(typed.kept.map((x) => x.id));
  const countedCategories = new Set<string>(typed.kept.map((x) => x.category));
  const byCat = new Map(result.chargesByCategory.map((c) => [c.category, c.amountHt] as const));
  const rows: FixedChargeRow[] = FIXED_CATEGORIES.map((category) => ({
    category,
    label: EXPENSE_CATEGORIES.find((c) => c.code === category)!.label,
    amountHt: byCat.get(category) ?? null,
    pennylane: pennyLines
      .filter((l) => l.category === category)
      .map((l) => ({ id: l.id, label: l.label, supplier: l.supplier, amountHt: l.amountHt })),
    manual: countedCategories.has(category),
  }));
  const fixed = rows.filter((r) => r.amountHt !== null);
  const fixedTotalHt = fixed.length ? Money.sum(fixed.map((r) => Money.of(r.amountHt!))).toFixed() : null;
  const manual = hasPermission(ctx, "expenses.view")
    ? (await listExpenses(ctx, establishmentIds, { ...period, to: opts.listTo ?? period.to }, dbx)).filter((e) =>
        isFixedCategory(e.category),
      )
    : [];
  return {
    result,
    rows,
    fixedTotalHt,
    manual,
    /** Saisies dont aucune échéance du mois ne compte : une facture Pennylane du même restaurant les remplace. */
    replacedManualIds: [...new Set(typed.replaced.map((x) => x.id))].filter((id) => !counted.has(id)),
    pennylaneConnected: hasPermission(ctx, "bank.view") ? await pennylaneAnswers(ctx, dbx) : null,
  };
}

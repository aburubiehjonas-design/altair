import type { Metadata } from "next";
import { ScopeFilter } from "@/components/shell/period-filter";
import { PhoneFold } from "@/components/ui/phone-fold";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { hasPermission } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { Money, formatEUR } from "@/lib/finance";
import { doubleCountFlags, listExpenses } from "@/lib/services/finance/expenses";
import { payrollOverlapFlags } from "@/lib/services/team/payroll-cost";
import { seesLaborCost } from "@/lib/team/labor-cost-privacy";
import { loadScope } from "../../scope-data";
import { ExpensesTable } from "./charges-tableau";
import { ExpenseForm } from "./expense-form";

export const metadata: Metadata = { title: "Charges" };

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
            <ExpensesTable
              rows={rows}
              flags={flags}
              payrollFlags={payrollFlags}
              estName={scope.selection === "all" ? estName : null}
              canCreate={canCreate}
              canDelete={canDelete}
            />
          )}
        </Card>
      </div>
    </>
  );
}

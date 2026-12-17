import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getPayrollParameters } from "@/lib/services/team/payroll-cost";
import { getPayrollTracking, PayrollTrackingError } from "@/lib/services/team/payroll-tracking";
import { listPayrollBonuses } from "@/lib/services/team/payroll-bonuses";
import { listEmployees } from "@/lib/services/team/team";
import { Alert, Input, PageHeader, Select } from "@/components/ui/primitives";
import { PayrollTrackingView } from "@/components/finance/payroll-tracking-view";
import { PayrollSettings } from "@/components/finance/payroll-settings";
import { todayParis } from "@/lib/web/scope";
import { payrollPeriod } from "@/lib/web/payroll-period";
import { loadScope } from "../../scope-data";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Masse salariale" };

export default async function PayrollSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? null;
  const canEdit = hasPermission(s.ctx, "budget.manage");
  const today = todayParis();
  const sp = await searchParams;
  const { period, presets } = payrollPeriod(sp, today);
  const canBonus = hasPermission(s.ctx.role, "team.sensitive") && hasPermission(s.ctx.role, "team.view");
  const [versions, tr, bonuses, people] = est
    ? await Promise.all([
        getPayrollParameters(s.ctx, est.id),
        getPayrollTracking(s.ctx, est.id, period, today).catch((e: unknown) => {
          if (e instanceof PayrollTrackingError) return e.message;
          throw e;
        }),
        // Lecture en échec : « Donnée manquante », jamais « aucune prime » (TEC-008).
        canBonus
          ? listPayrollBonuses(s.ctx, est.id, period).catch((e: unknown) => {
              console.error("[masse salariale] primes illisibles", e);
              return null;
            })
          : Promise.resolve([]),
        canBonus ? listEmployees(s.ctx, [est.id]) : Promise.resolve([]),
      ])
    : ([[], null, [], []] as const);
  const t = typeof tr === "string" ? null : tr;

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Masse salariale"
        description="Prévu (planning) et réel (heures validées, sinon pointées) × taux horaire brut du contrat × (1 + coefficient de charges patronales), comparés au chiffre d'affaires importé. Estimation de gestion : elle ne remplace ni les bulletins de paie (cabinet de paie ou expert-comptable) ni la comptabilité Pennylane."
        actions={
          <form
            method="get"
            action="/finance/masse-salariale"
            className="flex flex-wrap items-end gap-2"
            aria-label="Choisir l'établissement et la période"
          >
            <div>
              <label htmlFor="ms-e" className="mb-1 block text-xs text-muted">
                Établissement
              </label>
              <Select id="ms-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-meta">
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="ms-du" className="mb-1 block text-xs text-muted">
                Du
              </label>
              <Input id="ms-du" name="from" type="date" defaultValue={period.from} className="h-9 text-meta" />
            </div>
            <div>
              <label htmlFor="ms-au" className="mb-1 block text-xs text-muted">
                Au
              </label>
              <Input id="ms-au" name="to" type="date" defaultValue={period.to} className="h-9 text-meta" />
            </div>
            <SubmitOnChange />
            <button
              type="submit"
              className="h-9 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm"
            >
              Afficher
            </button>
          </form>
        }
      />
      {!est ? (
        <Alert tone="info" title="Aucun établissement accessible." />
      ) : (
        <>
          <nav aria-label="Périodes rapides" className="mb-4 flex flex-wrap gap-2 text-xs">
            {presets.map((x) => (
              <Link
                key={x.key}
                href={`/finance/masse-salariale?e=${est.id}&p=${x.key}`}
                className={`rounded-full border px-3 py-1 ${x.from === period.from && x.to === period.to ? "border-accent text-accent" : "border-border hover:border-accent"}`}
              >
                {x.label}
              </Link>
            ))}
          </nav>
          {typeof tr === "string" && <Alert tone="warning" title={tr} />}
          {t && <PayrollTrackingView t={t} est={est.id} period={period} today={today} />}

          <PayrollSettings
            est={est}
            versions={versions}
            bonuses={bonuses}
            people={people}
            canEdit={canEdit}
            canBonus={canBonus}
            period={period}
            today={today}
          />
        </>
      )}
    </>
  );
}

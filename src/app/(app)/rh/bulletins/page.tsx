import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { listPayslipBatches, payslipMonthStatus, previousMonth } from "@/lib/services/team/payslip-batches";
import { todayParis } from "@/lib/web/scope";
import { EmptyState } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { payslipControl } from "@/lib/services/team/payslip-check";
import { AVerifier, Controle, Deposer, DerniersDepots, SuiviDuMois } from "./parties";

export const metadata: Metadata = { title: "RH · Bulletins de paie" };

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
      {pending.length > 0 && <AVerifier lots={pending} />}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Deposer est={est.id} />
        <SuiviDuMois est={est.id} month={month} status={status} />
      </div>
      <Controle est={est.id} month={month} control={control} />
      <DerniersDepots batches={batches} />
    </RhShell>
  );
}

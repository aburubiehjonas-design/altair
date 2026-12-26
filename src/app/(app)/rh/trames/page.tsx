import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { EmptyState } from "@/components/ui/primitives";
import { ContractTramesCard } from "@/components/team/contract-trames-card";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";

export const metadata: Metadata = { title: "RH · Trames de contrat" };

/**
 * RH › Trames de contrat (v0.663, demande de Jonas du 20/12 « dans RH remettre la partie trames ») : chaque établissement
 * dépose ses propres trames de CDI. Même bloc que dans Réglages › Mes restaurants › Employeur, rien n'est partagé.
 */
export default async function RhTramesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="trames"
      title="Trames de contrat"
      description="Vos CDI Word, un par poste : ALTAIR les remplit pour chaque nouveau salarié de cet établissement."
    >
      <ContractTramesCard ctx={s.ctx} establishmentId={est.id} className="max-w-3xl xl:max-w-none" wide />
    </RhShell>
  );
}

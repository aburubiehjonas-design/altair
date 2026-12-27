import { LienIci, RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { LeaveError, leaveDetail } from "@/lib/services/team/leave";
import { sickReturnsTold } from "@/lib/services/team/sick-return";
import { LEAVE_UNITS } from "@/lib/team/leave";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { AbsencesComptees, ReposCompensateur } from "./absences-et-repos";
import { CompteursCp } from "./compteurs-cp";
import { fr, type Detail } from "./conges-commun";
import { FeriesDus, TravailDeNuit } from "./feries-et-nuit";
import { Reprises } from "./reprises";

export const metadata: Metadata = { title: "Détail des congés" };

export default async function LeaveDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("team.view");
  const { id } = await params;
  let d: Detail;
  try {
    d = await leaveDetail(s.ctx, id);
  } catch (e) {
    if (e instanceof LeaveError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  const { row, leaves, adjustments, today } = d;
  const { cp, rc } = row;
  const canManage = hasPermission(s.ctx, "team.manage");
  const unit = LEAVE_UNITS.find((u) => u.code === cp.unit)!;
  const told = row.sickReturn ? (await sickReturnsTold(s.ctx, [row.employee.id])).get(row.employee.id) : undefined;
  const toldOn = told && told.returnOn === row.sickReturn?.returnOn ? told.on : null;
  return (
    <>
      <RestaurantFiche id={row.employee.establishmentId} />
      <PageHeader
        eyebrow="RH & Planning"
        title={row.employee.name}
        meta={`${row.employee.establishment} · ${row.employee.team} · compteurs au ${fr(today)} en ${unit.label.toLowerCase()} : ${unit.hint}.`}
        actions={
          <LienIci href="/equipe/conges" className="inline-flex min-h-11 items-center text-sm text-muted hover:text-fg">
            Retour aux compteurs
          </LienIci>
        }
      />
      {!cp.eligible ? (
        <Alert tone="info" title="Pas d'acquisition de congés payés dans ALTAIR">
          {row.contractKind === "extra"
            ? "Contrat d'extra : l'indemnité de congés payés (10 %) est en principe versée avec chaque contrat."
            : "Aucun contrat ouvrant droit aux congés n'est enregistré sur la fiche."}
        </Alert>
      ) : (
        <CompteursCp row={row} toldOn={toldOn} canManage={canManage} />
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <AbsencesComptees leaves={leaves.filter((a) => a.counted)} unit={cp.unit} today={today} />
        <ReposCompensateur rc={rc} />
        <FeriesDus holidays={d.holidays} today={today} />
        <TravailDeNuit night={d.night} />
      </div>

      <Reprises
        employeeId={row.employee.id}
        adjustments={adjustments}
        eligible={cp.eligible}
        unitLabel={unit.label}
        today={today}
        canManage={canManage}
      />
    </>
  );
}

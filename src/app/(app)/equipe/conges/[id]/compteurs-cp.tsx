/** Détail des congés : soldes de congés payés et ce qui reste à vérifier. */
import { fmtDays, isNegative } from "@/lib/team/leave";
import { pluriel } from "@/lib/format/pluriel";
import { Alert } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { fr, type Detail } from "./conges-commun";
import { PeriodeAcquisition } from "./periode-acquisition";
import { RetourArret } from "./retour-arret";

function Stat({ label, v, hint }: { label: string; v: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface-2/60 p-3 sm:p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p
        className={cn(
          "num mt-1.5 text-h3 font-bold leading-none tracking-[-0.03em] text-fg",
          isNegative(v) && "text-danger",
        )}
      >
        {fmtDays(v)}
      </p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}
export function CompteursCp({
  row,
  toldOn,
  canManage,
}: {
  row: Detail["row"];
  toldOn: string | null;
  canManage: boolean;
}) {
  const { cp } = row;
  const periods = [...cp.periods].reverse();
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-2 min-[23rem]:grid-cols-3 sm:gap-3 lg:grid-cols-6" data-leave-detail>
        <Stat label="Acquis N-1" v={cp.acquiredPrev} />
        <Stat label="Pris N-1" v={cp.takenPrev} />
        <Stat label="Solde N-1" v={cp.balancePrev} />
        <Stat
          label="Acquis N"
          v={cp.acquiredCur}
          hint={cp.countedThrough ? `jusqu'au ${fr(cp.countedThrough)}` : undefined}
        />
        <Stat label="Pris N" v={cp.takenCur} />
        <Stat label="Solde N" v={cp.balanceCur} />
      </div>
      <div className="grid grid-cols-2 gap-2 min-[23rem]:grid-cols-3 sm:gap-3">
        <Stat label="Solde total" v={cp.total} />
        <Stat label="CP posés à venir" v={cp.upcoming} />
        <Stat label="Solde prévisionnel" v={cp.projected} hint="après les CP déjà posés" />
      </div>
      {isNegative(cp.total) && (
        <Alert tone="danger" title="Solde négatif">
          Plus de jours pris que de jours acquis : à régulariser avec le cabinet de paie (congés par anticipation ou
          retenue).
        </Alert>
      )}

      {cp.toConfirm && (
        <Alert tone="warning" title="Solde N-1 à confirmer">
          {fmtDays(cp.balancePrev)} de reliquat, soit plus d&apos;une année de droits : les congés pris avant
          l&apos;arrivée dans ALTAIR manquent sans doute.{" "}
          {canManage && (
            <a href="#solde-bulletin" className="font-semibold underline">
              Reprendre les soldes du dernier bulletin
            </a>
          )}
        </Alert>
      )}
      {cp.settledOn && (
        <Alert tone="info" title="Compteurs repartis de zéro à la réembauche">
          Le contrat précédent s&apos;est terminé le {fr(cp.settledOn)} : ses congés non pris sont en principe payés
          avec le solde de tout compte. S&apos;ils ont été conservés, ajoutez-les plus bas comme reprise.
        </Alert>
      )}

      {row.splitLeave && (
        <div id="fractionnement" className="scroll-mt-24">
          <Alert
            tone="info"
            title={`Fractionnement : ${pluriel(row.splitLeave.extra, "jour")} de congés en plus à vérifier`}
          >
            Au moins 12 jours de suite pris avant le 31 octobre, puis {fmtDays(row.splitLeave.winter)} ouvrables posés
            entre le {fr(row.splitLeave.from)} et le {fr(row.splitLeave.to)}, 5e semaine non comprise (C. trav. art.
            L3141-23). Ces jours ne sont pas dans le solde. Un accord d&apos;entreprise ou une renonciation écrite du
            salarié peut les écarter.
            {canManage &&
              " S'ils sont dus, ajoutez-les plus bas, dans Reprises et corrections, avec le motif « Fractionnement »."}
          </Alert>
        </div>
      )}

      {row.sickReturn && <RetourArret row={row} retour={row.sickReturn} toldOn={toldOn} canManage={canManage} />}

      {periods.map((p) => (
        <PeriodeAcquisition key={p.start} p={p} />
      ))}
    </div>
  );
}

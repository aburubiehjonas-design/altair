/** Onglet « Congés et Absences » (v0.211) : compteurs de congés payés et de repos compensateur, absences au planning, demandes. */
import Link from "next/link";
import { Palmtree, Timer } from "lucide-react";
import type { AccessContext } from "@/lib/auth/permissions";
import { leaveDetail } from "@/lib/services/team/leave";
import { fmtDays, fmtRestHours, isNegative } from "@/lib/team/leave";
import { absenceSpans, absenceLabel } from "@/lib/team/planning";
import { Alert } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { EmptyRows, Section, pillButton, softTable } from "./fiche-parts";

const fr = (d: string) => d.split("-").reverse().join("/");
const partLabel = (p: string) => (p === "matin" ? " (matin)" : p === "apres_midi" ? " (après-midi)" : "");

/** `negative` vient de la valeur brute (jours en texte décimal ou minutes), jamais du libellé affiché (« 16 j », « 0 h ») : v0.217 corrige l'erreur qui faisait planter l'onglet. */
export function Stat({
  label,
  v,
  negative = false,
  hint,
}: {
  label: string;
  v: string;
  negative?: boolean;
  hint?: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-surface-2/60 p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p
        className={cn(
          "num mt-1.5 text-h3 font-bold leading-none tracking-[-0.03em] text-fg",
          negative && "text-danger",
        )}
      >
        {v}
      </p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export async function CongesTab({ ctx, employeeId }: { ctx: AccessContext; employeeId: string }) {
  const { row, leaves, today } = await leaveDetail(ctx, employeeId);
  const { cp, rc } = row;
  // Une semaine de congés tient sur une ligne au lieu de sept.
  const recent = absenceSpans(leaves).reverse().slice(0, 15);
  return (
    <div className="space-y-6">
      <Section
        icon={<Palmtree />}
        title="Congés payés"
        action={
          <Link href={`/equipe/conges/${employeeId}`} className={pillButton}>
            Détail des compteurs
          </Link>
        }
      >
        {!cp.eligible ? (
          <Alert tone="info" title="Pas d'acquisition de congés payés dans ALTAIR">
            {row.contractKind === "extra"
              ? "Contrat d'extra : l'indemnité de congés payés (10 %) est en principe versée avec chaque contrat."
              : "Aucun contrat ouvrant droit aux congés n'est enregistré sur la fiche."}
          </Alert>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" data-leave-summary>
            <Stat label="Solde total" v={fmtDays(cp.total)} negative={isNegative(cp.total)} />
            <Stat
              label="Acquis N"
              v={fmtDays(cp.acquiredCur)}
              hint={cp.countedThrough ? `jusqu'au ${fr(cp.countedThrough)}` : undefined}
            />
            <Stat label="Pris N" v={fmtDays(cp.takenCur)} />
            <Stat label="Posés à venir" v={fmtDays(cp.upcoming)} />
            <Stat label="Solde prévisionnel" v={fmtDays(cp.projected)} negative={isNegative(cp.projected)} />
          </div>
        )}
      </Section>
      <div className="grid gap-6 xl:grid-cols-2">
        <Section
          icon={<Palmtree />}
          title="Absences"
          action={
            <Link href="/equipe/demandes" className={pillButton}>
              Demandes d&apos;absence
            </Link>
          }
        >
          {recent.length ? (
            <table className={softTable}>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Absence</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((a) => (
                  <tr key={`${a.from}${a.kind}${a.part}`}>
                    <td className="num">
                      {a.from === a.to ? fr(a.from) : `du ${fr(a.from).slice(0, 5)} au ${fr(a.to)}`}
                      {a.from > today && <span className="ml-2 text-xs text-muted">à venir</span>}
                    </td>
                    <td>
                      {absenceLabel(a.kind)}
                      {partLabel(a.part)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <EmptyRows title="Aucune absence">
              Congés payés, repos compensateurs, congés sans solde et arrêts maladie posés au planning apparaissent ici.
            </EmptyRows>
          )}
        </Section>
        <Section icon={<Timer />} title="Repos compensateur">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Acquis" v={fmtRestHours(rc.acquiredMin)} />
            <Stat label="Reprises" v={fmtRestHours(rc.adjustmentsMin)} negative={rc.adjustmentsMin < 0} />
            <Stat label="Pris" v={fmtRestHours(rc.takenMin)} />
            <Stat label="Solde" v={fmtRestHours(rc.balanceMin)} negative={rc.balanceMin < 0} />
          </div>
          {!rc.enabled && (
            <p className="mt-3 text-xs text-muted">
              Les heures supplémentaires sont payées (réglage des congés) : le repos compensateur n&apos;est pas
              crédité.
            </p>
          )}
        </Section>
      </div>
    </div>
  );
}

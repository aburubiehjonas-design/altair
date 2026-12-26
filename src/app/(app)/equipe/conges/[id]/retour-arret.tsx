/** Détail des congés : information due au salarié à son retour d'arrêt. */
import { SICK_CARRY_MONTHS, fmtDays } from "@/lib/team/leave";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, buttonClass } from "@/components/ui/primitives";
import { noteSickReturnAction } from "../actions";
import { fr, type Detail } from "./conges-commun";

export function RetourArret({
  row,
  retour,
  toldOn,
  canManage,
}: {
  row: Detail["row"];
  retour: NonNullable<Detail["row"]["sickReturn"]>;
  toldOn: string | null;
  canManage: boolean;
}) {
  const { cp } = row;
  return (
    <div id="retour-arret" className="scroll-mt-24">
      <Alert
        tone={toldOn ? "success" : "warning"}
        title={
          toldOn
            ? `Retour d'arrêt : information donnée au salarié, notée le ${fr(toldOn)}`
            : `Retour d'arrêt : informer le salarié avant le ${fr(retour.informBy)}`
        }
      >
        Arrêt du {fr(retour.from)} au {fr(retour.to)}. Dans le mois qui suit la reprise, le salarié doit connaître son
        nombre de jours de congés ({fmtDays(cp.total)}) et la date jusqu&apos;à laquelle il peut les prendre : les
        congés que l&apos;arrêt l&apos;a empêché de prendre se reportent sur {SICK_CARRY_MONTHS} mois à compter de cette
        information (C. trav. art. L3141-19-1 et L3141-19-3). S&apos;il a accès à son espace salarié, il l&apos;y voit ;
        un courrier ou le bulletin de paie le confirme.
      </Alert>
      {canManage && (
        <div className="mt-2">
          <ActionForm
            key={toldOn ?? "a-faire"}
            action={noteSickReturnAction}
            hidden={{ employeeId: row.employee.id, fait: toldOn ? "non" : "oui" }}
            submit={toldOn ? "Annuler cette note" : "C'est fait"}
            buttonClass={buttonClass(toldOn ? "ghost" : "primary", "md")}
          />
        </div>
      )}
    </div>
  );
}

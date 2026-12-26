/** Détail des congés : reprises et corrections des soldes. */
import { ADJUSTMENT_COUNTERS, LEAVE_RULES_NOTE } from "@/lib/team/leave";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { addAdjustmentAction, adoptPayslipBalanceAction, deleteAdjustmentAction } from "../actions";
import { fr, monthLabel, type Detail } from "./conges-commun";

/** Les douze derniers mois terminés, le plus récent d'abord. */
function payslipMonths(today: string): string[] {
  const index = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1;
  return Array.from({ length: 12 }, (_, i) => {
    const m = index - 1 - i;
    return `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
  });
}

export function Reprises({
  employeeId,
  adjustments,
  eligible,
  unitLabel,
  today,
  canManage,
}: {
  employeeId: string;
  adjustments: Detail["adjustments"];
  eligible: boolean;
  unitLabel: string;
  today: string;
  canManage: boolean;
}) {
  return (
    <Card className="mt-6">
      <CardTitle hint="secours : solde repris d'un ancien logiciel ou d'un bulletin, régularisation">
        Reprises et corrections
      </CardTitle>
      {adjustments.length > 0 && (
        <ul className="mb-4 divide-y divide-border text-sm">
          {adjustments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <Badge>{ADJUSTMENT_COUNTERS.find((c) => c.code === a.counter)?.label}</Badge> {fr(a.effectiveDate)} ·{" "}
                <strong className="tabular-nums">{a.amount.replace(".", ",")}</strong> · {a.reason}
              </span>
              {canManage && (
                <ActionForm
                  action={deleteAdjustmentAction}
                  hidden={{ id: a.id, employeeId: employeeId }}
                  submit="Supprimer"
                  confirm="Supprimer cette reprise ? Le solde de congés est recalculé sans elle. Pour la remettre, il faudra la saisir à nouveau."
                  className="space-y-0"
                  buttonClass="text-xs text-muted hover:text-danger"
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && eligible && <ReprendreBulletin employeeId={employeeId} unitLabel={unitLabel} today={today} />}
      {canManage && eligible && (
        <h3 className="mb-3 text-sm font-semibold text-fg">Ajouter ou retirer un nombre précis</h3>
      )}
      {canManage ? (
        <AjouterReprise employeeId={employeeId} today={today} />
      ) : (
        !adjustments.length && <p className="text-sm text-muted">Aucune reprise.</p>
      )}
      <p className="mt-3 text-xs text-muted">
        Une reprise CP N-1 s&apos;ajoute au solde N-1 de la période qui contient sa date ; une reprise CP N à
        l&apos;acquis N. {LEAVE_RULES_NOTE}
      </p>
    </Card>
  );
}

function ReprendreBulletin({ employeeId, unitLabel, today }: { employeeId: string; unitLabel: string; today: string }) {
  return (
    <div id="solde-bulletin" className="mb-5 scroll-mt-24 rounded-xl border border-border bg-surface-2/60 p-4">
      <h3 className="text-sm font-semibold text-fg">Reprendre les soldes d&apos;un bulletin de paie</h3>
      <p className="mb-3 mt-1 text-xs text-muted">
        Recopiez les deux soldes de congés du bulletin, en {unitLabel.toLowerCase()} : ALTAIR calcule l&apos;écart.
      </p>
      <ActionForm
        action={adoptPayslipBalanceAction}
        hidden={{ employeeId: employeeId }}
        submit="Reprendre ces soldes"
        className="grid gap-3 sm:grid-cols-4 sm:items-end"
      >
        <div>
          <Label htmlFor="pb-m">Mois du bulletin</Label>
          <Select id="pb-m" name="month">
            {payslipMonths(today).map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label
            htmlFor="pb-p"
            aide="La ligne « CP N-1 » du bulletin de paie : les congés déjà gagnés et pas encore pris."
          >
            Solde N-1 (jours)
          </Label>
          <Input id="pb-p" name="balancePrev" inputMode="decimal" placeholder="12,5" required />
        </div>
        <div>
          <Label
            htmlFor="pb-c"
            aide="La ligne « CP N » du bulletin de paie : les congés que le salarié est en train de gagner."
          >
            Solde N (jours)
          </Label>
          <Input id="pb-c" name="balanceCur" inputMode="decimal" placeholder="10" required />
        </div>
      </ActionForm>
    </div>
  );
}

function AjouterReprise({ employeeId, today }: { employeeId: string; today: string }) {
  return (
    <ActionForm
      action={addAdjustmentAction}
      hidden={{ employeeId: employeeId }}
      submit="Ajouter"
      reset
      className="grid gap-3 sm:grid-cols-4 sm:items-end"
    >
      <div>
        <Label
          htmlFor="adj-c"
          aide="Le solde à corriger. « N-1 » : les congés déjà gagnés, à prendre maintenant. « N » : ceux que le salarié est en train de gagner."
        >
          Compteur
        </Label>
        <Select id="adj-c" name="counter" defaultValue="cp_n1">
          {ADJUSTMENT_COUNTERS.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="adj-d">Date</Label>
        <Input id="adj-d" name="effectiveDate" type="date" defaultValue={today} required />
      </div>
      <div>
        <Label htmlFor="adj-a">Nombre (négatif pour retirer)</Label>
        <Input id="adj-a" name="amount" inputMode="decimal" placeholder="12,5" required />
      </div>
      <div>
        <Label htmlFor="adj-r">Motif</Label>
        <Input id="adj-r" name="reason" placeholder="Reprise du solde au 30/11" required maxLength={300} />
      </div>
    </ActionForm>
  );
}

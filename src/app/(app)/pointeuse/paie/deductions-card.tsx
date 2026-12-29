import { abovePayNote, listDeductions, fmtAmount } from "@/lib/services/team/payroll-deductions";
import { todayParis } from "@/lib/web/scope";
import type { AccessContext } from "@/lib/auth/permissions";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import {
  createDeductionAction,
  decideAdvanceAction,
  deleteDeductionAction,
  endDeductionAction,
} from "./deductions-actions";

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const ml = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
const small = "inline-flex h-8 items-center rounded-full px-3 text-xs font-semibold disabled:opacity-50";

/**
 * Acomptes et saisies sur salaire (v0.268) : demandes des salariés à accepter ou refuser, lignes actives du mois et
 * saisie directe. Repris dans l'export du mois (colonnes Acompte et Saisie sur salaire).
 */
export async function DeductionsCard({
  ctx,
  establishmentId,
  month,
  employees,
}: {
  ctx: AccessContext;
  establishmentId: string;
  month: string;
  employees: { id: string; name: string }[];
}) {
  const { pending, active } = await listDeductions(ctx, establishmentId, month);
  return (
    <Card id="acomptes" data-deductions>
      <CardTitle>Acomptes et saisies sur salaire</CardTitle>
      {pending.length > 0 && (
        <div className="mb-4 space-y-2" data-advance-requests>
          {pending.map((r) => (
            <div
              key={r.d.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-btn border border-wait-line bg-wait-soft px-3 py-2 text-sm"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <b>
                  {r.firstName} {r.lastName}
                </b>{" "}
                demande un acompte de <b>{fmtAmount(r.d.amount)}</b> sur {ml(r.d.monthFrom)}
                {r.d.note ? ` · ${r.d.note}` : ""}
                {r.granted ? ` · déjà ${fmtAmount(r.granted)} accordés pour ce mois` : ""}
                {r.abovePay && (
                  <span className="block text-xs font-semibold text-warning" data-above-pay>
                    {abovePayNote(r.abovePay)}
                  </span>
                )}
              </span>
              <span className="flex gap-2">
                <ActionForm
                  action={decideAdvanceAction}
                  hidden={{ id: r.d.id, accept: "1" }}
                  submit="Accepter"
                  buttonClass={`${small} bg-accent text-white`}
                />
                <ActionForm
                  action={decideAdvanceAction}
                  hidden={{ id: r.d.id, accept: "0" }}
                  submit="Refuser"
                  buttonClass={`${small} border border-border text-danger`}
                />
              </span>
            </div>
          ))}
        </div>
      )}
      {active.length ? (
        <ul className="mb-4 divide-y divide-border text-sm">
          {active.map((r) => (
            <li key={r.d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span
                  className={`mr-2 rounded-full px-2 py-0.5 text-xs font-bold ${r.d.kind === "saisie" ? "bg-violet-soft text-violet-ink" : "bg-ok-soft text-ok"}`}
                >
                  {r.d.kind === "saisie" ? "Saisie" : "Acompte"}
                </span>
                <b>
                  {r.firstName} {r.lastName}
                </b>{" "}
                · {fmtAmount(r.d.amount)}
                {r.d.kind === "saisie"
                  ? ` par mois · ${r.d.creditor ?? ""} · de ${ml(r.d.monthFrom)}${r.d.monthTo ? ` à ${ml(r.d.monthTo)}` : " jusqu'à nouvel ordre"}`
                  : ` · ${ml(r.d.monthFrom)} · ${r.d.paidOn ? `versé le ${r.d.paidOn.slice(8, 10)}/${r.d.paidOn.slice(5, 7)}` : "à verser"}`}
                {r.abovePay && (
                  <span className="block text-xs font-semibold text-warning" data-above-pay>
                    {abovePayNote(r.abovePay)}
                  </span>
                )}
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {r.d.kind === "saisie" && r.d.monthTo !== r.d.monthFrom && (
                  <details className="text-xs">
                    <summary className={`${small} w-fit cursor-pointer border border-border`}>Arrêter</summary>
                    <ActionForm
                      action={endDeductionAction}
                      hidden={{ id: r.d.id }}
                      submit="Confirmer"
                      className="mt-2 flex flex-wrap items-end gap-2"
                      buttonClass={`${small} bg-accent text-white`}
                    >
                      <div>
                        <Label htmlFor={`d-last-${r.d.id}`}>Dernier mois retenu</Label>
                        <Input
                          id={`d-last-${r.d.id}`}
                          name="lastMonth"
                          type="month"
                          required
                          min={r.d.monthFrom}
                          max={r.d.monthTo ?? undefined}
                          defaultValue={month < r.d.monthFrom ? r.d.monthFrom : month}
                        />
                      </div>
                    </ActionForm>
                  </details>
                )}
                <ActionForm
                  action={deleteDeductionAction}
                  hidden={{ id: r.d.id, unpaidOnly: r.d.kind === "acompte" && !r.d.paidOn ? "1" : "" }}
                  submit="Supprimer"
                  confirm={
                    r.d.kind === "saisie"
                      ? "Supprimer cette saisie, y compris les mois déjà retenus ? Pour l'arrêter sans toucher au passé, utilisez « Arrêter »."
                      : r.d.paidOn
                        ? "Supprimer cet acompte déjà versé ? La somme remise au salarié ne sera plus reprise sur sa paie."
                        : "Supprimer cet acompte ? Il ne sera plus déduit de la paie du mois."
                  }
                  buttonClass={`${small} text-danger`}
                />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-4 text-sm text-muted">Aucun acompte ni saisie sur salaire pour ce mois.</p>
      )}
      <details className="rounded-btn border border-border p-3">
        <summary className="cursor-pointer text-sm font-semibold">
          + Ajouter un acompte ou une saisie sur salaire
        </summary>
        <ActionForm
          action={createDeductionAction}
          hidden={{ establishmentId }}
          submit="Enregistrer"
          className="mt-3 grid gap-3 sm:grid-cols-3"
        >
          <div>
            <Label htmlFor="d-emp" required>
              Salarié
            </Label>
            <Select id="d-emp" name="employeeId">
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="d-kind" required>
              Type
            </Label>
            <Select id="d-kind" name="kind">
              <option value="acompte">Acompte</option>
              <option value="saisie">Saisie sur salaire</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="d-amount" required>
              Montant (€, par mois pour une saisie)
            </Label>
            <Input id="d-amount" name="amount" inputMode="decimal" />
          </div>
          <div>
            <Label htmlFor="d-from" required>
              Mois
            </Label>
            <Input id="d-from" name="monthFrom" type="month" defaultValue={month} />
          </div>
          <div>
            <Label htmlFor="d-to">Jusqu&apos;à (saisie)</Label>
            <Input id="d-to" name="monthTo" type="month" />
          </div>
          <div>
            <Label
              htmlFor="d-cred"
              aide="Pour une saisie sur salaire : à qui l'argent doit être versé. Le nom est sur le courrier reçu. Vide pour un acompte."
            >
              Créancier (saisie)
            </Label>
            <Input id="d-cred" name="creditor" maxLength={160} placeholder="Ex. Trésor public" />
          </div>
          <div>
            <Label htmlFor="d-paid">Versé le (acompte)</Label>
            <Input id="d-paid" name="paidOn" type="date" defaultValue={todayParis()} />
            <p className="mt-1 text-xs text-muted">Vide : l&apos;acompte reste « à verser » dans RH › Acomptes.</p>
          </div>
        </ActionForm>
      </details>
      <p className="mt-3 text-xs text-muted">
        Le montant d&apos;une saisie vient de l&apos;acte reçu (greffe, Trésor public) : ALTAIR ne calcule pas la
        quotité saisissable. Acomptes et saisies apparaissent dans l&apos;export du mois.
      </p>
    </Card>
  );
}

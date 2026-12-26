/** Réglages de paie : primes de la période, liste et saisie. */
import { PhoneTable } from "@/components/ui/phone-table";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Input, Label, Select, tableClass } from "@/components/ui/primitives";
import { createPayrollBonusAction, deletePayrollBonusAction } from "@/app/(app)/finance/masse-salariale/actions";
import { PhoneFold } from "@/components/ui/phone-fold";
import { eur, frDate, type Primes, type Salaries } from "./payroll-commun";

export function PrimesDeLaPeriode({
  est,
  bonuses,
  people,
  period,
  today,
}: {
  est: { id: string };
  bonuses: Primes | null;
  people: Salaries;
  period: { from: string; to: string };
  today: string;
}) {
  return (
    <PhoneFold label="Voir et saisir les primes" className="max-sm:mt-6">
      <Card className="mt-6" data-section="payroll-bonuses">
        <CardTitle hint="Saisie de secours tant que la paie n'est pas importée : chaque prime s'ajoute au prévu et au réel de son jour, chargée avec le coefficient en vigueur. Les repas pris sur place sont valorisés tout seuls (repas validés au planning × valeur du repas des paramètres).">
          Primes de la période
        </CardTitle>
        {bonuses === null ? (
          <p className="text-sm text-warning" data-bonuses-missing>
            Donnée manquante : les primes de la période n&apos;ont pas pu être lues. Rechargez la page.
          </p>
        ) : bonuses.length === 0 ? (
          <p className="text-sm text-muted">
            Aucune prime saisie du {frDate(period.from)} au {frDate(period.to)}.
          </p>
        ) : (
          <ListePrimes bonuses={bonuses} />
        )}
        <NouvellePrime est={est} people={people} period={period} today={today} />
      </Card>
    </PhoneFold>
  );
}

function ListePrimes({ bonuses }: { bonuses: Primes }) {
  return (
    <div className="overflow-x-auto">
      <PhoneTable className={tableClass}>
        <thead>
          <tr>
            <th>Date</th>
            <th>Salarié</th>
            <th>Libellé</th>
            <th className="text-right">Montant brut</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {bonuses.map((b) => (
            <tr key={b.id} data-bonus={b.label}>
              <td>{frDate(b.date)}</td>
              <td>
                {b.firstName} {b.lastName}
              </td>
              <td>{b.label}</td>
              <td className="num text-right">{eur(b.amountGross)}</td>
              <td>
                <ActionForm
                  action={deletePayrollBonusAction}
                  hidden={{ id: b.id }}
                  submit="Supprimer"
                  confirm="Supprimer cette prime ? Elle ne compte plus dans la masse salariale. Pour la remettre, il faudra la saisir à nouveau."
                  className="flex items-center gap-2 space-y-0"
                  buttonClass="h-8 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-danger hover:bg-surface-2 px-2.5 text-xs"
                >
                  <Input
                    name="reason"
                    required
                    minLength={3}
                    placeholder="Motif"
                    aria-label="Motif de suppression"
                    className="h-8 w-32 text-xs"
                  />
                </ActionForm>
              </td>
            </tr>
          ))}
        </tbody>
      </PhoneTable>
    </div>
  );
}

function NouvellePrime({
  est,
  people,
  period,
  today,
}: {
  est: { id: string };
  people: Salaries;
  period: { from: string; to: string };
  today: string;
}) {
  return (
    <ActionForm
      action={createPayrollBonusAction}
      hidden={{ establishmentId: est.id }}
      submit="Ajouter la prime"
      className="mt-3 space-y-3"
    >
      <div className="grid gap-3 sm:grid-cols-4">
        <div>
          <Label htmlFor="pb-emp" required>
            Salarié
          </Label>
          <Select id="pb-emp" name="employeeId" required defaultValue="">
            <option value="" disabled>
              Choisir…
            </option>
            {people.map(({ employee: e }) => (
              <option key={e.id} value={e.id}>
                {e.firstName} {e.lastName}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="pb-date" required>
            Date
          </Label>
          <Input
            id="pb-date"
            name="date"
            type="date"
            required
            defaultValue={today < period.from ? period.from : today > period.to ? period.to : today}
          />
        </div>
        <div>
          <Label htmlFor="pb-label" required>
            Libellé
          </Label>
          <Input id="pb-label" name="label" required maxLength={120} placeholder="ex. prime de fin d'année" />
        </div>
        <div>
          <Label htmlFor="pb-amount" required>
            Montant brut (€)
          </Label>
          <Input id="pb-amount" name="amountGross" inputMode="decimal" required placeholder="ex. 150" />
        </div>
      </div>
    </ActionForm>
  );
}

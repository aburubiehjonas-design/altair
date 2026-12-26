import { deLieu } from "@/lib/format/lieu";
import { PhoneTable } from "@/components/ui/phone-table";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, Input, Label, Select, tableClass } from "@/components/ui/primitives";
import { Money, formatEUR } from "@/lib/finance";
import { monthLabel } from "@/lib/finance/fixed-charges";
import type { getPayrollParameters } from "@/lib/services/team/payroll-cost";
import type { listPayrollBonuses } from "@/lib/services/team/payroll-bonuses";
import type { listEmployees } from "@/lib/services/team/team-lecture";
import {
  createPayrollBonusAction,
  deletePayrollBonusAction,
  deletePayrollParametersAction,
  savePayrollParametersAction,
} from "@/app/(app)/finance/masse-salariale/actions";
import { PhoneFold } from "@/components/ui/phone-fold";

/**
 * Coefficient de charges patronales (versions datées), primes de la période et paramètres de masse salariale, partagés
 * par Finance › Masse salariale et RH › Masse salariale (v0.386 : le module Finance peut être masqué, le coefficient doit
 * rester accessible depuis RH). Aucun taux par défaut : « à valider par l'expert-comptable ».
 */
const frDate = (iso: string) => iso.split("-").reverse().join("/");
const pct = (v: string | null) => (v === null ? "Donnée manquante" : `${v.replace(/\.?0+$/, "").replace(".", ",")} %`);
/** Les mois d'une origine déjà enregistrée (« 2026-09 ») s'écrivent en toutes lettres. */
const sourceText = (note: string | null) =>
  note?.replace(/\b20\d{2}-(?:0[1-9]|1[0-2])\b(?!-)/g, (m) => monthLabel(m)) ?? null;
const eur = (v: string | null | undefined) =>
  v === null || v === undefined ? "Donnée manquante" : formatEUR(Money.of(v));

export function PayrollSettings({
  est,
  versions,
  bonuses,
  people,
  canEdit,
  canBonus,
  period,
  today,
}: {
  est: { id: string; name: string };
  versions: Readonly<Awaited<ReturnType<typeof getPayrollParameters>>>;
  bonuses: Readonly<Awaited<ReturnType<typeof listPayrollBonuses>>> | null;
  people: Readonly<Awaited<ReturnType<typeof listEmployees>>>;
  canEdit: boolean;
  canBonus: boolean;
  period: { from: string; to: string };
  today: string;
}) {
  const monthStart = `${today.slice(0, 7)}-01`;
  // Une version sans coefficient (seuil seul) reprend le coefficient de la version précédente (`chargeRateAt`).
  const current = versions.find((v) => v.effectiveFrom <= today && v.employerChargePct !== null) ?? null;
  return (
    <>
      <div className="mt-4">
        {current?.employerChargePct ? (
          <Alert
            tone="info"
            title={`Coefficient de charges patronales en vigueur : ${pct(current.employerChargePct)} (à valider par l'expert-comptable)`}
          >
            {sourceText(current.sourceNote) ?? "Origine du taux non précisée."}
          </Alert>
        ) : (
          <Alert tone="warning" title="Coefficient de charges patronales : donnée manquante, à renseigner">
            Sans coefficient, la masse salariale chargée n&apos;est pas calculée et rien n&apos;est injecté dans le
            résultat estimé. ALTAIR ne propose aucun taux par défaut.
          </Alert>
        )}
      </div>

      {canBonus && (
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
            )}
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
          </Card>
        </PhoneFold>
      )}

      <Card className="mt-6" data-section="payroll-versions">
        <CardTitle hint="Une version s'applique à partir de sa date d'effet jusqu'à la suivante : les mois passés (N-1, N-2) gardent le taux de leur époque.">
          Paramètres {deLieu(est.name)}
        </CardTitle>
        {versions.length === 0 ? (
          <p className="text-sm text-muted">Aucune version enregistrée.</p>
        ) : (
          <div className="overflow-x-auto">
            <PhoneTable className={tableClass}>
              <thead>
                <tr>
                  <th>À partir du</th>
                  <th className="text-right">Charges patronales</th>
                  <th className="text-right">Seuil d&apos;alerte</th>
                  <th className="text-right">Productivité min.</th>
                  <th className="text-right">Repas</th>
                  <th>Origine du taux</th>
                  <th>Saisi par</th>
                  {canEdit && (
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {versions.map((v) => (
                  <tr key={v.id} data-version={v.effectiveFrom}>
                    <td className="font-medium">
                      {v.effectiveFrom <= "2000-01-01" ? "Depuis le début" : frDate(v.effectiveFrom)}
                    </td>
                    <td className="num text-right" data-label="Charges patronales">
                      {v.employerChargePct !== null ? (
                        pct(v.employerChargePct)
                      ) : (
                        <span className="text-muted">Version précédente</span>
                      )}
                    </td>
                    <td className="num text-right" data-label="Seuil d'alerte">
                      {v.laborAlertPct ? (
                        pct(v.laborAlertPct)
                      ) : v.clearedObjectives.includes("laborAlertPct") ? (
                        <span className="text-muted">Retiré, sinon objectif du budget</span>
                      ) : (
                        <span className="text-muted">Version précédente, sinon objectif du budget</span>
                      )}
                    </td>
                    <td className="num text-right" data-label="Productivité min.">
                      {v.minProductivityHt ? (
                        `${v.minProductivityHt.replace(".", ",")} €/h`
                      ) : v.clearedObjectives.includes("minProductivityHt") ? (
                        <span className="text-muted">Retirée</span>
                      ) : (
                        <span className="text-muted">Version précédente</span>
                      )}
                    </td>
                    <td className="num text-right" data-label="Repas">
                      {v.mealValue ? eur(v.mealValue) : <span className="text-muted">Version précédente</span>}
                    </td>
                    <td className="text-xs" data-label="Origine du taux">
                      {sourceText(v.sourceNote) ?? "—"}
                    </td>
                    <td className="text-xs text-muted" data-label="Saisi par">
                      {v.author}
                    </td>
                    {canEdit && (
                      <td className="max-md:justify-end max-md:pt-2">
                        <ActionForm
                          action={deletePayrollParametersAction}
                          hidden={{ id: v.id }}
                          submit="Supprimer"
                          confirm="Supprimer cette version ? Les calculs des périodes concernées changeront."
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
                    )}
                  </tr>
                ))}
              </tbody>
            </PhoneTable>
          </div>
        )}
      </Card>

      {canEdit ? (
        <PhoneFold label="Changer les paramètres de paie" className="max-sm:mt-6">
          <Card className="mt-6" data-section="payroll-form">
            <CardTitle hint="Taux fourni par votre expert-comptable ou votre cabinet de paie. ALTAIR ne propose aucun taux par défaut. La même date d'effet remplace la version existante.">
              Nouvelle version
            </CardTitle>
            <ActionForm
              action={savePayrollParametersAction}
              hidden={{ establishmentId: est.id }}
              submit="Enregistrer"
              className="space-y-3"
            >
              <div className="grid items-end gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="ms-from" required>
                    À partir du
                  </Label>
                  <Input id="ms-from" name="effectiveFrom" type="date" required defaultValue={monthStart} />
                </div>
                <div>
                  <Label htmlFor="ms-coef">Charges patronales (% du brut)</Label>
                  <Input
                    id="ms-coef"
                    name="employerChargePct"
                    inputMode="decimal"
                    placeholder="vide : version précédente"
                  />
                </div>
                <div>
                  <Label htmlFor="ms-seuil">Seuil d&apos;alerte (% du CA HT)</Label>
                  <Input
                    id="ms-seuil"
                    name="laborAlertPct"
                    inputMode="decimal"
                    placeholder="vide : version précédente, sinon budget"
                  />
                </div>
                <div>
                  <Label htmlFor="ms-prod">Productivité minimale (€ HT / heure)</Label>
                  <Input
                    id="ms-prod"
                    name="minProductivityHt"
                    inputMode="decimal"
                    placeholder="ex. 60 ; vide : version précédente"
                  />
                </div>
              </div>
              <div className="grid items-end gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="ms-meal">Valeur d&apos;un repas (avantage en nature, €)</Label>
                  <Input
                    id="ms-meal"
                    name="mealValue"
                    inputMode="decimal"
                    placeholder="à valider par l'expert-comptable"
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="ms-note">Origine du taux</Label>
                <Input
                  id="ms-note"
                  name="sourceNote"
                  maxLength={300}
                  placeholder="ex. taux transmis par le cabinet le 12/11/2026"
                />
              </div>
              <p className="text-xs text-muted">
                Le coefficient est affiché partout avec la mention « à valider par l&apos;expert-comptable ». Un champ
                laissé vide reprend la valeur de la version précédente (même date d&apos;effet : la valeur déjà saisie
                est gardée ; pour l&apos;effacer, supprimez la version). Sans seuil ni objectif coût du personnel au
                budget du mois, aucune alerte n&apos;est émise.
              </p>
            </ActionForm>
          </Card>
        </PhoneFold>
      ) : (
        <p className="mt-4 text-xs text-muted">
          Lecture seule : la direction ou le comptable renseignent ces paramètres.
        </p>
      )}
    </>
  );
}

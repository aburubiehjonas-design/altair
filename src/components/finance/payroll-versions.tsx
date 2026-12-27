/** Réglages de paie : versions datées des paramètres. */
import { deLieu } from "@/lib/format/lieu";
import { PhoneTable } from "@/components/ui/phone-table";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Input, tableClass } from "@/components/ui/primitives";
import { deletePayrollParametersAction } from "@/app/(app)/finance/masse-salariale/actions";
import { eur, frDate, pct, sourceText, type Versions } from "./payroll-commun";

export function VersionsDesParametres({
  est,
  versions,
  canEdit,
}: {
  est: { name: string };
  versions: Versions;
  canEdit: boolean;
}) {
  return (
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
            <tbody>{versions.map((v, i) => ligneVersion(v, versions.slice(i + 1), canEdit))}</tbody>
          </PhoneTable>
        </div>
      )}
    </Card>
  );
}

type Reglage = "employerChargePct" | "laborAlertPct" | "minProductivityHt" | "mealValue";
/**
 * Une case vide reprend-elle vraiment une valeur plus ancienne ? La toute première version disait « Version précédente »
 * alors qu'il n'y en a pas (C12-163). `anciennes` : de la plus récente à la plus ancienne ; une valeur retirée arrête la reprise.
 */
function valeurReprise(anciennes: Versions, champ: Reglage): boolean {
  const source = anciennes.find((v) => v[champ] !== null || v.clearedObjectives.includes(champ));
  return source !== undefined && source[champ] !== null;
}

/** Une ligne du tableau. Une fonction, pas un composant : le tableau en fiches du téléphone lit ses cellules. */
function ligneVersion(v: Versions[number], anciennes: Versions, canEdit: boolean) {
  const vide = (champ: Reglage) => (valeurReprise(anciennes, champ) ? "Version précédente" : "Non renseigné");
  return (
    <tr key={v.id} data-version={v.effectiveFrom}>
      <td className="font-medium">{v.effectiveFrom <= "2000-01-01" ? "Depuis le début" : frDate(v.effectiveFrom)}</td>
      <td className="num text-right" data-label="Charges patronales">
        {v.employerChargePct !== null ? (
          pct(v.employerChargePct)
        ) : (
          <span className="text-muted">{vide("employerChargePct")}</span>
        )}
      </td>
      <td className="num text-right" data-label="Seuil d'alerte">
        {v.laborAlertPct ? (
          pct(v.laborAlertPct)
        ) : v.clearedObjectives.includes("laborAlertPct") ? (
          <span className="text-muted">Retiré, sinon objectif du budget</span>
        ) : (
          <span className="text-muted">
            {valeurReprise(anciennes, "laborAlertPct")
              ? "Version précédente, sinon objectif du budget"
              : "Objectif du budget"}
          </span>
        )}
      </td>
      <td className="num text-right" data-label="Productivité min.">
        {v.minProductivityHt ? (
          `${v.minProductivityHt.replace(".", ",")} €/h`
        ) : v.clearedObjectives.includes("minProductivityHt") ? (
          <span className="text-muted">Retirée</span>
        ) : (
          <span className="text-muted">{vide("minProductivityHt")}</span>
        )}
      </td>
      <td className="num text-right" data-label="Repas">
        {v.mealValue ? eur(v.mealValue) : <span className="text-muted">{vide("mealValue")}</span>}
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
  );
}

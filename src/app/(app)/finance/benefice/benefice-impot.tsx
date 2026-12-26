import { Money, fmtRate, formatEUR } from "@/lib/finance";
import { Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { resetTaxSettingsAction, saveTaxSettingsAction } from "./actions";
import type { ProfitPageData } from "./benefice-donnees";

/** Impôt estimé et réglages de chaque société. */
export function ProfitTaxCard({ data }: { data: NonNullable<ProfitPageData["data"]> }) {
  return (
    <Card className="mt-6" data-section="profit-tax">
      <CardTitle hint="L'impôt sur les sociétés se calcule sur l'année. ALTAIR estime votre bénéfice annuel, applique le taux réduit puis le taux normal, et répartit le résultat sur chaque période. C'est une estimation, pas l'impôt déclaré.">
        Impôt sur les sociétés estimé
      </CardTitle>
      <div className="space-y-4">
        {data.taxes.map((x) => (
          <div
            key={x.companyId}
            data-company={x.companyId}
            className="rounded-xl border border-border bg-surface-2/60 p-4"
          >
            <p className="text-sm font-medium">{x.companyName}</p>
            <p className="text-xs text-muted">
              Taux effectif {fmtRate(x.current.ratePct)}
              {x.current.basis && (
                <>
                  {" "}
                  (exercice en cours, du {x.current.basis.from.split("-").reverse().join("/")} au{" "}
                  {x.current.basis.to.split("-").reverse().join("/")})
                </>
              )}{" "}
              · bénéfice annualisé{" "}
              {x.current.annualisedProfit === null
                ? "Donnée manquante"
                : formatEUR(Money.of(x.current.annualisedProfit))}{" "}
              · IS annuel estimé{" "}
              {x.current.annualTax === null ? "Donnée manquante" : formatEUR(Money.of(x.current.annualTax))}
              {x.current.partial && x.current.covered && (
                <span className="block text-warning">
                  Exercice partiel : ALTAIR n&apos;a des ventes que{" "}
                  {x.current.basis && x.current.covered.to < x.current.basis.to ? "du" : "depuis le"}{" "}
                  {x.current.covered.from.split("-").reverse().join("/")}
                  {x.current.basis && x.current.covered.to < x.current.basis.to
                    ? ` au ${x.current.covered.to.split("-").reverse().join("/")}`
                    : ""}
                  , seuls ces jours sont ramenés à une année. Taux fragile, à confirmer par l&apos;expert-comptable.
                </span>
              )}
              {x.previous && data!.total.compare?.line.profitBeforeTax.value != null && (
                <> · comparaison : taux {fmtRate(x.previous.ratePct)}</>
              )}
            </p>
            <p className="text-xs">
              {x.current.settings.reducedRateEligible
                ? `${x.current.settings.reducedRatePct.replace(".", ",")} % jusqu'à ${formatEUR(Money.of(x.current.settings.reducedThreshold))} de bénéfice annuel, puis ${x.current.settings.normalRatePct.replace(".", ",")} %`
                : `${x.current.settings.normalRatePct.replace(".", ",")} % (pas de taux réduit)`}
              {x.current.settings.isDefault ? (
                <span className="text-warning"> · valeurs par défaut, à confirmer par l&apos;expert-comptable</span>
              ) : x.current.settings.sourceNote ? (
                <span className="text-muted"> · {x.current.settings.sourceNote}</span>
              ) : null}
            </p>
            {x.canEdit && (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-accent">
                  Modifier les paramètres de l&apos;impôt
                </summary>
                <ActionForm
                  action={saveTaxSettingsAction}
                  hidden={{
                    companyId: x.companyId,
                    [CHAMPS_LUS]: champsLus({
                      reducedRateEligible: x.current.settings.reducedRateEligible ? "on" : "",
                      reducedRatePct: x.current.settings.reducedRatePct.replace(".", ","),
                      reducedThreshold: x.current.settings.reducedThreshold.replace(".", ","),
                      normalRatePct: x.current.settings.normalRatePct.replace(".", ","),
                      sourceNote: x.current.settings.isDefault ? "" : x.current.settings.sourceNote,
                    }),
                  }}
                  submit="Enregistrer"
                  className="mt-2 space-y-3"
                >
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="reducedRateEligible"
                      defaultChecked={x.current.settings.reducedRateEligible}
                    />{" "}
                    Éligible au taux réduit PME (CA &lt; 10 M€, capital libéré, détenu à 75 % au moins par des personnes
                    physiques)
                  </label>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <Label htmlFor={`t-r-${x.companyId}`} required>
                        Taux réduit (%)
                      </Label>
                      <Input
                        id={`t-r-${x.companyId}`}
                        name="reducedRatePct"
                        inputMode="decimal"
                        required
                        defaultValue={x.current.settings.reducedRatePct.replace(".", ",")}
                      />
                    </div>
                    <div>
                      <Label htmlFor={`t-p-${x.companyId}`} required>
                        Plafond du taux réduit (€ de bénéfice par an)
                      </Label>
                      <Input
                        id={`t-p-${x.companyId}`}
                        name="reducedThreshold"
                        inputMode="decimal"
                        required
                        defaultValue={x.current.settings.reducedThreshold.replace(".", ",")}
                      />
                    </div>
                    <div>
                      <Label htmlFor={`t-n-${x.companyId}`} required>
                        Taux normal (%)
                      </Label>
                      <Input
                        id={`t-n-${x.companyId}`}
                        name="normalRatePct"
                        inputMode="decimal"
                        required
                        defaultValue={x.current.settings.normalRatePct.replace(".", ",")}
                      />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor={`t-s-${x.companyId}`}>Origine</Label>
                    <Input
                      id={`t-s-${x.companyId}`}
                      name="sourceNote"
                      maxLength={300}
                      placeholder="ex. taux confirmés par le cabinet le 12/12/2026"
                      defaultValue={x.current.settings.isDefault ? "" : (x.current.settings.sourceNote ?? "")}
                    />
                  </div>
                </ActionForm>
                {!x.current.settings.isDefault && (
                  <ActionForm
                    action={resetTaxSettingsAction}
                    hidden={{ companyId: x.companyId }}
                    submit="Revenir aux valeurs par défaut"
                    className="mt-2"
                    buttonClass="h-8 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-danger hover:bg-surface-2 px-2.5 text-xs"
                  />
                )}
              </details>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

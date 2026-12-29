/** Document unique : partir du modèle ou d'un autre restaurant. */
import { DUERP_TEMPLATE } from "@/lib/compliance/duerp";
import { duerpSources } from "@/lib/services/compliance/compliance-duerp-modele";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle } from "@/components/ui/primitives";
import { copyDuerpAction, loadTemplateAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { small } from "./styles";
import { type Duerp } from "./duerp-commun";

export function Demarrer({
  d,
  manage,
  sources,
}: {
  d: Duerp;
  manage: boolean;
  sources: Awaited<ReturnType<typeof duerpSources>>;
}) {
  return (
    <Card className="mb-5">
      <CardTitle hint="Unités et dangers génériques d'un restaurant, sans cotation : à revoir un par un">
        Démarrer
      </CardTitle>
      {manage ? (
        <ActionForm
          action={loadTemplateAction}
          hidden={{ establishmentId: d.establishment.id }}
          submit="Charger le modèle restaurant"
        >
          <fieldset className="min-w-0" data-template-units>
            <legend className="mb-1 text-sm text-muted">
              Décochez ce que vous n&apos;avez pas. Chaque ligne se modifie ensuite.
            </legend>
            <div className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
              {DUERP_TEMPLATE.map((t) => (
                <label key={t.unit} className="flex min-h-11 items-center gap-3 text-sm lg:min-h-8">
                  <input type="checkbox" name="units" value={t.unit} defaultChecked className="h-5 w-5 shrink-0" />
                  <span>
                    {t.unit} <span className="text-muted">· {pluriel(t.risks.length, "risque")}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </ActionForm>
      ) : (
        <p className="text-sm text-muted">
          Aucune unité de travail. Demandez au responsable de l&apos;établissement de commencer le DUERP.
        </p>
      )}
      {sources.length > 0 && (
        <div className="mt-4 border-t border-border pt-3" data-duerp-sources>
          <h3 className="text-sm font-semibold">Ou reprendre un de vos restaurants</h3>
          <p className="mb-2 text-xs text-muted">
            Ses unités et ses risques sont copiés, sans ses notes ni ses mesures : elles se décident sur place.
          </p>
          <ul className="space-y-2">
            {sources.map((x) => (
              <li key={x.id}>
                <ActionForm
                  action={copyDuerpAction}
                  hidden={{ establishmentId: d.establishment.id, from: x.id }}
                  submit={`Reprendre ${x.name} (${pluriel(x.risks, "risque")})`}
                  buttonClass={small}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

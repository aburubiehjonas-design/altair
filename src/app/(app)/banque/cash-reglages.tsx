/** Trésorerie : régime de TVA et seuil d'alerte. */
import { KeptSelect } from "@/components/ui/kept-select";
import { Money } from "@/lib/finance";
import { VAT_REGIMES } from "@/lib/bank/cash-rules";
import { type CashPosition } from "@/lib/services/finance/cash-position";
import { ActionForm } from "@/components/ui/action-form";
import { Card, Input, Label } from "@/components/ui/primitives";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { cashSettingsAction } from "./actions";

const sel = "h-11 w-full rounded-btn border border-border px-3 text-sm text-fg lg:h-10";

export function ReglagesTresorerie({ p, estId }: { p: CashPosition; estId: string }) {
  return (
    <Card className="min-w-0">
      <h2 className="mb-1 text-lead font-semibold text-fg">Réglages</h2>
      <p className="mb-3 text-xs text-muted">
        Seule information à donner une fois : le régime de TVA et son jour d&apos;échéance dépendent de votre dossier,
        ALTAIR ne les devine pas. Demandez-les à votre expert-comptable.
      </p>
      <ActionForm
        action={cashSettingsAction}
        hidden={{
          establishmentId: estId,
          [CHAMPS_LUS]: champsLus({
            vatRegime: p.settings.vatRegime,
            vatDueDay: String(p.settings.vatDueDay ?? ""),
            alertThreshold: p.settings.alertThreshold ? Money.of(p.settings.alertThreshold).toFixed() : "",
          }),
        }}
        submit="Enregistrer"
      >
        <div>
          <Label
            htmlFor="c-reg"
            aide="Tous les mois ou tous les trois mois : votre comptable vous le dira. La déclaration une fois par an n'existe plus depuis le 1er janvier 2027."
          >
            Déclaration de TVA
          </Label>
          <KeptSelect id="c-reg" name="vatRegime" defaultValue={p.settings.vatRegime ?? ""} className={sel}>
            <option value="">Non renseignée</option>
            {VAT_REGIMES.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </KeptSelect>
          {(p.vatShared || p.vatDiffers) && (
            <p className={`mt-1 text-xs ${p.vatDiffers ? "text-warning" : "text-muted"}`} data-tva-societe>
              {p.vatDiffers
                ? "Un autre restaurant de la même société a une autre déclaration ou un autre jour. Une société n'en dépose qu'une : corrigez l'un des deux."
                : "Repris de votre autre restaurant : une société ne dépose qu'une déclaration de TVA."}
            </p>
          )}
        </div>
        <div>
          <Label htmlFor="c-day">Jour de paiement de la TVA (mois suivant la période)</Label>
          <Input
            id="c-day"
            name="vatDueDay"
            inputMode="numeric"
            defaultValue={p.settings.vatDueDay ?? ""}
            placeholder="ex. 19"
          />
        </div>
        <div>
          <Label htmlFor="c-thr">Seuil d&apos;alerte du solde (€)</Label>
          <Input
            id="c-thr"
            name="alertThreshold"
            inputMode="decimal"
            defaultValue={p.settings.alertThreshold ? Money.of(p.settings.alertThreshold).toFixed() : ""}
            placeholder="ex. 5000"
          />
        </div>
      </ActionForm>
    </Card>
  );
}

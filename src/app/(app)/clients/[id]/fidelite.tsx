/** Fiche client : carte et programme de fidélité. */
import Link from "next/link";
import { ActionForm } from "@/components/ui/action-form";
import { Card, Input, Label } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import { adjustLoyaltyAction, createCardAction, redeemRewardAction } from "../actions";
import { customerLoyalty } from "@/lib/services/marketing/loyalty";
import { LOYALTY_HISTORY_MAX, MAX_ADJUSTMENT, loyaltySummary } from "@/lib/loyalty/rules";
import { formatCode } from "@/lib/services/marketing/loyalty-cards";
import { btn } from "./commun";

/** Programme d'un établissement : solde, récompense, ajustement. */
export function Fidelite({
  l,
  several,
  canManage,
  customerId,
}: {
  l: Awaited<ReturnType<typeof customerLoyalty>>[number];
  several: boolean;
  canManage: boolean;
  customerId: string;
}) {
  return (
    <Card data-loyalty-card={l.establishment}>
      <h2 className="mb-1 text-lead font-semibold text-fg">Fidélité{several ? ` · ${l.establishment}` : ""}</h2>
      <p className="mb-2 text-xs text-muted">
        {l.program.visitsPerReward} visites = {l.program.rewardLabel}
        {l.program.active ? "" : " · programme en pause"}
      </p>
      <div className="mb-2 h-2 overflow-hidden rounded-full bg-surface-3">
        <div
          className="h-full rounded-full bg-accent"
          style={{ width: `${Math.round((l.state.progress * 100) / l.program.visitsPerReward)}%` }}
        />
      </div>
      <p className="mb-3 text-sm" data-loyalty-summary>
        {loyaltySummary(l.state, l.program.visitsPerReward)}
      </p>
      {l.card ? (
        <Link
          href={`/carte/${l.card}`}
          className="mb-3 inline-block text-sm text-accent hover:underline"
          data-customer-card
        >
          Voir sa carte de fidélité ({formatCode(l.card)})
        </Link>
      ) : (
        canManage && (
          <ActionForm
            action={createCardAction}
            hidden={{ establishmentId: l.program.establishmentId, customerId: customerId }}
            submit="Créer sa carte de fidélité"
            buttonClass={`${btn} mb-3 w-full border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
          />
        )
      )}
      {canManage && l.program.active && l.state.available > 0 && (
        <ActionForm
          action={redeemRewardAction}
          hidden={{ establishmentId: l.program.establishmentId, customerId: customerId }}
          submit={`Remettre : ${l.program.rewardLabel}`}
          buttonClass={`${btn} mb-3 w-full bg-accent text-white shadow-accent hover:bg-accent-strong`}
          confirm={`Remettre « ${l.program.rewardLabel} » ? ${l.program.visitsPerReward} visites seront retirées du solde.`}
        />
      )}
      {canManage && l.program.active && (
        <details className="mb-2 text-sm">
          <summary className="cursor-pointer text-accent">Ajuster le nombre de visites</summary>
          <ActionForm
            action={adjustLoyaltyAction}
            hidden={{ establishmentId: l.program.establishmentId, customerId: customerId }}
            submit="Enregistrer l'ajustement"
            buttonClass={`${btn} mt-2 w-full border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
            reset
          >
            <div>
              <Label htmlFor={`la-v-${l.program.id}`} required>
                Visites (+ ou −)
              </Label>
              <Input
                id={`la-v-${l.program.id}`}
                name="visits"
                type="number"
                inputMode="numeric"
                min={-MAX_ADJUSTMENT}
                max={MAX_ADJUSTMENT}
                step={1}
                required
                placeholder="Ex. 1 ou -1"
              />
            </div>
            <div>
              <Label htmlFor={`la-r-${l.program.id}`} required>
                Motif
              </Label>
              <Input
                id={`la-r-${l.program.id}`}
                name="reason"
                required
                minLength={3}
                maxLength={120}
                placeholder="Ex. Visite sans réservation"
              />
            </div>
          </ActionForm>
        </details>
      )}
      {l.history.length > 0 && (
        <ul className="divide-y divide-border text-xs">
          {l.history.map((h) => (
            <li key={h.id} className="flex justify-between gap-2 py-1.5">
              <span>
                {h.kind === "recompense" ? `Récompense remise : ${h.label}` : `Ajustement : ${h.label}`}
                <span className="block text-muted">
                  {fmtDateTime(h.createdAt)}
                  {h.by ? ` · ${h.by}` : ""}
                </span>
              </span>
              <span className="num shrink-0 font-medium">
                {h.visits > 0 ? "+" : ""}
                {h.visits}
              </span>
            </li>
          ))}
          {l.history.length >= LOYALTY_HISTORY_MAX && (
            <li className="py-1.5 text-muted">
              Les {LOYALTY_HISTORY_MAX} derniers mouvements. Le solde les compte tous.
            </li>
          )}
        </ul>
      )}
    </Card>
  );
}

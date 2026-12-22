"use client";
import { useState } from "react";
import { PACKS, type PackCode } from "@/lib/modules/packs";
import {
  ALL_MODULES_PRICE_CENTS,
  GROUP_DISCOUNT_PERCENT,
  MODULE_PRICE_CENTS,
  billedEstablishments,
  dueNow,
  priceCents,
  priceLabel,
  quote,
  type PaidMonth,
} from "@/lib/billing/pricing";
import { pluriel } from "@/lib/format/pluriel";
import { ActionForm, type FormState } from "@/components/ui/action-form";
import { buttonClass } from "@/components/ui/primitives";

const row = "flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2 has-[:disabled]:cursor-default";
const box = "h-5 w-5 shrink-0 accent-[var(--accent)]";

/** Choix des modules et de l'engagement de groupe, avec le prix recalculé à chaque case. */
export function PlanForm({
  action,
  submit,
  initialPacks,
  establishments,
  groupOpen,
  engaged,
  disabled,
  paidMonth,
  live,
}: {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  submit: string;
  initialPacks: PackCode[];
  establishments: number;
  /** Le tarif groupe est possible (au moins deux établissements, ou engagement déjà pris). */
  groupOpen: boolean;
  engaged: boolean;
  disabled: boolean;
  /** Mois déjà payé (abonnement actif) : sert à annoncer ce qui est débité tout de suite. */
  paidMonth: PaidMonth | null;
  live: boolean;
}) {
  const [packs, setPacks] = useState<PackCode[]>(initialPacks);
  const [commitment, setCommitment] = useState(engaged);
  // Le tarif groupe compte toujours au moins deux établissements.
  const billed = billedEstablishments(establishments, commitment);
  const q = packs.length ? quote(packs, billed, commitment) : null;
  const now = paidMonth && packs.length ? dueNow(paidMonth, packs, billed, engaged) : null;
  const charged = now && !now.isZero() ? now : null;
  const confirm = !live
    ? undefined
    : charged
      ? `Enregistrer cette formule ? Environ ${priceLabel(charged)} HT, plus la TVA, sont débités maintenant pour la fin du mois en cours.`
      : "Enregistrer cette formule ? Rien n'est débité maintenant.";
  const toggle = (code: PackCode, on: boolean) => setPacks((p) => (on ? [...p, code] : p.filter((x) => x !== code)));
  return (
    <ActionForm
      action={action}
      submit={submit}
      pending="Un instant…"
      buttonClass={buttonClass("primary") + " w-full sm:w-auto" + (disabled || !q ? " hidden" : "")}
      {...(confirm ? { confirm } : {})}
    >
      <fieldset className="divide-y divide-border rounded-[var(--radius-card)] border border-border bg-surface">
        <legend className="sr-only">Modules</legend>
        {PACKS.map((p) => (
          <label key={p.code} className={row}>
            <input
              type="checkbox"
              name="packs"
              value={p.code}
              checked={packs.includes(p.code)}
              onChange={(e) => toggle(p.code, e.target.checked)}
              className={box}
            />
            <span className="flex-1 text-body font-medium">{p.label}</span>
            <span className="num text-meta text-muted">{priceCents(MODULE_PRICE_CENTS)} HT</span>
          </label>
        ))}
        {groupOpen && (
          <label className={row}>
            <input
              type="checkbox"
              name="commitment"
              value="1"
              checked={commitment}
              // Engagement en cours : la case reste cochée jusqu'à la date anniversaire.
              onChange={(e) => setCommitment(engaged || e.target.checked)}
              className={box}
            />
            <span className="flex-1">
              <span className="block text-body font-medium">Tarif groupe, engagement d&apos;un an</span>
              <span className="block text-meta text-muted">
                Payé chaque mois, pour au moins deux établissements. Renouvelé à la date anniversaire du premier
                paiement.
              </span>
            </span>
            <span className="num text-meta font-semibold text-success">−{GROUP_DISCOUNT_PERCENT} %</span>
          </label>
        )}
      </fieldset>
      <div className="rounded-[var(--radius-card)] bg-surface-2 px-4 py-3" aria-live="polite" data-plan-total>
        {q ? (
          <>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="num text-2xl font-semibold">{priceLabel(q.ht)} HT</span>
              <span className="text-sm text-muted">par mois, soit {priceLabel(q.ttc)} TTC</span>
            </p>
            <p className="mt-1 text-meta text-muted">
              {q.formula === "complet"
                ? `Tous les modules (${priceCents(ALL_MODULES_PRICE_CENTS)} HT)`
                : pluriel(packs.length, "module")}{" "}
              pour {pluriel(billed, "établissement")}
              {commitment ? `, remise de ${priceLabel(q.discount)} comprise` : ", sans engagement"}.
              {q.formula === "complet" && packs.length < PACKS.length && " La formule complète revient moins cher."}
            </p>
            {charged && (
              <p className="mt-1 text-meta font-medium" data-a-payer-maintenant>
                Aujourd&apos;hui : environ {priceLabel(charged)} HT pour la fin du mois en cours.
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-muted">Cochez au moins un module.</p>
        )}
      </div>
    </ActionForm>
  );
}

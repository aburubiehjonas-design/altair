"use client";
import { useState } from "react";
import { Check, CreditCard, Landmark, Megaphone, PiggyBank, ShieldCheck, ShoppingCart, Users } from "lucide-react";
import { PACKS, type PackCode } from "@/lib/modules/packs";
import {
  ALL_MODULES_PRICE_CENTS,
  GROUP_DISCOUNT_PERCENT,
  MODULE_PRICE_CENTS,
  dueNow,
  priceCents,
  priceLabel,
  quote,
  type PaidMonth,
} from "@/lib/billing/pricing";
import { pluriel } from "@/lib/format/pluriel";
import { ActionForm, type FormState } from "@/components/ui/action-form";
import { buttonClass } from "@/components/ui/primitives";

const LOOK: Record<PackCode, { icon: typeof Users; tint: string; text: string }> = {
  haccp: {
    icon: ShieldCheck,
    tint: "bg-[var(--mod-haccp-soft)] text-[var(--mod-haccp)]",
    text: "Températures, nettoyage, traçabilité",
  },
  rh: { icon: Users, tint: "bg-[var(--mod-rh-soft)] text-[var(--mod-rh)]", text: "Planning, pointeuse, contrats" },
  achats: {
    icon: ShoppingCart,
    tint: "bg-[var(--mod-achats-soft)] text-[var(--mod-achats)]",
    text: "Commandes, stocks, fiches techniques",
  },
  marketing: {
    icon: Megaphone,
    tint: "bg-[var(--mod-marketing-soft)] text-[var(--mod-marketing)]",
    text: "Avis, réseaux sociaux, Google",
  },
  finance: {
    icon: PiggyBank,
    tint: "bg-[var(--mod-finance-soft)] text-[var(--mod-finance)]",
    text: "Bénéfice, charges, trésorerie",
  },
};

const tile =
  "relative flex cursor-pointer gap-3 rounded-tile border bg-surface p-4 transition-colors has-[:checked]:border-accent has-[:checked]:bg-accent-soft/40 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--ring)] border-border hover:border-border-strong";

/** Carte bancaire ou prélèvement SEPA : choisi ici, rempli sur la page sécurisée de Stripe. */
export function MethodChoice() {
  return (
    <fieldset>
      <legend className="mb-2 text-lead font-semibold">Comment payer</legend>
      <div className="grid gap-3 sm:grid-cols-2" data-moyens>
        {[
          {
            value: "sepa_debit",
            icon: Landmark,
            label: "Prélèvement SEPA",
            text: "Avec votre IBAN. Rien à refaire chaque mois, pas de carte qui expire.",
          },
          { value: "card", icon: CreditCard, label: "Carte bancaire", text: "Visa, Mastercard ou American Express." },
        ].map((m, i) => (
          <label key={m.value} className={tile}>
            <input type="radio" name="moyen" value={m.value} defaultChecked={!i} className="peer sr-only" />
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-btn bg-surface-2 text-accent">
              <m.icon className="h-5 w-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1 pr-6">
              <span className="block text-body font-semibold">
                {m.label}
                {!i && (
                  <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">
                    Conseillé
                  </span>
                )}
              </span>
              <span className="block text-meta text-muted">{m.text}</span>
            </span>
            <Mark round />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Repère de sélection en haut à droite d'une tuile (le champ d'origine reste lu par les lecteurs d'écran). */
const Mark = ({ round }: { round?: boolean }) => (
  <span
    aria-hidden
    className={`absolute right-3 top-3 grid h-5 w-5 place-items-center border border-border-strong bg-surface text-transparent peer-checked:border-accent peer-checked:bg-accent peer-checked:text-white ${round ? "rounded-full" : "rounded-md"}`}
  >
    <Check className="h-3.5 w-3.5" strokeWidth={3} />
  </span>
);

/** Choix des modules, avec le prix recalculé à chaque case et la remise de groupe appliquée toute seule. */
export function PlanForm({
  action,
  initialPacks,
  establishments,
  companies,
  firstPayment,
  savedMethod,
  disabled,
  paidMonth,
  live,
}: {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  initialPacks: PackCode[];
  establishments: number;
  /** Sociétés à relier : chacune donne son moyen de paiement. */
  companies: number;
  /** « le 22 juin 2027 » ou « aujourd'hui ». */
  firstPayment: string;
  /** Moyen de paiement déjà enregistré : aucune page de Stripe à ouvrir. */
  savedMethod: string | null;
  disabled: boolean;
  /** Mois déjà payé (abonnement actif) : sert à annoncer ce qui est débité tout de suite. */
  paidMonth: PaidMonth | null;
  live: boolean;
}) {
  const [packs, setPacks] = useState<PackCode[]>(initialPacks);
  const q = packs.length ? quote(packs, establishments) : null;
  const one = packs.length ? quote(packs, 1, q!.group) : null;
  const now = paidMonth && packs.length ? dueNow(paidMonth, packs, establishments) : null;
  const charged = now && !now.isZero() ? now : null;
  const same = live && packs.length === initialPacks.length && packs.every((p) => initialPacks.includes(p));
  const confirm = live
    ? charged
      ? `Enregistrer ces modules ? Environ ${priceLabel(charged)} HT, plus la TVA, sont débités maintenant pour la fin du mois en cours.`
      : "Enregistrer ces modules ? Rien n'est débité maintenant."
    : savedMethod && q
      ? `S'abonner pour ${priceLabel(q.ttc)} TTC par mois avec ${savedMethod} ? Premier paiement ${firstPayment}.`
      : undefined;
  const toggle = (code: PackCode, on: boolean) => setPacks((p) => (on ? [...p, code] : p.filter((x) => x !== code)));
  const submit = live ? "Enregistrer les modules" : savedMethod ? "M'abonner" : "Continuer vers le paiement";
  return (
    <ActionForm
      action={action}
      submit={submit}
      pending="Un instant…"
      buttonClass={`${buttonClass("primary")} w-full lg:ml-auto lg:flex lg:w-80 ${disabled || !q || same ? "max-lg:hidden lg:hidden" : ""}`}
      {...(confirm ? { confirm } : {})}
    >
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-6">
          <fieldset>
            <legend className="mb-2 text-lead font-semibold">{live ? "Mes modules" : "Choisir mes modules"}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {PACKS.map((p) => {
                const { icon: Icon, tint, text } = LOOK[p.code];
                return (
                  <label key={p.code} className={tile}>
                    <input
                      type="checkbox"
                      name="packs"
                      value={p.code}
                      checked={packs.includes(p.code)}
                      onChange={(e) => toggle(p.code, e.target.checked)}
                      className="peer sr-only"
                    />
                    <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-btn ${tint}`}>
                      <Icon className="h-5 w-5" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1 pr-6">
                      <span className="block text-body font-semibold">{p.label}</span>
                      <span className="block text-meta text-muted">{text}</span>
                      <span className="num mt-1 block text-meta font-semibold">
                        {priceCents(MODULE_PRICE_CENTS)} HT par mois
                      </span>
                    </span>
                    <Mark />
                  </label>
                );
              })}
              <button
                type="button"
                onClick={() => setPacks(PACKS.map((p) => p.code))}
                className="flex flex-col justify-center rounded-tile border border-dashed border-border-strong p-4 text-left hover:bg-surface-2"
              >
                <span className="text-body font-semibold">Prendre tous les modules</span>
                <span className="num text-meta text-muted">
                  {priceCents(ALL_MODULES_PRICE_CENTS)} HT au lieu de {priceCents(MODULE_PRICE_CENTS * PACKS.length)}
                </span>
              </button>
            </div>
          </fieldset>
          {!live && !savedMethod && !disabled && <MethodChoice />}
        </div>

        <div
          className="rounded-tile border border-border bg-surface p-5 lg:sticky lg:top-20"
          aria-live="polite"
          data-plan-total
        >
          <p className="text-meta font-semibold text-muted">{live ? "Prochain mois" : "Votre abonnement"}</p>
          {q && one ? (
            <>
              <p className="mt-1">
                <span className="num text-display font-bold tracking-[-0.03em]">{priceLabel(q.ht)}</span>{" "}
                <span className="text-sm text-muted">HT par mois</span>
              </p>
              <p className="num text-meta text-muted">soit {priceLabel(q.ttc)} TTC</p>
              <dl className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
                <Row label={q.formula === "complet" ? "Tous les modules" : pluriel(packs.length, "module")}>
                  {priceLabel(one.gross)}
                </Row>
                <Row label={pluriel(establishments, "établissement")}>× {establishments}</Row>
                {q.group && (
                  <Row label={`Remise groupe −${GROUP_DISCOUNT_PERCENT} %`} good>
                    −{priceLabel(q.discount)}
                  </Row>
                )}
                {!live && <Row label="Premier paiement">{firstPayment}</Row>}
                {charged && (
                  <Row label="Débité aujourd'hui, environ" strong>
                    <span data-a-payer-maintenant>{priceLabel(charged)} HT</span>
                  </Row>
                )}
              </dl>
              {establishments > 1 && (
                <p className="mt-3 text-meta text-muted">
                  {establishments} factures de {priceLabel(one.ttc)} TTC, une par établissement.
                </p>
              )}
              {companies > 1 && (
                <p className="mt-3 text-meta text-muted">
                  Vos {companies} sociétés paient chacune de leur côté. La remise s&apos;applique dès le deuxième
                  établissement abonné.
                </p>
              )}
              <p className="mt-3 text-meta text-muted">
                {live && !paidMonth
                  ? "Changez librement : rien n'est débité avant la fin de la période gratuite."
                  : live
                    ? "Un module ajouté se paie pour les jours restants du mois. Un module retiré reste ouvert jusqu'à la fin du mois payé."
                    : "Sans engagement, résiliable en un clic."}
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-muted">Cochez au moins un module.</p>
          )}
        </div>
      </div>
    </ActionForm>
  );
}

const Row = ({
  label,
  good,
  strong,
  children,
}: {
  label: string;
  good?: boolean;
  strong?: boolean;
  children: React.ReactNode;
}) => (
  <div className={`flex justify-between gap-3 ${good ? "text-success" : ""} ${good || strong ? "font-semibold" : ""}`}>
    <dt>{label}</dt>
    <dd className="num shrink-0 text-right">{children}</dd>
  </div>
);

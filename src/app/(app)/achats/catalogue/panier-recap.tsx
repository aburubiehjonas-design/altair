"use client";

import { Plus } from "lucide-react";

import { Money, formatEUR } from "@/lib/finance";

import { francoAmount } from "@/lib/purchasing/franco";

import { Alert, Button } from "@/components/ui/primitives";

import { cn } from "@/components/ui/cn";
import { type CartState } from "./actions";
import { BudgetBar, type PosteBudgetView } from "@/components/purchasing/budget-bar";
import { COST_CENTERS, COST_CENTER_LABELS, type CostCenter } from "@/lib/purchasing/cost-centers";

import { type CartGroup } from "./commun";
/** Ligne « Frais de livraison », absente quand il n'y en a pas. */
export function CartFees({ fees }: { fees: Money }) {
  if (fees.isZero()) return null;
  return (
    <li className="flex justify-between gap-3 text-meta text-muted" data-cart-fees>
      <span>Frais de livraison</span>
      <span className="num">{formatEUR(fees)}</span>
    </li>
  );
}

/** Récapitulatif du panier : total, poste, budget et envoi. */
export function CartSummary({
  groups,
  fees,
  total,
  poste,
  setPosteChoice,
  posteBudget,
  canManage,
  offline,
  s,
  badDate,
  email,
  setEmail,
  below,
  pending,
  submit,
  toValidate,
  francoAsk,
  setFrancoAsk,
  onClose,
}: {
  groups: CartGroup[];
  fees: Money;
  total: Money;
  poste: CostCenter;
  setPosteChoice: (c: CostCenter) => void;
  posteBudget: PosteBudgetView | undefined;
  canManage: boolean;
  offline: boolean;
  s: CartState;
  badDate: CartGroup | undefined;
  email: boolean;
  setEmail: (v: boolean) => void;
  /** Commandes sous le franco : elles attendent dans le panier. */
  below: CartGroup[];
  pending: boolean;
  submit: (send: boolean, onlyFranco?: boolean) => void;
  toValidate: boolean;
  francoAsk: boolean;
  setFrancoAsk: (v: boolean) => void;
  onClose: () => void;
}) {
  // Sans e-mail sur aucune fiche, rien ne part : « Valider et envoyer » faisait croire le fournisseur prévenu.
  const joignables = groups.filter((g) => g.s.email).length;
  return (
    <aside className="min-w-0 lg:sticky lg:top-[96px] lg:self-start">
      <div className="rounded-3xl border border-border bg-surface p-5 shadow-xs" data-cart-summary>
        <h3 className="text-lg font-bold">Récapitulatif</h3>
        <ul className="mt-3 space-y-2 border-b border-border pb-3 text-meta">
          {groups.map((g) => (
            <li key={g.s.id} className="flex justify-between gap-3">
              <span className="truncate text-accent">{g.s.name}</span>
              <span className="num">{formatEUR(g.ht)}</span>
            </li>
          ))}
          <CartFees fees={fees} />
        </ul>
        <div className="mt-3 flex items-baseline justify-between">
          <span className="text-sm font-semibold">Total HT</span>
          <span className="num text-3xl font-bold tracking-tight">{formatEUR(total)}</span>
        </div>
        {groups.length > 0 && (
          <div className="mt-4 space-y-3" data-cart-poste={poste}>
            <div className="grid grid-cols-4 gap-1" role="radiogroup" aria-label="Poste">
              {COST_CENTERS.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={poste === c}
                  onClick={() => setPosteChoice(c)}
                  data-poste={c}
                  className={cn(
                    "h-10 rounded-xl border text-meta font-semibold touch-manipulation",
                    poste === c
                      ? "border-accent bg-accent text-white"
                      : "border-border bg-surface text-fg hover:border-accent",
                  )}
                >
                  {COST_CENTER_LABELS[c]}
                </button>
              ))}
            </div>
            {posteBudget && <BudgetBar b={posteBudget} adding={total.toFixed()} />}
          </div>
        )}
        {canManage && groups.length > 0 && (
          <div className="mt-4 space-y-2">
            {offline && (
              <p
                className="rounded-lg bg-warning/10 px-3 py-2 text-meta font-medium text-warning"
                role="status"
                data-cart-offline
              >
                Sans réseau : le panier est gardé sur cet appareil. Validez-le dès que le réseau revient.
              </p>
            )}
            {s.status === "error" && s.message && <Alert tone="danger" title={s.message} />}
            {badDate && (
              <p className="text-xs text-danger">Choisissez une date de livraison possible pour {badDate.s.name}.</p>
            )}
            {joignables > 0 ? (
              <label className="flex items-center gap-2 text-xs text-muted">
                <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} data-cart-email />{" "}
                {joignables === groups.length
                  ? "Envoyer chaque bon par e-mail au fournisseur"
                  : `Envoyer les bons par e-mail (${joignables} fournisseur${joignables > 1 ? "s" : ""} sur ${groups.length})`}
              </label>
            ) : (
              <p className="text-xs text-muted" data-cart-a-transmettre>
                Aucun e-mail ne partira : après la validation, transmettez {groups.length > 1 ? "les bons" : "le bon"}{" "}
                vous-même.
              </p>
            )}
            {francoAsk && below.length > 0 ? (
              <div className="space-y-2 rounded-2xl border border-danger/25 bg-danger/5 p-3 text-meta" data-cart-franco>
                <p className="font-semibold text-danger">
                  Franco non atteint :{" "}
                  {below.length === groups.length
                    ? "aucune commande ne peut partir."
                    : `${below.length} commande${below.length > 1 ? "s" : ""} ne peu${below.length > 1 ? "vent" : "t"} pas partir.`}
                </p>
                <ul className="space-y-1">
                  {below.map((g) => (
                    <li key={g.s.id}>
                      {g.s.name} : encore {francoAmount(g.fst!.franco.unit, g.fst!.missing).replace(/ HT$/, "")} pour{" "}
                      {francoAmount(g.fst!.franco.unit, g.fst!.franco.min)}
                    </li>
                  ))}
                </ul>
                {below.length < groups.length && (
                  <>
                    <p className="text-muted">
                      Elle{below.length > 1 ? "s restent" : " reste"} dans le panier, en attente du franco.
                    </p>
                    <Button
                      type="button"
                      className="w-full"
                      disabled={pending || !!badDate}
                      onClick={() => submit(true, true)}
                      data-cart-send-franco
                    >
                      Valider les {groups.length - below.length} commande
                      {groups.length - below.length > 1 ? "s" : ""} au franco
                    </Button>
                  </>
                )}
                <Button type="button" variant="secondary" className="w-full" onClick={() => setFrancoAsk(false)}>
                  Compléter le panier
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                className="w-full"
                disabled={pending || !!badDate}
                onClick={() => (below.length ? setFrancoAsk(true) : submit(true))}
                data-cart-send
              >
                {pending
                  ? "Envoi…"
                  : toValidate
                    ? "Envoyer pour validation"
                    : email && joignables > 0
                      ? "Valider et envoyer"
                      : groups.length > 1
                        ? "Valider les commandes"
                        : "Valider la commande"}
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              disabled={pending || !!badDate}
              onClick={() => submit(false)}
            >
              Enregistrer en brouillon
            </Button>
          </div>
        )}
        <button
          type="button"
          onClick={() => onClose()}
          className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-border bg-surface text-sm font-semibold hover:bg-surface-2"
        >
          <Plus className="h-4 w-4" aria-hidden />
          Ajouter d&apos;autres produits
        </button>
        <p className="mt-2 text-center text-xs text-muted">
          {groups.length} commande{groups.length > 1 ? "s" : ""} fournisseur
        </p>
      </div>
    </aside>
  );
}

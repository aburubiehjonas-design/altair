"use client";
/** Carte d'un fournisseur dans le panier : les produits commandés, le commentaire et ce qui manque à sa fiche. */

import { unitCount } from "@/lib/format/quantite";

import Link from "next/link";

import { AlertCircle, Minus, Plus } from "lucide-react";

import { productIllustration } from "@/lib/purchasing/product-images";
import { formatEUR, formatUnitPrice } from "@/lib/finance";

import { ProductThumb } from "@/components/purchasing/module-header";

import { packOf, qtyOf } from "@/lib/purchasing/cart-packs";

import { type CartGroup, type RowActions, type SupplierOpts, step } from "./commun";

export function ProduitsDuPanier({ g, setLine }: { g: CartGroup; setLine: RowActions["setLine"] }) {
  return (
    <ul className="mt-3 divide-y divide-border">
      {g.lines.map(({ line, it, ht }) => {
        const off = it.offers.find((x) => x.supplierId === g.s.id)!;
        const pk = packOf(it, g.s.id);
        return (
          <li key={it.itemId} className="flex items-start gap-3 py-3" data-cart-line>
            <ProductThumb src={it.image} fallback={productIllustration(it.name, it.family)} />
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <p className="line-clamp-2 min-w-0 font-semibold leading-snug text-accent">{it.name}</p>
                <span className="num shrink-0 font-semibold">{formatEUR(ht)}</span>
              </div>
              <p className="truncate text-xs text-muted">
                {pk.size ? `${pk.label ?? "Colis"} de ${unitCount(pk.size, it.unit)}` : it.unit} ·{" "}
                <span className="num">
                  {formatUnitPrice(off.unitPriceHt)} / {it.unit}
                </span>
              </p>
              <div
                className="mt-2 inline-flex items-center gap-1 rounded-2xl border border-border bg-surface p-1"
                data-stepper
              >
                <button
                  type="button"
                  aria-label={`Un de moins : ${it.name}`}
                  onClick={() => setLine(it.itemId, g.s.id, step(line.amount, -1))}
                  className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 touch-manipulation"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-24 text-center leading-tight">
                  <span className="num block truncate text-body font-bold">
                    {unitCount(line.amount, pk.size ? (pk.label ?? "colis") : it.unit)}
                  </span>
                  {pk.size && (
                    <span className="num block truncate text-xs text-muted">
                      {unitCount(qtyOf(it, g.s.id, line.amount).toString(), it.unit)}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  aria-label={`Un de plus : ${it.name}`}
                  onClick={() => setLine(it.itemId, g.s.id, step(line.amount, 1))}
                  className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 touch-manipulation"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

type SetOpt = (sid: string, patch: Partial<SupplierOpts>) => void;

export function Commentaire({ g, o, setOpt }: { g: CartGroup; o: SupplierOpts; setOpt: SetOpt }) {
  return o.showComment || o.comment ? (
    <label className="mt-3 block text-meta font-medium">
      Commentaire pour {g.s.name}
      <textarea
        value={o.comment}
        maxLength={500}
        rows={2}
        onChange={(e) => setOpt(g.s.id, { comment: e.target.value })}
        className="mt-1 block w-full rounded-xl border border-border bg-field p-3 text-sm"
        placeholder="Ex. livrer par l'entrée de service"
        data-cart-comment
      />
    </label>
  ) : (
    <button
      type="button"
      onClick={() => setOpt(g.s.id, { showComment: true })}
      className="mt-3 inline-flex min-h-10 items-center gap-2 text-left text-meta font-semibold"
    >
      <Plus className="h-4 w-4 shrink-0" aria-hidden />
      Ajouter un commentaire
    </button>
  );
}

export function FicheIncomplete({ g }: { g: CartGroup }) {
  return (
    <>
      {g.s.noCustomerRef && (
        <p
          className="mt-3 flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/5 p-3 text-meta text-danger"
          data-cart-no-customer-ref
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0">
            <b>Numéro client manquant.</b>{" "}
            {g.s.refRequired
              ? "La commande restera en brouillon : votre restaurant exige ce numéro pour envoyer."
              : "Le bon indiquera « Code client : À communiquer »."}{" "}
            <Link href={`/fournisseurs/${g.s.id}`} className="underline">
              À saisir sur la fiche du fournisseur.
            </Link>
          </span>
        </p>
      )}
      {!g.s.email && (
        <p
          className="mt-3 flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/5 p-3 text-meta text-danger"
          data-cart-no-email
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0">
            <b>Pas d&apos;e-mail de commande.</b> Le bon ne partira pas tout seul :{" "}
            <Link href={`/fournisseurs/${g.s.id}`} className="underline">
              ajoutez l&apos;e-mail sur sa fiche
            </Link>
            {g.s.phone ? `, ou appelez le ${g.s.phone} après l'envoi` : ", ou transmettez le bon vous-même"}.
          </span>
        </p>
      )}
    </>
  );
}

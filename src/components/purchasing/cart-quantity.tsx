"use client";
import { deNom } from "@/lib/format/lieu";
import { useState } from "react";
import { typedQuantity } from "@/lib/purchasing/cart-sync";

/**
 * Quantité tapée dans Commander. Le texte en cours reste au champ : vide, il ne retire rien (la quantité d'avant revient
 * en quittant le champ) ; « 0 » retire le produit, en quittant le champ seulement.
 */
export function CartQuantity({
  name,
  amount,
  onAmount,
}: {
  name: string;
  amount: string;
  onAmount: (amount: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      aria-label={`Quantité ${deNom(name)}`}
      value={draft ?? amount.replace(".", ",")}
      inputMode="decimal"
      enterKeyHint="done"
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      onChange={(e) => {
        const text = e.target.value;
        if (!/^\d{0,7}([.,]\d{0,4})?$/.test(text)) return;
        setDraft(text);
        const v = typedQuantity(text);
        if (v) onAmount(v);
      }}
      onBlur={() => {
        if (draft !== null && /^0+([.,]0*)?$/.test(draft)) onAmount("0");
        setDraft(null);
      }}
      className="num h-12 w-14 min-w-0 rounded-2xl border border-border bg-field text-center text-base font-semibold"
    />
  );
}

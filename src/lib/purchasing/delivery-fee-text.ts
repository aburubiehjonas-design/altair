import { D, Money, formatEUR } from "@/lib/finance";

/** « 96 € », « 96,40 € » : les centimes nuls ne s'écrivent pas. L'espace avant € est insécable (C03-263). */
export const eurosCourts = (v: D) => formatEUR(Money.of(v)).replace(/,00(?=\s€)/, "");

export type FeeSupplier = {
  deliveryFeeMode: string;
  deliveryFeeFixed: string | null;
  deliveryFeePercent: string | null;
  deliveryFeeTiers: { from: string; fee: string }[] | null;
};

/**
 * Frais de livraison d'un fournisseur en clair ; null = donnée manquante. Mode « none » : aucun frais renseigné sur la fiche,
 * jamais présenté comme « offerts ». Sous le premier palier, aucun frais n'est compté (règle de `deliveryFee`).
 */
export function feeText(s: FeeSupplier): string | null {
  if (s.deliveryFeeMode === "fixed")
    return s.deliveryFeeFixed
      ? new D(s.deliveryFeeFixed).isZero()
        ? "Offerts"
        : `${formatEUR(Money.of(s.deliveryFeeFixed))} par livraison`
      : null;
  if (s.deliveryFeeMode === "percent")
    return s.deliveryFeePercent
      ? `${new D(s.deliveryFeePercent).times(100).toDecimalPlaces(2).toString().replace(".", ",")} % de la commande`
      : null;
  if (s.deliveryFeeMode !== "tiers") return "aucun renseigné";
  const tiers = (s.deliveryFeeTiers ?? []).map((t) => ({ from: new D(t.from), fee: new D(t.fee) }));
  if (!tiers.length) return null;
  if (tiers[0]!.from.gt(0)) tiers.unshift({ from: new D(0), fee: new D(0) });
  const fees = tiers.map((t) => t.fee);
  const max = D.max(...fees);
  if (max.isZero()) return "Offerts";
  const last = tiers.at(-1)!;
  const paid = fees.filter((f) => f.gt(0));
  // Payants au début, offerts au dernier palier : le montant à atteindre est ce qui aide à commander.
  if (last.fee.isZero() && paid.length === tiers.length - 1) {
    const min = D.min(...paid);
    const range = min.eq(max) ? eurosCourts(max) : `de ${eurosCourts(min)} à ${eurosCourts(max)}`;
    return `${range} sous ${eurosCourts(last.from)}, puis offerts`;
  }
  const min = D.min(...fees);
  return min.eq(max)
    ? `${eurosCourts(max)} par livraison`
    : `de ${eurosCourts(min)} à ${eurosCourts(max)} selon le montant`;
}

import { D } from "@/lib/finance";

type FeeSource = {
  deliveryFeeMode: string;
  deliveryFeeFixed: string | null;
  deliveryFeeTiers: { from: string; fee: string }[] | null;
};
const num = (v: string) => new D(v).toDecimalPlaces(2).toString().replace(".", ",");

/** Frais de livraison tels qu'affichés dans le formulaire : deux paliers « X € puis 0 € dès Y » = « offerts à partir de » (v0.300). */
export function feeForm(s?: FeeSource | null) {
  const t = s?.deliveryFeeTiers ?? [];
  if (
    s?.deliveryFeeMode === "tiers" &&
    t.length === 2 &&
    new D(t[0]!.from).isZero() &&
    new D(t[0]!.fee).gt(0) &&
    new D(t[1]!.fee).isZero() &&
    new D(t[1]!.from).gt(0)
  )
    return { mode: "free_from", amount: num(t[0]!.fee), freeFrom: num(t[1]!.from) };
  return {
    mode: s?.deliveryFeeMode ?? "none",
    amount: s?.deliveryFeeFixed ? num(s.deliveryFeeFixed) : "",
    freeFrom: "",
  };
}

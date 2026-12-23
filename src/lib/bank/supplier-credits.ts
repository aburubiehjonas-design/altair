/**
 * Avoirs fournisseurs dans la prévision de trésorerie (audit 360° Finance, C19-017) : fonction pure.
 * ALTAIR ne sait pas si un avoir sera remboursé ou déduit. Règle prudente : il diminue les factures encore à payer du même
 * fournisseur, de la plus proche échéance à la plus lointaine, et ne devient jamais une entrée d'argent. Le reste, sans
 * facture à diminuer, n'est pas compté : il est signalé.
 */
import { Money } from "@/lib/finance";

export interface OpenBill {
  id: string;
  /** Fournisseur : identifiant ALTAIR ou nom Pennylane. Vide : aucun avoir ne peut s'y rattacher. */
  supplier: string | null;
  due: string;
  /** Reste à payer TTC, positif. */
  amount: Money;
}
export interface OpenCredit {
  supplier: string | null;
  number: string | null;
  date: string;
  /** Montant TTC, positif. */
  amount: Money;
}

export function applySupplierCredits(bills: readonly OpenBill[], credits: readonly OpenCredit[]) {
  const key = (s: string | null) => s?.trim().toLocaleLowerCase("fr") || null;
  const rest = new Map(bills.map((b) => [b.id, b.amount]));
  /** Numéros des avoirs déduits, par facture. */
  const usedOn = new Map<string, string[]>();
  let used = Money.zero(),
    unused = Money.zero();
  const ordered = [...bills].sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id));
  for (const c of [...credits].sort((a, b) => a.date.localeCompare(b.date))) {
    let left = c.amount;
    const k = key(c.supplier);
    for (const b of k ? ordered.filter((x) => key(x.supplier) === k) : []) {
      if (left.isZero()) break;
      const open = rest.get(b.id)!;
      if (open.isZero()) continue;
      const part = left.compare(open) < 0 ? left : open;
      rest.set(b.id, open.sub(part));
      left = left.sub(part);
      used = used.add(part);
      usedOn.set(b.id, [...(usedOn.get(b.id) ?? []), c.number ?? "sans numéro"]);
    }
    unused = unused.add(left);
  }
  return { rest, usedOn, used, unused };
}

/** « · avoir A-12 déduit », à la suite du libellé d'une facture ; vide sans avoir. */
export const creditSuffix = (numbers: readonly string[] | undefined) =>
  numbers?.length
    ? ` · avoir${numbers.length > 1 ? "s" : ""} ${numbers.join(", ")} déduit${numbers.length > 1 ? "s" : ""}`
    : "";

/** Phrases affichées sous les chiffres : ce qui est déduit, ce qui ne l'est pas et pourquoi. */
export function creditNotes(r: { used: Money; unused: Money }): string[] {
  const eur = (m: Money) => `${m.round().toFixed().replace(".", ",")} €`;
  return [
    ...(r.used.isZero() ? [] : [`Avoirs fournisseurs déduits : ${eur(r.used)}.`]),
    ...(r.unused.isZero()
      ? []
      : [`Avoirs non comptés : ${eur(r.unused)}, sans facture à payer chez le même fournisseur.`]),
  ];
}

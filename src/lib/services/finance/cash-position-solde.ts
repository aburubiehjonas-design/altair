/** Trésorerie : solde des comptes, lu dans Pennylane ou, en secours, calculé sur les relevés importés. */

import { accord, pluriel } from "@/lib/format/pluriel";
import { Money } from "@/lib/finance";
import { listAccounts } from "@/lib/services/finance/bank";
import { type Rec, type Synced, type CashScope } from "@/lib/services/finance/cash-position-commun";

export async function readBalance(
  { ctx, establishmentId, dbx }: CashScope,
  banks: Rec[],
  connected: boolean,
  synced: Synced,
) {
  let balance: string | null = null;
  let balanceSource: "pennylane" | "releves" | "none" = "none";
  const balanceWarnings: string[] = [];
  const accounts: { name: string; balance: string | null; currency: string | null; source: string }[] = [];
  const altairAccounts = await listAccounts(ctx, establishmentId, {}, dbx);
  if (synced("bank_account") && banks.length) {
    const eurAccounts = banks.filter((b) => !b.currency || b.currency === "EUR");
    const unreadable = eurAccounts.filter((b) => b.amount === null);
    if (unreadable.length)
      balanceWarnings.push(
        `${pluriel(unreadable.length, "compte")} sans solde lisible : non ${accord(unreadable.length, "compté")}.`,
      );
    if (eurAccounts.length < banks.length)
      balanceWarnings.push(
        `${pluriel(banks.length - eurAccounts.length, "compte")} en devise étrangère non ${accord(banks.length - eurAccounts.length, "compté")}.`,
      );
    // Aucun solde lisible en euros : donnée manquante, jamais 0 € (C19-053).
    const readable = eurAccounts.filter((b) => b.amount !== null);
    balance = readable.length ? Money.sum(readable.map((b) => Money.of(b.amount!))).toFixed() : null;
    balanceSource = "pennylane";
    for (const b of banks)
      accounts.push({
        name: b.label ?? `Compte ${b.externalId}`,
        balance: b.amount,
        currency: b.currency,
        source: "Pennylane",
      });
  } else if (altairAccounts.length) {
    balance = Money.sum(altairAccounts.map((a) => Money.of(a.balance))).toFixed();
    balanceSource = "releves";
    balanceWarnings.push(
      connected
        ? "Secours : soldes non lus dans Pennylane (case « Comptes bancaires » non cochée sur la clé d'accès ?), solde calculé sur les relevés importés."
        : "Secours : solde calculé sur les relevés importés à la main.",
    );
    for (const a of altairAccounts)
      accounts.push({ name: a.account.name, balance: a.balance, currency: "EUR", source: "Relevés importés" });
  }
  return { balance, balanceSource, balanceWarnings, accounts, altairAccounts };
}

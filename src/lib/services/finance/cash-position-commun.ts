/** Trésorerie : lecture des pièces Pennylane et règles communes à toutes les parties de la prévision. */

import { and, asc, eq, gte, ne, or, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { awaitsProcessing } from "@/lib/pennylane/client";
import { type CategorySource, type TxMatch } from "@/lib/bank/cash-rules";
import { addDays } from "@/lib/reservations/rules";

export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
export const frDay = (iso: string) => iso.split("-").reverse().join("/");

/** Sept mois de transactions suffisent : 90 jours affichés, le reste pour reconnaître un loyer ou des cotisations trimestriels. */
export const TX_HISTORY_DAYS = 215;

/** Seules colonnes utiles (C12-033) : la pièce Pennylane complète pèse plusieurs Ko, et il y en a des dizaines de milliers. */
export function cashRecords(ctx: AccessContext, establishmentId: string, today: string, dbx: DB) {
  const R = schema.pennylaneRecords;
  return dbx
    .select({
      kind: R.kind,
      externalId: R.externalId,
      number: R.number,
      label: R.label,
      thirdParty: R.thirdParty,
      date: R.date,
      dueDate: R.dueDate,
      amount: R.amount,
      remaining: R.remaining,
      paymentStatus: R.paymentStatus,
      currency: R.currency,
      tax: R.tax,
      bankAccountRef: R.bankAccountRef,
      payDecision: R.payDecision,
      raw: sql<{
        payment_status: unknown;
        categories: unknown;
      }>`jsonb_build_object('payment_status', ${R.raw}->'payment_status', 'categories', ${R.raw}->'categories')`,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.establishmentId, establishmentId),
        or(ne(R.kind, "transaction"), gte(R.date, addDays(today, -TX_HISTORY_DAYS))),
      ),
    )
    .orderBy(asc(R.externalId));
}
export type Rec = Awaited<ReturnType<typeof cashRecords>>[number];
/**
 * À payer ou à encaisser. Une facture fournisseur « à traiter » dans Pennylane (19/12/2026) ou mise « En attente » par la
 * direction dans Finance › À payer (20/12/2026, l'API Pennylane ne donne pas son onglet « En attente ») n'entre pas dans
 * la prévision.
 */
export const isDue = (r: Rec) =>
  (r.paymentStatus === "unpaid" || r.paymentStatus === "partial") &&
  !(r.kind === "supplier_invoice" && (awaitsProcessing(r.raw) || r.payDecision === "hold"));
export const left = (r: Rec) => r.remaining ?? r.amount ?? "0";
/** Catégories données à la transaction dans Pennylane. */
export const txCategories = (r: { raw: Pick<Rec["raw"], "categories"> }) => {
  const cats = r.raw.categories;
  return Array.isArray(cats)
    ? (cats as { label?: unknown }[]).map((c) => (typeof c?.label === "string" ? c.label : "")).filter(Boolean)
    : [];
};

/** Vrai si la dernière lecture de cette sorte de pièces dans Pennylane a réussi. */
export type Synced = (k: "supplier_invoice" | "customer_invoice" | "transaction" | "bank_account") => boolean;

/** Restaurant, période et base lus par toutes les parties. */
export interface CashScope {
  ctx: AccessContext;
  establishmentId: string;
  today: string;
  /** Dernier jour de la prévision. */
  end: string;
  dbx: DB;
}

export interface CashTx {
  id: string;
  date: string;
  label: string | null;
  amount: string;
  category: string | null;
  categorySource: CategorySource;
  match: TxMatch | null;
  account: string | null;
}
export interface DueItem {
  date: string;
  amount: string;
  label: string;
  kind: "fournisseur" | "client" | "tva" | "prevu" | "habituel";
  overdue: boolean;
  source: string;
  estimated: boolean;
  ref: string | null;
}

/** TVA estimée d'une période de déclaration. */
export interface VatEstimate {
  period: { from: string; to: string };
  dueDate: string;
  collected: string | null;
  deductible: string | null;
  net: string | null;
  partial: boolean;
  warnings: string[];
}

/** Total d'une liste de montants. */
export const sum = (xs: { amount: string }[]) => Money.sum(xs.map((x) => Money.of(x.amount))).toFixed();

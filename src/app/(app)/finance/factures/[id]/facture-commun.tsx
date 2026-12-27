import { Money, formatEUR } from "@/lib/finance";
import type { invoiceDetail } from "@/lib/services/finance/invoice-detail";

export type InvoiceDetail = NonNullable<Awaited<ReturnType<typeof invoiceDetail>>>;

export const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
export const eur = (v: string | null) => (v ? formatEUR(Money.of(v)) : "Donnée manquante");
export const btn =
  "h-10 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-fg hover:border-border-strong hover:bg-surface-2";
export const primary = "h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-strong";

export function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
      <span className="text-muted">{label}</span>
      <span className="text-right font-medium text-fg">{children}</span>
    </div>
  );
}

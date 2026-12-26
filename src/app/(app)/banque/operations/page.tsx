import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import type { Metadata } from "next";
import Link from "next/link";
import { Link2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { BANK_CATEGORIES, bankCategoryLabel } from "@/lib/bank/rules";
import { listAccounts } from "@/lib/services/finance/bank";
import { listTransactions } from "@/lib/services/finance/bank-mouvements";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { CategorySelect } from "./category-select";
import { pluriel } from "@/lib/format/pluriel";
import { isCalendarDay } from "@/lib/format/date-heure";
import { PhoneMore } from "@/components/ui/phone-more";
import { pageParam, param } from "@/lib/web/params";

export const metadata: Metadata = { title: "Opérations bancaires" };
const day = (iso: string) => iso.split("-").reverse().join("/");
const one = param;

export default async function OperationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("bank.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const manage = hasPermission(s.ctx, "bank.manage");
  const f = {
    a: one(sp.a),
    c: one(sp.c),
    q: one(sp.q).slice(0, 60),
    from: isCalendarDay(one(sp.from)) ? one(sp.from) : "",
    to: isCalendarDay(one(sp.to)) ? one(sp.to) : "",
  };
  const page = pageParam(sp.p);
  const [accounts, list] = await Promise.all([
    listAccounts(s.ctx, est.id, { includeArchived: true }),
    listTransactions(s.ctx, {
      establishmentId: est.id,
      accountId: f.a || null,
      category: f.c || null,
      q: f.q,
      from: f.from || null,
      to: f.to || null,
      page,
    }),
  ]);
  const qs = (o: Record<string, string>) =>
    `/banque/operations?${new URLSearchParams({ e: est.id, ...Object.fromEntries(Object.entries({ ...f, ...o }).filter(([, v]) => v)) })}`;
  // Rien d'importé : ni zéros, ni filtres sans objet (C19-226).
  const filtered = !!(f.a || f.c || f.q || f.from || f.to);
  const nothing = list.total === 0 && !filtered;
  const field = "h-11 rounded-btn border border-border px-3 text-sm text-fg lg:h-10";
  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Opérations des relevés"
        actions={
          <EstablishmentPicker action="/banque/operations" establishments={scope.establishments} selected={est.id} />
        }
        meta={
          nothing
            ? undefined
            : `${pluriel(list.total, "opération")} · entrées ${formatEUR(Money.of(list.inflow))} · sorties ${formatEUR(Money.of(list.outflow))}`
        }
      />
      {!nothing && (
        <form
          method="get"
          action="/banque/operations"
          className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end"
        >
          <input type="hidden" name="e" value={est.id} />
          <label className="text-xs text-muted">
            Compte
            <select name="a" defaultValue={f.a} className={`${field} mt-1 block w-full`}>
              <option value="">Tous</option>
              {accounts.map((a) => (
                <option key={a.account.id} value={a.account.id}>
                  {a.account.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            Catégorie
            <select name="c" defaultValue={f.c} className={`${field} mt-1 block w-full`}>
              <option value="">Toutes</option>
              <option value="a_classer">À classer</option>
              {BANK_CATEGORIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            Du
            <input type="date" name="from" defaultValue={f.from} className={`${field} mt-1 block w-full`} />
          </label>
          <label className="text-xs text-muted">
            Au
            <input type="date" name="to" defaultValue={f.to} className={`${field} mt-1 block w-full`} />
          </label>
          <label className="col-span-2 text-xs text-muted sm:col-span-1">
            Libellé
            <input name="q" defaultValue={f.q} placeholder="Ex. URSSAF" className={`${field} mt-1 block w-full`} />
          </label>
          <button
            type="submit"
            className="col-span-2 h-11 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-4 text-sm sm:col-span-1 lg:h-10"
          >
            Filtrer
          </button>
        </form>
      )}
      {list.rows.length === 0 ? (
        <EmptyState title="Aucune opération">
          {filtered
            ? "Aucune ne correspond à ces filtres : élargissez les dates ou retirez un filtre."
            : "Importez un relevé de votre banque (CSV ou OFX) pour voir vos opérations."}
        </EmptyState>
      ) : (
        <Card className="p-0">
          <PhoneMore count={list.rows.length}>
            <ul className="divide-y divide-border">
              {list.rows.map((t) => {
                const neg = Money.of(t.amount).isNegative();
                return (
                  <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
                    <span className="shrink-0 text-xs text-muted num sm:w-20">{day(t.bookingDate)}</span>
                    <Link
                      href={`/banque/operations/${t.id}?e=${est.id}`}
                      className="min-w-0 flex-1 max-sm:basis-full hover:text-accent"
                    >
                      <span className="block break-words sm:truncate">{t.label}</span>
                      <span className="block text-xs text-muted">
                        {t.account}
                        {t.invoice ? (
                          <>
                            {" "}
                            · <Link2 className="inline h-3.5 w-3.5" aria-hidden /> {t.invoice.supplier}{" "}
                            {t.invoice.number}
                          </>
                        ) : (
                          ""
                        )}
                        {t.note ? ` · ${t.note}` : ""}
                      </span>
                    </Link>
                    {manage ? (
                      <CategorySelect id={t.id} value={t.category} negative={neg} locked={!!t.purchaseInvoiceId} />
                    ) : (
                      <span
                        className={`max-sm:order-last max-sm:basis-full text-xs ${t.category ? "text-muted" : "text-warning"}`}
                      >
                        {bankCategoryLabel(t.category)}
                      </span>
                    )}
                    <span className={`shrink-0 text-right font-semibold num sm:w-28 ${neg ? "" : "text-success"}`}>
                      {formatEUR(Money.of(t.amount))}
                    </span>
                  </li>
                );
              })}
            </ul>
          </PhoneMore>
        </Card>
      )}
      {list.pages > 1 && (
        <nav aria-label="Pages" className="mt-4 flex items-center justify-center gap-3 text-sm">
          {page > 1 && (
            <Link
              href={qs({ p: String(page - 1) })}
              className="rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 py-2"
            >
              Précédente
            </Link>
          )}
          <span className="text-muted">
            Page {page} sur {list.pages}
          </span>
          {page < list.pages && (
            <Link
              href={qs({ p: String(page + 1) })}
              className="rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 py-2"
            >
              Suivante
            </Link>
          )}
        </nav>
      )}
    </>
  );
}

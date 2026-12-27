/** Accueil Achats : démarrer, à faire maintenant, à valider, budgets, tuiles. */
import { pluriel } from "@/lib/format/pluriel";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { Check, ChevronRight, Clock } from "lucide-react";
import { budgetBoard, pendingApprovals } from "@/lib/services/purchasing/purchase-budgets";
import { budgetViews } from "@/components/purchasing/budget-views";
import { BudgetBar } from "@/components/purchasing/budget-bar";
import { ApprovalActions } from "@/components/purchasing/approval-actions";
import { COST_CENTER_LABELS } from "@/lib/purchasing/cost-centers";
import { formatEUR, Money } from "@/lib/finance";
import { MAX_BUDGETS } from "./accueil-gestes";
import type { Entree, Etape, Geste, Tuile } from "./accueil-gestes";

export function Demarrer({ start }: { start: Etape[] }) {
  return (
    <section aria-label="Démarrer" className="rounded-2xl border border-border bg-surface p-4" data-purchasing-start>
      <h2 className="text-lead font-semibold">Démarrer</h2>
      <ol className="mt-3 space-y-2">
        {start.map((st, i) => (
          <li
            key={st.title}
            className="flex flex-wrap items-center gap-3 rounded-xl px-1 py-1.5"
            data-start-step={i + 1}
            data-done={st.done || undefined}
          >
            <span
              className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold ${st.done ? "bg-success text-bg" : "bg-surface-2 text-muted"}`}
            >
              {st.done ? <Check className="h-4 w-4" aria-label="Fait" /> : i + 1}
            </span>
            <span className={`min-w-0 flex-1 font-semibold ${st.done ? "text-muted line-through" : ""}`}>
              {st.title}
            </span>
            {!st.done && st.links.length > 0 && (
              <div className="flex gap-2 max-sm:w-full max-sm:pl-10">
                {st.links.map((l) => (
                  <LienIci
                    key={l.href}
                    href={l.href}
                    className="inline-flex min-h-11 items-center rounded-btn bg-accent px-3 text-sm font-semibold text-white touch-manipulation"
                  >
                    {l.label}
                  </LienIci>
                ))}
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function AFaireMaintenant({ now, left }: { now: Geste[]; left: boolean }) {
  return (
    <section aria-label="À faire maintenant" className="space-y-2" data-home-now>
      <h2 className="text-lead font-semibold">À faire maintenant</h2>
      {now.map((t) => (
        <div
          key={t.key}
          className={`rounded-2xl border bg-surface shadow-xs ${t.tone ? "border-danger/40" : "border-border"}`}
        >
          <LienIci
            href={t.href}
            className="flex min-h-16 items-center gap-3 px-4 py-3 touch-manipulation"
            data-now-item
          >
            <span
              className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${t.tone ? "bg-danger/10 text-danger" : "bg-accent-soft text-accent"}`}
            >
              <t.icon className="h-5 w-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 break-words font-semibold" title={t.title}>
                {t.title}
              </span>
              {/* Tour 12 (v0.859) : un nom de restaurant de 80 caractères prenait 5 lignes ; 2 lignes au plus, texte
                      entier au survol. */}
              <span
                className={`flex items-start gap-1 text-sm ${t.tone ? "font-semibold text-danger" : "text-muted"}`}
                title={t.hint}
              >
                <Clock className="mt-[0.2rem] h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="line-clamp-2 min-w-0 break-words">{t.hint}</span>
              </span>
            </span>
            <ChevronRight className="h-5 w-5 text-muted" aria-hidden />
          </LienIci>
        </div>
      ))}
      {left && (
        <LienIci
          href="/achats/commandes"
          className="flex min-h-11 items-center justify-center rounded-2xl bg-surface-2 px-4 text-sm font-semibold text-accent touch-manipulation"
          data-now-left
        >
          D&apos;autres commandes attendent : tout voir
        </LienIci>
      )}
    </section>
  );
}

export function AValider({
  toApprove,
  canApprove,
  several,
}: {
  toApprove: Awaited<ReturnType<typeof pendingApprovals>>;
  canApprove: boolean;
  several: boolean;
}) {
  return (
    <section aria-label="À valider" className="space-y-2" data-home-approvals>
      <h2 className="text-lead font-semibold">
        À valider <span className="num text-muted">{toApprove.length}</span>
      </h2>
      {toApprove.map((a) => (
        <div
          key={a.id}
          className="flex flex-col gap-3 rounded-2xl border border-warning/40 bg-warning/5 p-4 sm:flex-row sm:items-center"
          data-approval={a.id}
        >
          <Link href={`/achats/commandes/${a.id}`} className="min-w-0 flex-1">
            <span className="block truncate font-semibold">
              {a.supplierName} · <span className="num">{formatEUR(Money.of(a.totalHt))}</span>
            </span>
            <span className="block text-xs text-muted">
              {[
                a.costCenter ? COST_CENTER_LABELS[a.costCenter] : null,
                a.requestedBy,
                several ? a.establishmentName : null,
                a.unpriced ? `hors ${pluriel(a.unpriced, "produit")} au prix à confirmer` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </Link>
          {canApprove && (
            <div className="sm:w-64">
              <ApprovalActions orderId={a.id} totalHt={a.totalHt} compact />
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

export function Budgets({
  withBudget,
  estName,
  total,
}: {
  withBudget: Awaited<ReturnType<typeof budgetBoard>>[];
  estName: Map<string, string>;
  /** Restaurants de la page : seuls les premiers sont lus ici. */
  total: number;
}) {
  return (
    <section
      aria-label="Budgets de la semaine"
      className="rounded-2xl border border-border bg-surface p-4 shadow-xs"
      data-home-budgets
    >
      {withBudget.map((b) => (
        <div key={b.establishmentId} className="space-y-3 [&+&]:mt-4">
          {withBudget.length > 1 && (
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              {estName.get(b.establishmentId)}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {budgetViews(b)
              .filter((v) => v.budget)
              .map((v) => (
                <BudgetBar key={v.costCenter} b={v} />
              ))}
          </div>
        </div>
      ))}
      {total > MAX_BUDGETS && (
        <p className="mt-3 text-xs text-muted" data-budgets-left>
          {MAX_BUDGETS} restaurants sur {total} lus ici. Choisissez un restaurant en haut de la page pour voir son
          budget.
        </p>
      )}
    </section>
  );
}

export function Tuiles({ tiles }: { tiles: Tuile[] }) {
  return (
    <section aria-label="Gestes du quotidien" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tiles.map((t) => (
        <LienIci
          key={t.href}
          href={t.href}
          className="lift flex min-h-28 flex-col justify-between gap-3 rounded-2xl border border-border bg-surface p-4 touch-manipulation"
          data-home-tile={t.title}
        >
          <span className="flex items-start justify-between">
            <t.icon className="h-5 w-5 text-[var(--mod-achats)]" aria-hidden />
            <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
          </span>
          <span>
            <span className="block text-body font-semibold">{t.title}</span>
            {t.value && <span className="num block text-2xl font-semibold leading-tight">{t.value}</span>}
            <span className={`block text-xs ${t.alert ? "font-semibold text-danger" : "text-muted"}`}>{t.hint}</span>
          </span>
        </LienIci>
      ))}
    </section>
  );
}

export function AutresPages({ more }: { more: Entree[] }) {
  return (
    <nav aria-label="Plus" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {more.map((t) => (
        <LienIci
          key={t.href}
          href={t.href}
          className="flex min-h-14 min-w-0 items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 shadow-xs hover:border-border-strong touch-manipulation"
        >
          <t.icon className="h-5 w-5 shrink-0 text-accent" aria-hidden />
          <span className="min-w-0 flex-1 text-sm font-semibold leading-tight">{t.title}</span>
          <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
        </LienIci>
      ))}
    </nav>
  );
}

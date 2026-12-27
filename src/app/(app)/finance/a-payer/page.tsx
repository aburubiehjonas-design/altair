import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import { ownKey } from "@/lib/web/params";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import {
  DUE_BUCKET_LABELS,
  payableTotals,
  payables,
  supplierCredits,
  unprocessedPayables,
  unreadPayables,
  type DueBucket,
  type Payable,
} from "@/lib/services/finance/payables";
import { Alert, Badge, EmptyState, PageHeader, Select } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { NeverReadAlert } from "@/components/finance/never-read";
import { neverReadInPennylane } from "@/lib/services/finance/pennylane-commun";
import { ConfirmForm } from "@/components/finance/confirm-form";
import { markPaidAction, payDecisionAction } from "./actions";

export const metadata: Metadata = { title: "À payer" };

const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "Sans échéance");
const todayParis = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const BUCKETS: DueBucket[] = ["retard", "semaine", "plus_tard", "sans_echeance"];
/** Site de Pennylane (le paiement se fait là-bas : l'API ne permet pas de payer un fournisseur). */
const PENNYLANE_APP = "https://app.pennylane.com";

function Tile({ label, value, sub, tone }: { label: string; value: Money; sub?: string; tone?: "danger" | "warning" }) {
  return (
    <div className="rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs">
      <p className="text-meta font-medium text-muted">{label}</p>
      <p
        className={cn(
          "num mt-1 text-h3 font-bold leading-none tracking-[-0.03em] sm:text-h2",
          tone === "danger" && !value.isZero()
            ? "text-danger"
            : tone === "warning" && !value.isZero()
              ? "text-warning"
              : "text-fg",
        )}
      >
        {formatEUR(value)}
      </p>
      {sub && <p className="mt-1 text-xs text-muted">{sub}</p>}
    </div>
  );
}

/** Résultat d'une écriture dans Pennylane (codes fixes). */
const PL_MESSAGES: Record<string, { ok: boolean; text: string }> = {
  non_confirme: { ok: false, text: "Geste non confirmé : rien n'a été changé dans Pennylane." },
  payee: { ok: true, text: "Facture marquée payée dans Pennylane." },
  lecture_seule: {
    ok: false,
    text: "Clé Pennylane en lecture seule : créez une clé « Lecture et écriture » dans Pennylane, puis collez-la dans ALTAIR.",
  },
  refusee: { ok: false, text: "Pennylane refuse ce changement pour cette facture." },
  erreur: {
    ok: false,
    text: "Pennylane n'a pas répondu. Vérifiez dans Pennylane si le changement est passé avant de réessayer.",
  },
};

function Decision({ p, canManage, back }: { p: Payable; canManage: boolean; back: string }) {
  const hidden = (
    <>
      <input type="hidden" name="id" value={p.id} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  if (!canManage)
    return (
      <Badge tone={p.decision === "pay" ? "success" : "danger"}>
        {p.decision === "pay" ? "Bon à payer" : "En attente"}
      </Badge>
    );
  if (p.decision === "pay")
    return (
      <form action={payDecisionAction} className="flex items-center gap-1.5">
        <FormPending />
        {hidden}
        <input type="hidden" name="decision" value="hold" />
        <Badge tone="success">Bon à payer</Badge>
        <button
          type="submit"
          className="inline-flex min-h-9 items-center text-xs font-medium text-muted underline-offset-2 hover:text-danger hover:underline"
        >
          Mettre en attente
        </button>
      </form>
    );
  return (
    <form action={payDecisionAction} className="flex items-center gap-1.5">
      <FormPending />
      {hidden}
      <input type="hidden" name="decision" value="pay" />
      <Badge tone="danger">En attente</Badge>
      <button
        type="submit"
        className="inline-flex min-h-9 items-center text-xs font-medium text-muted underline-offset-2 hover:text-success hover:underline"
      >
        Remettre à payer
      </button>
    </form>
  );
}

function Row({
  p,
  canManage,
  canWrite,
  multi,
  names,
  back,
}: {
  p: Payable;
  canManage: boolean;
  canWrite: boolean;
  multi: boolean;
  names: Map<string, string>;
  back: string;
}) {
  return (
    <li
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-border/70 px-1 py-3 last:border-0"
      data-payable={p.decision}
    >
      <div className="min-w-0 flex-1 basis-56">
        <p className="truncate font-semibold text-fg">{p.supplier ?? "Fournisseur inconnu"}</p>
        <p className="text-xs text-muted">
          {p.number ? `N° ${p.number} · ` : ""}
          {multi ? `${names.get(p.establishmentId) ?? ""} · ` : ""}échéance {day(p.dueDate)}
          {p.daysLate ? <span className="font-semibold text-danger"> · {p.daysLate} j de retard</span> : null}
        </p>
      </div>
      <p className="num text-sm font-semibold sm:w-28 sm:text-right">
        {formatEUR(p.remainingTtc)}
        <span className="block text-xs font-normal text-muted">TTC</span>
      </p>
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-64 sm:justify-end">
        {p.paymentDetail ? (
          <Badge tone={p.onItsWay ? "info" : "warning"}>{p.paymentDetail}</Badge>
        ) : (
          <Decision p={p} canManage={canManage} back={back} />
        )}
        {p.decision === "hold" && p.decisionReason && (
          <span className="basis-full text-xs text-muted sm:text-right">{p.decisionReason}</span>
        )}
        {canWrite && !p.onItsWay && (
          <ConfirmForm
            action={markPaidAction}
            className="basis-full sm:text-right"
            message="La facture sera marquée payée dans Pennylane (chèque, espèces) et sortira de « À payer »."
            confirmLabel="Marquer payée"
          >
            <input type="hidden" name="id" value={p.id} />
            <input type="hidden" name="back" value={back} />
            <button
              type="submit"
              className="inline-flex min-h-9 items-center text-xs font-medium text-muted underline-offset-2 hover:text-success hover:underline"
            >
              Payée hors Pennylane
            </button>
          </ConfirmForm>
        )}
      </div>
    </li>
  );
}

const ROWS_PER_BUCKET = 50;

export default async function PayablesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const [list, credits, unprocessed, neverRead, unread] = await Promise.all([
    scope.error ? [] : payables(s.ctx, scope.establishmentIds, todayParis()),
    // Audit FI-13 : les avoirs fournisseurs pas encore utilisés se déduisent de ce qui reste à payer.
    scope.error ? [] : supplierCredits(s.ctx, scope.establishmentIds),
    // Factures « à traiter » dans Pennylane : hors totaux, comme dans Pennylane, mais signalées (v0.634.10).
    scope.error ? null : unprocessedPayables(s.ctx, scope.establishmentIds),
    neverReadInPennylane(s.ctx, scope.establishmentIds),
    scope.error ? [] : unreadPayables(s.ctx, scope.establishmentIds),
  ]);
  const t = payableTotals(list);
  const creditTotal = Money.sum(credits.map((c) => c.amountTtc));
  const unknown = neverRead.length > 0 && neverRead.length === scope.establishmentIds.length;
  const canManage = hasPermission(s.ctx, "bank.manage");
  const canWrite = hasPermission(s.ctx, "pennylane.write");
  const names = new Map(scope.establishments.map((e) => [e.id, e.name] as const));
  const back = `/finance/a-payer?e=${encodeURIComponent(scope.selection)}`;
  const multi = scope.establishmentIds.length > 1;
  const plKey = ownKey(PL_MESSAGES, sp.pl);
  const pl = plKey ? PL_MESSAGES[plKey]! : null;
  const showAll = sp.tout === "1";

  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="À payer"
        description="Vos factures fournisseurs par échéance. Le paiement se fait dans Pennylane."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            {scope.establishments.length > 1 && (
              <form method="get" action="/finance/a-payer" className="flex items-end gap-2">
                <Select
                  name="e"
                  defaultValue={scope.selection}
                  className="h-9 min-w-48 text-meta"
                  aria-label="Établissement"
                >
                  <option value="all">Tous les établissements</option>
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
                <button
                  type="submit"
                  className="h-10 shrink-0 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2"
                >
                  Voir
                </button>
              </form>
            )}
            <Link
              href="/finance/a-payer/fournisseurs-prevenus"
              className="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2"
            >
              Fournisseurs prévenus
            </Link>
            <a
              href={PENNYLANE_APP}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong"
            >
              Payer dans Pennylane
            </a>
          </div>
        }
      />
      {pl && (
        <div className="mb-4">
          <Alert tone={pl.ok ? "success" : "warning"} title={pl.text} />
        </div>
      )}
      <NeverReadAlert
        names={neverRead.map((id) => names.get(id) ?? "")}
        all={unknown}
        what="les factures"
        canConnect={hasPermission(s.ctx, "bank.view")}
      />
      {unprocessed && unprocessed.count > 0 && (
        <p className="mb-4 text-sm text-muted" data-section="payable-unprocessed">
          {unprocessed.count} facture{unprocessed.count > 1 ? "s" : ""} « à traiter » dans Pennylane (
          {formatEUR(unprocessed.totalTtc)}) ne {unprocessed.count > 1 ? "sont" : "est"} pas comptée
          {unprocessed.count > 1 ? "s" : ""} ici, comme dans Pennylane : passez-les « à payer » ou « payée » dans
          Pennylane.
        </p>
      )}
      {unread.map((note) => (
        <p key={note} className="mb-4 text-sm text-warning" data-section="payable-unread">
          {note}
        </p>
      ))}
      {!unknown && (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4" data-section="payable-tiles">
          <Tile
            label="En retard"
            value={t.late}
            sub={t.lateCount ? `${t.lateCount} facture${t.lateCount > 1 ? "s" : ""}` : undefined}
            tone="danger"
          />
          <Tile label="Cette semaine" value={t.week} />
          <Tile
            label="En attente"
            value={t.held}
            sub={t.heldCount ? `${t.heldCount} facture${t.heldCount > 1 ? "s" : ""}` : undefined}
            tone="warning"
          />
          <Tile
            label="Total bon à payer"
            value={t.total}
            sub={credits.length ? `${formatEUR(t.total.sub(creditTotal))} après avoirs` : undefined}
          />
        </div>
      )}
      {credits.length > 0 && (
        <section className="mb-5" data-section="supplier-credits">
          <h2 className="mb-2 text-lead font-semibold text-fg">Avoirs à déduire · {formatEUR(creditTotal)}</h2>
          <ul className="rounded-[var(--radius-card)] border border-border bg-surface px-4">
            {credits.slice(0, showAll ? credits.length : ROWS_PER_BUCKET).map((c) => (
              <li
                key={c.id}
                className="flex items-center justify-between gap-3 border-t border-border/70 py-2 text-sm first:border-0"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-fg">{c.supplier ?? "Fournisseur"}</p>
                  <p className="text-xs text-muted">
                    Avoir{c.number ? ` ${c.number}` : ""} · {day(c.date)}
                    {multi ? ` · ${names.get(c.establishmentId) ?? ""}` : ""}
                  </p>
                </div>
                <span className="num font-semibold text-success">−{formatEUR(c.amountTtc)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {list.length ? (
        BUCKETS.map((b) => {
          const all = list.filter((p) => p.bucket === b);
          if (!all.length) return null;
          // Test de charge 20 restaurants (v0.468) : 50 factures par échéance, le reste sur demande (page légère sur téléphone).
          const rows = showAll ? all : all.slice(0, ROWS_PER_BUCKET);
          return (
            <section key={b} id={b} className="mb-5" data-bucket={b}>
              <h2 className={cn("mb-2 text-sm font-semibold", b === "retard" ? "text-danger" : "text-fg")}>
                {DUE_BUCKET_LABELS[b]}
              </h2>
              <ul className="rounded-[var(--radius-card)] border border-border bg-surface px-4">
                {rows.map((p) => (
                  <Row
                    key={p.id}
                    p={p}
                    canManage={canManage}
                    canWrite={canWrite}
                    multi={multi}
                    names={names}
                    back={back}
                  />
                ))}
              </ul>
              {rows.length < all.length && (
                <Link
                  href={`${back}&tout=1#${b}`}
                  className="mt-2 inline-block text-sm font-medium text-accent hover:underline"
                >
                  Voir les {all.length} factures
                </Link>
              )}
            </section>
          );
        })
      ) : unknown ? null : (
        <EmptyState title="Rien à payer">
          {unprocessed?.count
            ? "Aucune facture « à payer » dans Pennylane."
            : "Toutes les factures lues dans Pennylane sont payées."}{" "}
          <LienIci href="/finance/factures" className="font-medium text-accent hover:underline">
            Factures
          </LienIci>
        </EmptyState>
      )}
    </>
  );
}

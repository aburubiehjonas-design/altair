import { KeptSelect } from "@/components/ui/kept-select";
import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import { ownKey } from "@/lib/web/params";
import Link from "next/link";
import { LienIci } from "@/components/ui/lien-ici";
import { FilterChips } from "@/components/ui/filter-chips";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { formatEUR, type Money } from "@/lib/finance";
import {
  INVOICE_STATE_LABELS,
  invoiceBoard,
  invoiceTotals,
  type InvoiceRow,
  type InvoiceState,
} from "@/lib/services/finance/invoice-board";
import { Alert, Badge, EmptyState, PageHeader } from "@/components/ui/primitives";
import { ScopeFilter } from "@/components/shell/period-filter";
import { cn } from "@/components/ui/cn";
import { DISPUTE_REASONS, type DisputeReason } from "@/lib/services/finance/pennylane-write";
import { loadScope } from "../../scope-data";
import { NeverReadAlert } from "@/components/finance/never-read";
import { neverReadInPennylane } from "@/lib/services/finance/pennylane-commun";
import { ConfirmForm } from "@/components/finance/confirm-form";
import { disputeAction } from "./actions";

export const metadata: Metadata = { title: "Factures" };

const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const eur = (m: Money | null) => (m ? formatEUR(m) : <span className="text-xs text-muted">Donnée manquante</span>);
const TONE: Record<InvoiceState, "warning" | "danger" | "info" | "neutral" | "success"> = {
  ecart: "warning",
  doublon: "danger",
  sans_commande: "neutral",
  a_verifier: "neutral",
  avoir: "info",
  traite: "neutral",
  conforme: "success",
};
const FILTERS: { key: "" | "ecart" | "sans_commande" | "a_verifier" | "conforme"; label: string }[] = [
  { key: "", label: "Toutes" },
  { key: "ecart", label: "Écarts" },
  { key: "sans_commande", label: "Sans commande" },
  { key: "a_verifier", label: "À vérifier" },
  { key: "conforme", label: "Conformes" },
];

function Tile({
  label,
  value,
  tone,
  href,
  active,
}: {
  label: string;
  value: React.ReactNode;
  tone?: "warning" | "success";
  href: string;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={cn(
        "rounded-[var(--radius-card)] border bg-surface p-4 shadow-xs hover:border-border-strong",
        active ? "border-accent/50" : "border-border",
      )}
    >
      <p className="text-meta font-medium text-muted">{label}</p>
      <p
        className={cn(
          "num mt-1 text-h3 font-bold sm:text-h2 leading-none tracking-[-0.03em]",
          tone === "warning" ? "text-warning" : tone === "success" ? "text-success" : "text-fg",
        )}
      >
        {value}
      </p>
    </Link>
  );
}

/** Une facture : fournisseur, numéro, montant, commande reliée et état, sur une ligne (empilée sur téléphone). */
/** Résultat d'une écriture dans Pennylane (codes fixes : aucun texte venu de l'adresse n'est affiché). */
const PL_MESSAGES: Record<string, { ok: boolean; text: string }> = {
  deposee: { ok: true, text: "Facture déposée dans Pennylane." },
  contestee: { ok: true, text: "Facture contestée dans Pennylane." },
  refusee_doublon: { ok: true, text: "Facture refusée dans Pennylane (en double)." },
  retiree: { ok: true, text: "Contestation retirée dans Pennylane." },
  pas_electronique: {
    ok: false,
    text: "Ce n'est pas une facture électronique : Pennylane ne permet pas de la contester. Écrivez au fournisseur.",
  },
  lecture_seule: {
    ok: false,
    text: "Clé Pennylane en lecture seule : créez une clé « Lecture et écriture » dans Pennylane, puis collez-la dans ALTAIR.",
  },
  refusee: {
    ok: false,
    text: "Pennylane refuse ce changement : facture déjà payée, archivée, déjà traitée, ou hors facturation électronique.",
  },
  erreur: {
    ok: false,
    text: "Pennylane n'a pas répondu. Vérifiez dans Pennylane si le changement est passé avant de réessayer.",
  },
};

/** Motif proposé pour une contestation, d'après la raison de l'écart. */
function suggested(r: InvoiceRow): DisputeReason {
  if (/port|franco/i.test(r.reason ?? "")) return "incorrect_billed_item";
  return /quantit/i.test(r.reason ?? "") && !/prix/i.test(r.reason ?? "")
    ? "incorrect_billed_quantity"
    : "incorrect_unit_prices";
}

const smallBtn =
  "h-9 rounded-lg border border-border bg-surface px-3 text-xs font-semibold text-fg hover:border-border-strong hover:bg-surface-2";

/**
 * Agir dans Pennylane (lot 6, audit F-06/F-07) : seulement sur une facture électronique, toujours en deux temps
 * (le bouton ouvre la confirmation qui dit que le fournisseur sera prévenu), jamais automatique.
 */
function Dispute({ r, back }: { r: InvoiceRow; back: string }) {
  const hidden = (
    <>
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  if (r.eInvoiceStatus === "disputed" || r.eInvoiceStatus === "refused")
    return (
      <div className="flex basis-full flex-wrap items-center gap-2 sm:justify-end">
        <span className="text-xs font-semibold text-warning">
          {r.eInvoiceStatus === "refused" ? "Refusée dans Pennylane" : "Contestée dans Pennylane"}
        </span>
        {r.eInvoiceStatus === "disputed" && (
          <ConfirmForm
            action={disputeAction}
            message="La contestation sera retirée dans Pennylane : la facture redevient normale."
            confirmLabel="Retirer"
          >
            {hidden}
            <input type="hidden" name="action" value="approve" />
            <button type="submit" className="text-xs font-semibold text-accent hover:underline">
              Retirer la contestation
            </button>
          </ConfirmForm>
        )}
      </div>
    );
  if (!r.eInvoice)
    return (
      <span className="basis-full text-xs text-muted sm:text-right" data-no-einvoice>
        Facture papier ou PDF : à signaler au fournisseur.
      </span>
    );
  const duplicate = r.state === "doublon";
  return (
    <details className="basis-full sm:text-right" data-dispute>
      <summary className="inline-flex cursor-pointer list-none text-xs font-semibold text-accent hover:underline">
        {duplicate ? "Refuser dans Pennylane" : "Contester dans Pennylane"}
      </summary>
      <form
        action={disputeAction}
        className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-surface-2 p-2 sm:justify-end"
      >
        <FormPending />
        {hidden}
        {/* Le panneau ouvert est la confirmation : il dit que le fournisseur sera prévenu. */}
        <input type="hidden" name="confirm" value="1" />
        {duplicate ? (
          <input type="hidden" name="action" value="refuse_duplicate" />
        ) : (
          <>
            <input type="hidden" name="action" value="dispute" />
            <KeptSelect
              name="reason"
              defaultValue={suggested(r)}
              aria-label="Motif"
              className="h-9 rounded-lg border border-border bg-surface px-2 text-xs"
            >
              {DISPUTE_REASONS.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.label}
                </option>
              ))}
            </KeptSelect>
          </>
        )}
        <span className="basis-full text-xs text-muted">Le fournisseur sera prévenu par Pennylane.</span>
        <button type="submit" className={smallBtn}>
          {duplicate ? "Confirmer : facture en double" : "Confirmer la contestation"}
        </button>
      </form>
    </details>
  );
}

function Row({
  r,
  multi,
  names,
  canCredit,
  canDispute,
  back,
}: {
  r: InvoiceRow;
  multi: boolean;
  names: Map<string, string>;
  canCredit: boolean;
  canDispute: boolean;
  back: string;
}) {
  return (
    <li
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-border/70 px-1 py-3 last:border-0"
      data-invoice={r.state}
    >
      <div className="min-w-0 flex-1 basis-56">
        <Link
          href={`/finance/factures/${r.id}`}
          className="block truncate font-semibold text-fg hover:text-accent hover:underline"
        >
          {r.supplier ?? "Fournisseur inconnu"}
        </Link>
        <p className="text-xs text-muted">
          {r.number ? `N° ${r.number} · ` : ""}
          {day(r.date)}
          {multi ? ` · ${names.get(r.establishmentId) ?? ""}` : ""}
        </p>
      </div>
      <p className="num text-sm sm:w-28 sm:text-right">
        {eur(r.amountTtc)}
        <span className="block text-xs text-muted">TTC</span>
      </p>
      <div className="w-36 text-sm">
        {r.order ? (
          <Link
            href={`/achats/commandes/${r.order.id}`}
            className="whitespace-nowrap font-medium text-accent hover:underline"
          >
            {r.order.number ?? "Commande"}
          </Link>
        ) : (
          <span className="hidden text-xs text-muted sm:inline">—</span>
        )}
        {r.order && <span className="block text-xs text-muted">Livrée le {day(r.order.date)}</span>}
      </div>
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-60 sm:justify-end">
        {r.gapHt && r.state === "ecart" && (
          <span className="num text-sm font-semibold text-warning">+{formatEUR(r.gapHt)} HT</span>
        )}
        <Badge tone={TONE[r.state]} title={r.reason ?? undefined}>
          {INVOICE_STATE_LABELS[r.state]}
        </Badge>
        {r.reason && r.state !== "conforme" && (
          <span className="basis-full text-xs text-muted sm:text-right">{r.reason}</span>
        )}
        {r.state === "ecart" && r.order && canCredit && (
          <Link
            href={`/achats/avoirs/nouvelle?commande=${r.order.id}`}
            className="basis-full text-xs font-semibold text-accent hover:underline sm:text-right"
          >
            Demander l&apos;avoir
          </Link>
        )}
        {(r.state === "ecart" || r.state === "doublon") && canDispute && <Dispute r={r} back={back} />}
      </div>
    </li>
  );
}

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const filter = FILTERS.find((f) => f.key === (Array.isArray(sp.voir) ? sp.voir[0] : sp.voir))?.key ?? "";
  const canPurchases = hasPermission(s.ctx, "purchases.view");
  const board = canPurchases && !scope.error ? await invoiceBoard(s.ctx, scope.establishmentIds, scope.period) : null;
  const rows = board?.rows ?? [];
  const t = invoiceTotals(rows);
  const shown = rows.filter(
    (r) => !filter || (filter === "ecart" ? r.state === "ecart" || r.state === "doublon" : r.state === filter),
  );
  // Une période longue compte des milliers de factures : les 100 premières, le reste sur demande (comme À payer).
  const visible = sp.tout === "1" ? shown : shown.slice(0, 100);
  const q = (voir: string) =>
    `/finance/factures?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to, ...(voir ? { voir } : {}) })}`;
  const names = new Map(scope.establishments.map((e) => [e.id, e.name] as const));
  const neverRead = await neverReadInPennylane(s.ctx, scope.establishmentIds);
  const unknown = neverRead.length > 0 && neverRead.length === scope.establishmentIds.length;
  const back = q(filter);
  const plKey = ownKey(PL_MESSAGES, sp.pl);
  const pl = plKey ? PL_MESSAGES[plKey]! : null;

  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Factures"
        description="Chaque facture Pennylane reliée à sa commande."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {hasPermission(s.ctx, "pennylane.write") && (
              <LienIci
                href="/finance/factures/deposer"
                className="inline-flex h-10 items-center rounded-lg bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-strong"
              >
                Déposer une facture
              </LienIci>
            )}
            <ScopeFilter
              action="/finance/factures"
              establishments={scope.establishments}
              selected={scope.selection}
              from={scope.period.from}
              to={scope.period.to}
              hidden={filter ? { voir: filter } : undefined}
            />
          </div>
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      {pl && (
        <div className="mb-4">
          <Alert tone={pl.ok ? "success" : "warning"} title={pl.text} />
        </div>
      )}
      {!canPurchases && (
        <Alert tone="warning" title="Il faut aussi le droit « Achats » pour relier les factures aux commandes." />
      )}
      <NeverReadAlert
        names={neverRead.map((id) => names.get(id) ?? "")}
        all={unknown}
        what="les factures"
        canConnect={hasPermission(s.ctx, "bank.view")}
      />
      {board && !unknown && (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4" data-section="invoice-tiles">
            <Tile
              label="À récupérer"
              value={formatEUR(t.toRecover)}
              tone={t.toRecover.isZero() ? undefined : "warning"}
              href={q("ecart")}
              active={filter === "ecart"}
            />
            <Tile
              label="Écarts"
              value={t.ecart}
              tone={t.ecart ? "warning" : undefined}
              href={q("ecart")}
              active={filter === "ecart"}
            />
            <Tile
              label="Sans commande"
              value={t.sansCommande}
              href={q("sans_commande")}
              active={filter === "sans_commande"}
            />
            <Tile
              label="Conformes"
              value={`${t.conforme} / ${t.total}`}
              tone="success"
              href={q("conforme")}
              active={filter === "conforme"}
            />
          </div>
          <FilterChips
            label="Filtrer les factures"
            active={filter}
            items={FILTERS.map((f) => ({ key: f.key, label: f.label, href: q(f.key) }))}
          />
          {shown.length ? (
            <>
              <ul
                className="rounded-[var(--radius-card)] border border-border bg-surface px-4"
                data-section="invoice-list"
              >
                {visible.map((r) => (
                  <Row
                    key={r.id}
                    r={r}
                    multi={scope.establishmentIds.length > 1}
                    names={names}
                    canCredit={hasPermission(s.ctx, "purchases.manage")}
                    canDispute={hasPermission(s.ctx, "pennylane.write")}
                    back={back}
                  />
                ))}
              </ul>
              {visible.length < shown.length && (
                <Link
                  href={`${back}&tout=1`}
                  className="mt-2 inline-block text-sm font-medium text-accent hover:underline"
                  data-show-all
                >
                  Voir les {shown.length} factures
                </Link>
              )}
            </>
          ) : (
            <EmptyState
              title={rows.length ? "Aucune facture dans ce filtre" : "Aucune facture Pennylane sur la période"}
            >
              {rows.length || !hasPermission(s.ctx, "bank.view") ? null : (
                <LienIci href="/banque/pennylane" className="font-medium text-accent hover:underline">
                  Pennylane
                </LienIci>
              )}
            </EmptyState>
          )}
          {board.truncated && (
            <p className="mt-2 text-xs text-muted">
              Beaucoup de commandes sur la période : réduisez les dates pour tout relier.
            </p>
          )}
        </>
      )}
    </>
  );
}

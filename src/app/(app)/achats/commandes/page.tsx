import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Clock, Mail, Plus, Search } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { COST_CENTER_LABELS, isCostCenter } from "@/lib/purchasing/cost-centers";
import { ORDER_STATUS_LABELS, listOrders, orderCounts, type OrderStatus } from "@/lib/services/purchasing/orders";
import { listOrderTemplates } from "@/lib/services/purchasing/order-templates";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { Money, formatEUR } from "@/lib/finance";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { Badge, EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { orderMailStates } from "@/lib/services/purchasing/order-mail";
import { ORDER_MAIL_LABELS, ORDER_MAIL_TONES, needsTransmission } from "@/lib/purchasing/order-mail-state";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Commandes" };
const tone: Record<OrderStatus, "neutral" | "warning" | "info" | "success" | "danger"> = {
  draft: "neutral",
  sent: "warning",
  confirmed: "info",
  received: "success",
  cancelled: "danger",
};
const STATUS_LABEL: Record<OrderStatus, string> = { ...ORDER_STATUS_LABELS, sent: "En attente", received: "Livrée" };
const TABS = [
  { key: "", label: "Toutes" },
  { key: "draft", label: "Brouillons" },
  { key: "a_recevoir", label: "À recevoir" },
  { key: "received", label: "Livrées" },
  { key: "cancelled", label: "Annulées" },
] as const;
// Formateurs créés une fois (et non à chaque ligne) : l'historique peut compter des milliers de commandes.
const SHORT = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });
const PARIS_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" });
const HEADING = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const HEADING_YEAR = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const short = (iso: string) => SHORT.format(new Date(`${iso}T12:00:00Z`));
const parisDay = (d: Date) => PARIS_DAY.format(d);
const heading = (iso: string, today: string) =>
  iso === today
    ? "Aujourd'hui"
    : (iso.slice(0, 4) !== today.slice(0, 4) ? HEADING_YEAR : HEADING)
        .format(new Date(`${iso}T12:00:00Z`))
        .replace(/^./, (c) => c.toUpperCase());
/** Commandes affichées par défaut (les plus récentes) ; « Voir toutes les commandes » ou une recherche les affiche toutes. */
const RECENT_ORDERS = 100;

/** Historique des commandes (v0.196) : toutes les commandes, classées par date de commande, avec onglets d'état et recherche. */
export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const status = typeof sp.statut === "string" && TABS.some((t) => t.key === sp.statut) ? sp.statut : "";
  const q = typeof sp.q === "string" ? sp.q.trim().toLowerCase() : "";
  const showAll = sp.tout === "1" || !!q;
  const [all, counts, templates, logos] = await Promise.all([
    listOrders(s.ctx, scope.establishmentIds, {
      status: status || undefined,
      byDate: true,
      limit: showAll ? undefined : RECENT_ORDERS + 1,
    }),
    orderCounts(s.ctx, scope.establishmentIds),
    listOrderTemplates(s.ctx, scope.establishmentIds),
    suppliersWithLogo(s.ctx),
  ]);
  const truncated = !showAll && all.length > RECENT_ORDERS;
  const listed = truncated ? all.slice(0, RECENT_ORDERS) : all;
  // Commandes qui ne sont pas parties chez le fournisseur (AC-01, AC-02) : « À transmettre » ou « E-mail non parti ».
  const mails = await orderMailStates(
    s.ctx,
    listed.map((r) => r.order),
  );
  const orders = q
    ? listed.filter((o) =>
        `${o.supplierName} ${o.order.number ?? ""} ${o.order.deliveryNoteNumber ?? ""}`.toLowerCase().includes(q),
      )
    : listed;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const today = parisDay(new Date());
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const count: Record<string, number> = {
    "": total,
    draft: counts.draft,
    a_recevoir: counts.sent + counts.confirmed,
    received: counts.received,
    cancelled: counts.cancelled,
  };
  const qs = (k: string) => {
    const p = new URLSearchParams();
    if (k) p.set("statut", k);
    if (scope.selection !== "all") p.set("e", scope.selection);
    return `/achats/commandes${p.size ? `?${p}` : ""}`;
  };
  const groups = new Map<string, typeof orders>();
  for (const o of orders) {
    const d = parisDay(o.order.orderedAt ?? o.order.createdAt);
    groups.set(d, [...(groups.get(d) ?? []), o]);
  }
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Commandes"
        actions={
          <div className="flex flex-wrap gap-2">
            {scope.establishments.length > 1 && (
              <Link href="/achats/commandes-groupees" className={buttonClass("secondary", "sm") + " h-10"}>
                Commandes groupées
              </Link>
            )}
            {canManage && (
              <Link href="/achats/catalogue" className={buttonClass("primary", "sm") + " h-10"}>
                <Plus className="h-4 w-4" /> Nouvelle commande
              </Link>
            )}
          </div>
        }
      />
      <StatusTabs
        label="État des commandes"
        active={status}
        items={[
          ...TABS.map((t) => ({ key: t.key, label: t.label, count: count[t.key] ?? 0, href: qs(t.key) })),
          {
            key: "recurrentes",
            label: "Récurrentes",
            count: templates.filter((t) => t.active).length,
            href: "/achats/commandes/recurrentes",
          },
        ]}
      />
      <form
        method="get"
        className="mb-5 flex flex-wrap items-center gap-2"
        role="search"
        aria-label="Rechercher une commande"
      >
        {status && <input type="hidden" name="statut" value={status} />}
        {scope.establishments.length > 1 && (
          <Select name="e" defaultValue={scope.selection} className="h-11 text-meta" aria-label="Établissement">
            <option value="all">Tous les établissements</option>
            {scope.establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        )}
        <label className="relative min-w-60 flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <span className="sr-only">Fournisseur ou numéro</span>
          <input
            name="q"
            defaultValue={q}
            placeholder="Fournisseur, numéro de commande ou de BL…"
            className="h-11 w-full rounded-full border border-border bg-surface pl-9 pr-4 text-sm shadow-xs placeholder:text-muted"
          />
        </label>
      </form>
      {!orders.length ? (
        <EmptyState
          title={q ? "Aucune commande ne correspond" : "Aucune commande"}
          action={
            canManage ? (
              <Link href="/achats/catalogue" className={buttonClass("secondary", "sm")}>
                Commander
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-6" data-order-history>
          {[...groups].map(([d, list]) => (
            <section key={d} aria-label={heading(d, today)} data-order-day={d}>
              <h2 className="mb-2 text-sm font-semibold text-muted">{heading(d, today)}</h2>
              <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
                {list.map(({ order: o, supplierName, establishmentName, late, invoiceId, lineCount }) => {
                  const st = o.status as OrderStatus;
                  const mail = mails.get(o.id) ?? null;
                  const transmit = st === "sent" && needsTransmission(mail) ? mail : null;
                  return (
                    <li key={o.id} className="border-b border-border last:border-0">
                      <Link
                        href={`/achats/commandes/${o.id}`}
                        className="grid grid-cols-[auto_1fr_auto] items-center gap-3 px-4 py-3.5 hover:bg-surface-2 sm:grid-cols-[auto_1.6fr_1fr_auto_auto_auto] touch-manipulation"
                        data-order-row={st}
                      >
                        <SupplierAvatar id={o.supplierId} name={supplierName} logo={logos.get(o.supplierId) ?? null} />
                        <div className="min-w-0">
                          <p className="truncate font-semibold">{supplierName}</p>
                          <p className="truncate text-xs text-muted">
                            {[
                              o.number ?? (o.approvalRequestedAt ? "À valider" : "Brouillon"),
                              isCostCenter(o.costCenter) ? COST_CENTER_LABELS[o.costCenter] : null,
                              `${lineCount} référence${lineCount > 1 ? "s" : ""}`,
                              scope.establishments.length > 1 ? establishmentName : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                            {transmit && (
                              <span className="font-semibold text-warning sm:hidden" data-order-transmit>
                                {" "}
                                · {ORDER_MAIL_LABELS[transmit.kind]}
                              </span>
                            )}
                            {mail?.kind === "parti" && (
                              <Mail className="ml-1 inline h-3 w-3" aria-label={`envoyée par e-mail à ${mail.to}`} />
                            )}
                          </p>
                        </div>
                        <div className="hidden sm:block">
                          {st === "received" ? (
                            <span className="text-sm">Livrée le {short(String(o.receivedDate))}</span>
                          ) : st === "cancelled" ? (
                            <span className="text-sm text-muted">—</span>
                          ) : (
                            <span
                              className={cn(
                                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
                                late ? "bg-danger/10 text-danger" : "bg-success/10 text-success",
                              )}
                            >
                              <Clock className="h-3.5 w-3.5" aria-hidden />
                              {late ? "En retard, prévue le" : "Prévue le"} {short(o.expectedDate)}
                            </span>
                          )}
                        </div>
                        <div className="hidden sm:block">
                          <Badge
                            tone={
                              transmit
                                ? ORDER_MAIL_TONES[transmit.kind]
                                : late || (st === "draft" && o.approvalRequestedAt)
                                  ? late
                                    ? "danger"
                                    : "warning"
                                  : tone[st]
                            }
                          >
                            {transmit
                              ? ORDER_MAIL_LABELS[transmit.kind]
                              : late
                                ? "En retard"
                                : st === "draft" && o.approvalRequestedAt
                                  ? "À valider"
                                  : STATUS_LABEL[st]}
                          </Badge>
                          {st === "received" && !invoiceId && (
                            <p className="mt-0.5 text-xs text-warning">facture à saisir</p>
                          )}
                        </div>
                        <div className="text-right">
                          <p className="num font-semibold">
                            {/* Bon vide (ouvert sans produit) : « Vide » plutôt qu'un 0,00 € qui ressemble à un montant (ACH100-04). */}
                            {lineCount === 0 && st === "draft"
                              ? "Vide"
                              : formatEUR(Money.of(st === "received" && o.receivedHt ? o.receivedHt : o.totalHt))}
                          </p>
                          <p className="text-xs text-muted sm:hidden">{late ? "En retard" : STATUS_LABEL[st]}</p>
                          <p className="hidden text-xs text-muted sm:block">HT</p>
                        </div>
                        <ChevronRight className="hidden h-4 w-4 text-muted sm:block" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {truncated && (
            <p className="text-center">
              <Link
                href={`${qs(status)}${qs(status).includes("?") ? "&" : "?"}tout=1`}
                className={buttonClass("secondary", "sm")}
                data-orders-more
              >
                Voir toutes les commandes
              </Link>
            </p>
          )}
        </div>
      )}
    </>
  );
}

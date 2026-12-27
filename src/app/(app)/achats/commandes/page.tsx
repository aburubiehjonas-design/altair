import { unpricedShort } from "@/lib/purchasing/unpriced-note";
import { RECENT_ORDERS, moreOrders, ordersShown } from "@/lib/purchasing/order-history";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { orderAmountHt } from "@/lib/purchasing/order-amount";
import { COST_CENTER_LABELS, isCostCenter } from "@/lib/purchasing/cost-centers";
import { ORDER_STATUS_LABELS, type OrderStatus } from "@/lib/services/purchasing/orders-commun";
import { listOrders, orderCounts, ordersWithNotePhoto } from "@/lib/services/purchasing/orders-lecture";
import { listOrderTemplates } from "@/lib/services/purchasing/order-templates";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { formatEUR } from "@/lib/finance";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { orderMailStates } from "@/lib/services/purchasing/order-mail";
import { ORDER_MAIL_LABELS, ORDER_MAIL_TONES, needsTransmission } from "@/lib/purchasing/order-mail-state";
import { loadScope } from "../../scope-data";
import { OrderHistory } from "./order-history";
import { dateFr } from "@/lib/format/premier-du-mois";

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
  { key: "bon", label: "Bons en photo" },
] as const;
// Formateurs créés une fois (et non à chaque ligne) : l'historique peut compter des milliers de commandes.
const SHORT = dateFr({ day: "numeric", month: "long", timeZone: "UTC" });
const PARIS_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" });
const HEADING = dateFr({ weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const HEADING_YEAR = dateFr({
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
  const showAll = sp.tout === "1";
  const shown = ordersShown(sp.n);
  const [all, counts, templates, logos, photographed] = await Promise.all([
    listOrders(s.ctx, scope.establishmentIds, {
      status: status || undefined,
      byDate: true,
      q,
      limit: showAll ? undefined : shown + 1,
    }),
    orderCounts(s.ctx, scope.establishmentIds),
    listOrderTemplates(s.ctx, scope.establishmentIds),
    suppliersWithLogo(s.ctx),
    ordersWithNotePhoto(s.ctx, scope.establishmentIds),
  ]);
  const truncated = !showAll && all.length > shown;
  const listed = truncated ? all.slice(0, shown) : all;
  // Commandes qui ne sont pas parties chez le fournisseur (AC-01, AC-02) : « À transmettre » ou « E-mail non parti ».
  const mails = await orderMailStates(
    s.ctx,
    listed.map((r) => r.order),
  );
  const orders = listed;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const today = parisDay(new Date());
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const count: Record<string, number> = {
    "": total,
    draft: counts.draft,
    a_recevoir: counts.sent + counts.confirmed,
    received: counts.received,
    cancelled: counts.cancelled,
    bon: photographed.size,
  };
  const qs = (k: string) => {
    const p = new URLSearchParams();
    if (k) p.set("statut", k);
    if (scope.selection !== "all") p.set("e", scope.selection);
    if (q) p.set("q", q);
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
              <LienIci href="/achats/commandes-groupees" className={buttonClass("secondary", "sm") + " h-10"}>
                Commandes groupées
              </LienIci>
            )}
            {canManage && (
              <LienIci href="/achats/catalogue" className={buttonClass("primary", "sm") + " h-10"}>
                <Plus className="h-4 w-4" /> Nouvelle commande
              </LienIci>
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
            href: `/achats/commandes/recurrentes${scope.selection === "all" ? "" : `?e=${scope.selection}`}`,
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
          <Select name="e" defaultValue={scope.selection} className="h-11 text-meta sm:w-64" aria-label="Établissement">
            <option value="all">Tous les établissements</option>
            {scope.establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        )}
        <label className="relative min-w-[min(15rem,100%)] flex-1">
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
          title={q ? "Aucune commande ne correspond" : status === "bon" ? "Aucun bon en photo" : "Aucune commande"}
          action={
            canManage ? (
              <LienIci href="/achats/catalogue" className={buttonClass("secondary", "sm")}>
                Commander
              </LienIci>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-6" data-order-history>
          <OrderHistory
            toPhoto={status === "bon"}
            groups={[...groups].map(([d, list]) => ({
              day: d,
              label: heading(d, today),
              rows: list.map(({ order: o, supplierName, establishmentName, late, invoiceId, lineCount, unpriced }) => {
                const st = o.status as OrderStatus;
                const mail = mails.get(o.id) ?? null;
                const transmit = st === "sent" && needsTransmission(mail) ? mail : null;
                return {
                  id: o.id,
                  status: st,
                  supplierId: o.supplierId,
                  supplierName,
                  logo: logos.get(o.supplierId) ?? null,
                  sub: [
                    // Sans numéro, l'état est déjà écrit à droite : pas de second « Brouillon » (C03-283).
                    o.number,
                    isCostCenter(o.costCenter) ? COST_CENTER_LABELS[o.costCenter] : null,
                    `${lineCount}\u00a0référence${lineCount > 1 ? "s" : ""}`,
                    scope.establishments.length > 1 && scope.selection === "all" ? establishmentName : null,
                  ]
                    .filter(Boolean)
                    .join(" · "),
                  transmit: transmit ? ORDER_MAIL_LABELS[transmit.kind] : null,
                  photo: photographed.has(o.id),
                  mailTo: mail?.kind === "parti" ? mail.to : null,
                  when:
                    st === "received"
                      ? { kind: "received" as const, text: `Livrée le ${short(String(o.receivedDate))}`, late: false }
                      : st === "cancelled"
                        ? { kind: "cancelled" as const, text: "", late: false }
                        : {
                            // Un brouillon n'est pas attendu : sa date est un souhait, et une date passée est à changer (C03-257).
                            kind: st === "draft" ? ("draft" as const) : ("planned" as const),
                            text:
                              st === "draft"
                                ? `${o.expectedDate < today ? "Date passée :" : "Pour le"} ${short(o.expectedDate)}`
                                : `${late ? "En retard, prévue le" : "Prévue le"} ${short(o.expectedDate)}`,
                            late: st === "draft" ? o.expectedDate < today : late,
                          },
                  badge: {
                    tone: transmit
                      ? ORDER_MAIL_TONES[transmit.kind]
                      : late || (st === "draft" && o.approvalRequestedAt)
                        ? late
                          ? ("danger" as const)
                          : ("warning" as const)
                        : tone[st],
                    label: transmit
                      ? ORDER_MAIL_LABELS[transmit.kind]
                      : late
                        ? "En retard"
                        : st === "draft" && o.approvalRequestedAt
                          ? "À valider"
                          : STATUS_LABEL[st],
                  },
                  invoiceMissing: st === "received" && !invoiceId,
                  // Bon vide (ouvert sans produit) : « Vide » plutôt qu'un 0,00 € qui ressemble à un montant (ACH100-04).
                  amount: lineCount === 0 && st === "draft" ? "Vide" : formatEUR(orderAmountHt(o)),
                  unpriced: unpricedShort(unpriced),
                  phoneStatus: late
                    ? "En retard"
                    : st === "draft" && o.approvalRequestedAt
                      ? "À valider"
                      : STATUS_LABEL[st],
                };
              }),
            }))}
          />
          {truncated && (
            <div className="space-y-2 text-center">
              <p className="text-meta text-muted">
                {q
                  ? `Les ${shown} plus récentes qui correspondent`
                  : `${shown} commandes affichées sur ${count[status]}`}
              </p>
              <Link
                href={`${qs(status)}${qs(status).includes("?") ? "&" : "?"}n=${shown + RECENT_ORDERS}`}
                scroll={false}
                className={buttonClass("secondary", "sm")}
                data-orders-more
              >
                {q ? "Voir les suivantes" : moreOrders(shown, count[status] ?? 0)}
              </Link>
            </div>
          )}
        </div>
      )}
    </>
  );
}

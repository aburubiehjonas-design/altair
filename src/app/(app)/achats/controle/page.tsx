import { unpricedShort } from "@/lib/purchasing/unpriced-note";
import { StagedRows } from "@/components/ui/staged-rows";
import { Ensuite } from "@/components/ui/ensuite";
import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import { PhoneFold } from "@/components/ui/phone-fold";
import { AutoForm } from "@/components/purchasing/auto-form";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, addDays, formatEUR } from "@/lib/finance";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import {
  ORDER_CONTROL_LABELS,
  PENDING_CREDIT_DAYS,
  boardTotals,
  orderControlBoard,
  pendingCredits,
  recoveredCredits,
  type OrderControlRow,
  type OrderControlStatus,
} from "@/lib/services/purchasing/order-control";
import { Card, EmptyState, Input, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { remindCreditAction } from "./actions";
import { OrderCards, type OrderControlView } from "./order-cards";

const FLASH: Record<string, { ok: boolean; text: string }> = {
  envoyee: { ok: true, text: "E-mail envoyé au fournisseur." },
  sans_adresse: { ok: false, text: "Pas d'adresse e-mail sur la fiche du fournisseur." },
  sans_boite: { ok: false, text: "Aucune boîte d'envoi reliée (Réglages › Connexions)." },
  limite_envoi: { ok: false, text: "Limite d'envoi d'e-mails atteinte : réessayez plus tard." },
  adresse_invalide: { ok: false, text: "Adresse e-mail du fournisseur invalide." },
  erreur: { ok: false, text: "Envoi impossible, réessayez." },
};

export const metadata: Metadata = { title: "Contrôle des commandes" };

const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const todayParis = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const TABS: { key: "" | OrderControlStatus; label: string }[] = [
  { key: "", label: "Toutes" },
  { key: "ecart", label: "Écarts à réclamer" },
  { key: "avoir", label: "Avoir demandé" },
  { key: "a_completer", label: "À compléter" },
  { key: "conforme", label: "Conformes" },
  { key: "traite", label: "Traitées" },
];

/** Données d'une carte, déjà mises en forme (la carte elle-même est rendue côté client, voir order-cards.tsx). */
function toView(r: OrderControlRow, multi: boolean): OrderControlView {
  const gap = (m: Money | null) => (m && !m.isZero() ? formatEUR(m) : null);
  return {
    orderId: r.orderId,
    status: r.status,
    label: ORDER_CONTROL_LABELS[r.status],
    supplier: r.supplierName,
    order: r.orderNumber ?? "commande",
    sub: `Livraison du ${day(r.date)}${multi ? ` · ${r.establishmentName}` : ""}`,
    gap: gap(r.gapHt),
    gapFromInvoice: r.gapSource === "facture",
    ordered: formatEUR(r.orderedHt),
    unpriced: unpricedShort(r.receivedHt ? r.unpriced.received : r.unpriced.ordered),
    orderedUnpriced: unpricedShort(r.unpriced.ordered),
    received: r.receivedHt ? formatEUR(r.receivedHt) : null,
    bl: { state: r.bl.state, number: r.bl.number, check: r.bl.status, gapCount: r.bl.gapCount, gap: gap(r.bl.gapHt) },
    invoice: {
      state: r.invoice.state,
      title: `${r.invoice.number ? `n° ${r.invoice.number}` : "Facture"}${r.invoice.date ? ` du ${day(r.invoice.date)}` : ""}`,
      amountTtc: r.invoice.amountTtc ? formatEUR(r.invoice.amountTtc) : null,
      check: r.invoice.status,
      gapCount: r.invoice.gapCount,
      gap: gap(r.invoice.gapHt),
    },
    orderReceived: r.orderStatus === "received",
    requested: r.credits.requestedHt.isZero() ? null : formatEUR(r.credits.requestedHt),
    credited: r.credits.creditedHt.isZero() ? null : formatEUR(r.credits.creditedHt),
  };
}

export default async function OrderControlPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const asOf = todayParis();
  // Par défaut : les 30 derniers jours (une facture arrive souvent après la fin du mois).
  const period = scope.defaulted ? { from: addDays(asOf, -30), to: asOf } : scope.period;
  const supplierId =
    typeof sp.fournisseur === "string" && /^[0-9a-f-]{36}$/i.test(sp.fournisseur) ? sp.fournisseur : "";
  const statut = (typeof sp.statut === "string" ? sp.statut : "") as "" | OrderControlStatus;
  const [{ rows, truncated }, pending, recovered, suppliers] = await Promise.all([
    orderControlBoard(s.ctx, scope.establishmentIds, period, { supplierId: supplierId || undefined }),
    pendingCredits(s.ctx, scope.establishmentIds, asOf),
    recoveredCredits(s.ctx, scope.establishmentIds, period),
    listSuppliers(s.ctx, { includeArchived: true }),
  ]);
  const totals = boardTotals(rows);
  const flash = typeof sp.relance === "string" ? (FLASH[sp.relance] ?? null) : null;
  const shown = statut ? rows.filter((r) => r.status === statut) : rows;
  const multi = scope.establishments.length > 1;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const pendingTotal = Money.sum(pending.map((p) => p.totalHt));
  const link = (k: string) => {
    const q = new URLSearchParams();
    if (!scope.defaulted) {
      q.set("from", period.from);
      q.set("to", period.to);
    }
    if (scope.selection !== "all" && sp.e) q.set("e", scope.selection);
    if (supplierId) q.set("fournisseur", supplierId);
    if (k) q.set("statut", k);
    const qs = q.toString();
    return `/achats/controle${qs ? `?${qs}` : ""}`;
  };
  const kpi = "num mt-2.5 text-h2 font-bold leading-none tracking-[-0.035em]";
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Contrôle des commandes"
        description="Commande, bon de livraison et facture Pennylane côte à côte."
      />
      {flash && (
        <p
          className={`mb-4 rounded-lg px-3 py-2 text-sm ${flash.ok ? "bg-success/10 text-success" : "bg-warning/10 text-warning"}`}
          role="status"
        >
          {flash.text}
        </p>
      )}
      <div className="mb-6 grid grid-cols-2 gap-3 max-sm:[&>*]:p-4 sm:gap-4 lg:grid-cols-4">
        <Card>
          <p className="text-meta font-medium text-muted">Écarts à réclamer</p>
          <p className={`${kpi} ${totals.toRecover.isZero() ? "text-fg" : "text-warning"}`}>
            {formatEUR(totals.toRecover)}
          </p>
          <p className="mt-2 text-xs text-muted">
            HT · {totals.counts.ecart} commande{totals.counts.ecart > 1 ? "s" : ""}
          </p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Avoirs en attente &gt; {PENDING_CREDIT_DAYS} jours</p>
          <p className={`${kpi} ${pending.length ? "text-warning" : "text-fg"}`}>{formatEUR(pendingTotal)}</p>
          <p className="mt-2 text-xs text-muted">HT · {pending.length} à relancer</p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Argent récupéré</p>
          <p className={`${kpi} ${recovered.count ? "text-success" : "text-fg"}`}>{formatEUR(recovered.total)}</p>
          <p className="mt-2 text-xs text-muted">
            HT · {recovered.count} avoir{recovered.count > 1 ? "s" : ""}
          </p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Commandes conformes</p>
          <p className={`${kpi} text-fg`}>
            {totals.counts.conforme} / {rows.length}
          </p>
          <p className="mt-2 text-xs text-muted">{totals.counts.a_completer} à compléter</p>
        </Card>
      </div>

      {pending.length > 0 && (
        <Card className="mb-6">
          <h2 className="mb-3 text-body font-semibold">Avoirs à relancer</h2>
          <ul className="divide-y divide-border">
            <StagedRows
              first={30}
              rows={pending.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                  data-pending-credit
                >
                  {/* Au téléphone, le numéro, le fournisseur et le restaurant se coupaient n'importe où (C03-264). */}
                  <Link href={`/achats/avoirs/${p.id}`} className="group block min-w-0 flex-1 basis-60">
                    <span className="block font-medium text-accent group-hover:underline">{p.supplierName}</span>
                    <span className="block text-xs text-muted">
                      {[
                        p.number,
                        p.orderNumber ? `commande ${p.orderNumber}` : null,
                        multi ? p.establishmentName : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </Link>
                  <span className="flex items-center gap-3 max-sm:w-full max-sm:justify-between">
                    <span>
                      <span className="num block font-semibold">{formatEUR(p.totalHt)} HT</span>
                      <span className="block text-xs text-warning">
                        {p.status === "open" ? "pas encore envoyé · " : ""}
                        {p.days} j{p.reminders ? ` · ${p.reminders} relance${p.reminders > 1 ? "s" : ""}` : ""}
                      </span>
                    </span>
                    {canManage && (
                      <form action={remindCreditAction}>
                        <FormPending />
                        <input type="hidden" name="id" value={p.id} />
                        <input type="hidden" name="back" value={link(statut)} />
                        <button className={buttonClass(p.status === "open" ? "primary" : "secondary", "sm")}>
                          {p.status === "open" ? "Envoyer" : "Relancer"}
                        </button>
                      </form>
                    )}
                  </span>
                </li>
              ))}
            />
          </ul>
        </Card>
      )}

      <Ensuite telephone>
        <Card>
          <PhoneFold
            label="Choisir le fournisseur et les dates"
            className="max-sm:mb-4"
            open={!scope.defaulted || !!supplierId || !!scope.error}
          >
            <AutoForm
              className="mb-4 flex flex-wrap items-end gap-2 max-sm:grid max-sm:grid-cols-2 md:[&>div]:min-w-0 md:[&>div]:max-w-56 md:[&>div]:flex-1"
              label="Filtrer les commandes"
            >
              {multi && (
                <div>
                  <label htmlFor="c-e" className="mb-1.5 block text-meta font-medium text-fg">
                    Établissement
                  </label>
                  <Select id="c-e" name="e" defaultValue={scope.selection} className="h-9 text-meta">
                    <option value="all">Tous</option>
                    {scope.establishments.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              <div>
                <label htmlFor="c-f" className="mb-1.5 block text-meta font-medium text-fg">
                  Fournisseur
                </label>
                <Select id="c-f" name="fournisseur" defaultValue={supplierId} className="h-9 text-meta">
                  <option value="">Tous les fournisseurs</option>
                  {suppliers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label htmlFor="c-from" className="mb-1.5 block text-meta font-medium text-fg">
                  Livrées du
                </label>
                <Input id="c-from" type="date" name="from" defaultValue={period.from} className="h-9 text-meta" />
              </div>
              <div>
                <label htmlFor="c-to" className="mb-1.5 block text-meta font-medium text-fg">
                  au
                </label>
                <Input id="c-to" type="date" name="to" defaultValue={period.to} className="h-9 text-meta" />
              </div>
              {statut && <input type="hidden" name="statut" value={statut} />}
              <button className={buttonClass("secondary", "sm") + " h-9 max-sm:col-span-2"}>Afficher</button>
            </AutoForm>
          </PhoneFold>
          {scope.error && <p className="mb-3 text-sm text-danger">{scope.error}</p>}
          <nav className="mb-4 flex flex-wrap gap-1.5" aria-label="Statut du contrôle">
            {TABS.map((t) => {
              const n = t.key ? totals.counts[t.key] : rows.length;
              return (
                <Link
                  key={t.key || "all"}
                  href={link(t.key)}
                  aria-current={statut === t.key ? "page" : undefined}
                  className={`rounded-full border px-3 py-1 text-meta ${statut === t.key ? "border-accent bg-accent/10 font-semibold text-accent" : "border-border text-muted hover:bg-muted/10"}`}
                >
                  {t.label} <span className="num text-muted">{n}</span>
                </Link>
              );
            })}
          </nav>
          {truncated && (
            <p className="mb-3 text-xs text-warning">
              Plus de 300 commandes sur la période : seules les 300 plus récentes sont contrôlées. Resserrez les dates.
            </p>
          )}
          {!shown.length ? (
            <EmptyState title={rows.length ? "Rien dans cet onglet" : "Aucune livraison sur la période"}>
              {rows.length
                ? "Les autres onglets, juste au-dessus, disent combien de livraisons ils contiennent."
                : "Élargissez les dates pour retrouver des livraisons plus anciennes."}
            </EmptyState>
          ) : (
            <OrderCards rows={shown.map((r) => toView(r, multi))} canManage={canManage} />
          )}
          <p className="mt-4 text-xs text-muted">
            Écart = payé en trop, ligne par ligne (facture Pennylane, sinon bon de livraison).
          </p>
        </Card>
      </Ensuite>
    </>
  );
}

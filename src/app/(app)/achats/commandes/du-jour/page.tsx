import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { D, Money, formatEUR } from "@/lib/finance";
import { WEEKDAYS, weekdayLabel } from "@/lib/purchasing/order-day";
import { orderPlan, ORDER_FORECAST_WINDOW_DAYS, type SupplierPlan } from "@/lib/services/order-planning";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, EmptyState, PageHeader, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { listOrders } from "@/lib/services/orders";
import { MinimumBar } from "@/components/purchasing/minimum-bar";
import { cutoffLabel, minimumProgress, minutesBeforeCutoff } from "@/lib/purchasing/order-progress";
import { loadScope } from "../../../scope-data";
import { prepareFromPlanAction } from "../actions";

export const metadata: Metadata = { title: "Commandes du jour" };
const fr = (iso: string | null) => (iso ? `${weekdayLabel(iso)} ${iso.split("-").reverse().slice(0, 2).join("/")}` : "—");
const qty = (v: string | null) => (v === null ? "Donnée manquante" : new D(v).toDecimalPlaces(2).toString().replace(".", ","));
const STATUS: Record<SupplierPlan["plan"]["status"], { label: string; tone: "danger" | "warning" | "neutral" }> = {
  a_commander: { label: "À commander aujourd'hui", tone: "danger" },
  heure_passee: { label: "Heure limite passée", tone: "warning" },
  pas_aujourdhui: { label: "Pas aujourd'hui", tone: "neutral" },
};

export default async function OrdersOfTheDayPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.selection;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  if (!hasPermission(s.ctx, "stock.view")) {
    return <><PageHeader eyebrow="ALTAIR Achats" title="Commandes du jour" /><Alert tone="warning" title="Cette page lit le stock : demandez l'accès « Stock » à la direction." /></>;
  }
  const [p, open] = await Promise.all([orderPlan(s.ctx, est), listOrders(s.ctx, [est], { status: "ouvertes" })]);
  const draftTotal = new Map(open.filter((o) => o.order.status === "draft").map((o) => [o.order.id, o.order.linesHt]));
  const unconfirmed = open.filter((o) => o.order.status === "sent" && !o.order.backorderOfId);
  const arriving = open.filter((o) => (o.order.status === "sent" || o.order.status === "confirmed") && o.order.expectedDate <= p.today);
  const due = p.suppliers.filter((x) => x.plan.status !== "pas_aujourdhui");
  const later = p.suppliers.filter((x) => x.plan.status === "pas_aujourdhui");
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats" title="Commandes du jour"
        description={`Chaque matin, ALTAIR regarde les jours de livraison, l'heure limite et le délai de chaque fournisseur, et vous dit qui commander aujourd'hui. Les quantités viennent de vos ventes prévues (même jour de la semaine, ${ORDER_FORECAST_WINDOW_DAYS} derniers jours) × vos fiches techniques, moins le stock et ce qui est déjà commandé, arrondies au colis.`}
        actions={scope.establishments.length > 1 ? (
          <form method="get" className="flex items-end gap-2"><Select name="e" defaultValue={est} aria-label="Établissement" className="h-9 text-[13px]">{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select><button className={buttonClass("secondary", "sm") + " h-9"}>Voir</button></form>
        ) : undefined} />
      {!p.forecastBasis.hasConsumption && (
        <Alert tone="info" title="Pas encore de consommation prévue">
          Aucune vente des {ORDER_FORECAST_WINDOW_DAYS} derniers jours n&apos;est reliée à une fiche technique : les quantités suivent seulement vos stocks cibles. Reliez vos produits vendus à vos fiches dans <Link className="font-medium text-accent underline" href="/menus/correspondances">Menus › Correspondances</Link>.
        </Alert>
      )}
      {!p.suppliers.length ? (
        <Card className="mt-4"><EmptyState title="Aucun fournisseur à suivre">
          Indiquez le fournisseur habituel de vos produits (Stocks › Produits) et ses jours de livraison (fiche du fournisseur) : la liste se remplit toute seule.
        </EmptyState></Card>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-order-tiles>
            {p.suppliers.map((x) => <SupplierTile key={x.supplier.id} x={x} time={p.time} draftLinesHt={x.draftId ? draftTotal.get(x.draftId) ?? null : null} establishmentId={est} canManage={canManage} />)}
          </div>
          {(unconfirmed.length > 0 || arriving.length > 0) && (
            <div className="grid gap-3 lg:grid-cols-2">
              {arriving.length > 0 && <Card data-arriving><h2 className="mb-2 text-[15px] font-semibold text-fg">À réceptionner ({arriving.length})</h2><ul className="divide-y divide-border text-sm">{arriving.map((o) => (
                <li key={o.order.id} className="flex items-center gap-3 py-2.5"><Link href={`/achats/commandes/${o.order.id}`} className="min-w-0 flex-1 font-medium hover:underline">{o.supplierName} · {o.order.number}</Link>{o.late ? <Badge tone="danger">en retard de {o.daysLate} j</Badge> : <Badge tone="warning">aujourd&apos;hui</Badge>}{o.order.backorderOfId && <Badge tone="neutral">reliquat</Badge>}</li>
              ))}</ul></Card>}
              {unconfirmed.length > 0 && <Card data-unconfirmed-list><h2 className="mb-2 text-[15px] font-semibold text-fg">Envoyées, pas encore confirmées ({unconfirmed.length})</h2><ul className="divide-y divide-border text-sm">{unconfirmed.map((o) => (
                <li key={o.order.id} className="flex items-center gap-3 py-2.5"><Link href={`/achats/commandes/${o.order.id}`} className="min-w-0 flex-1 font-medium hover:underline">{o.supplierName} · {o.order.number}</Link><span className="text-xs text-muted">livraison {fr(o.order.expectedDate)}</span></li>
              ))}</ul><p className="mt-2 text-[11px] text-muted">Envoyée ne veut pas dire acceptée : marquez la commande confirmée quand le fournisseur a répondu.</p></Card>}
            </div>
          )}
          <p className="text-sm"><Link href="/achats/commandes/recurrentes" className="font-medium text-accent underline underline-offset-2">Commandes récurrentes</Link> <span className="text-muted">: votre liste habituelle préparée toute seule en brouillon les jours choisis.</span></p>
          {!due.length && <Alert tone="success" title="Aucun fournisseur à commander aujourd'hui." />}
          {due.map((x) => <SupplierBlock key={x.supplier.id} x={x} establishmentId={est} canManage={canManage} />)}
          {later.length > 0 && (
            <Card>
              <h2 className="mb-2 text-[15px] font-semibold leading-snug text-fg">Les prochains jours</h2>
              <ul className="divide-y divide-border text-sm">{later.map((x) => (
                <li key={x.supplier.id} className="flex flex-wrap items-center gap-3 py-2.5" data-supplier-later>
                  <Link href={`/fournisseurs/${x.supplier.id}`} className="min-w-0 flex-1 font-medium text-fg hover:underline">{x.supplier.name}</Link>
                  <span className="text-xs text-muted">{x.plan.nextOrderDay ? `commander ${fr(x.plan.nextOrderDay)}${x.plan.cutoff ? ` avant ${x.plan.cutoff}` : ""} · livré ${fr(x.plan.delivery)}` : "aucune livraison prévue dans les 3 semaines"}</span>
                  {x.rhythmMissing && <Badge tone="warning">jours de livraison à renseigner</Badge>}
                </li>
              ))}</ul>
            </Card>
          )}
          <p className="text-xs leading-relaxed text-muted">Estimation de gestion (règle FIN-PURCH-010) : quantité = consommation prévue d&apos;aujourd&apos;hui jusqu&apos;à la livraison suivante + stock minimum − stock − déjà commandé, arrondie au colis supérieur ; sans prévision, stock cible − stock − déjà commandé. Rien n&apos;est envoyé au fournisseur sans vous : « Préparer le bon » crée un brouillon à relire. Jours fermés (Réservations › Horaires) comptés à zéro.</p>
        </div>
      )}
    </>
  );
}

function SupplierBlock({ x, establishmentId, canManage }: { x: SupplierPlan; establishmentId: string; canManage: boolean }) {
  const st = STATUS[x.plan.status];
  const toOrder = x.lines.filter((l) => l.need.packs);
  return (
    <Card data-supplier-plan={x.supplier.id}>
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold leading-snug text-fg"><Link href={`/fournisseurs/${x.supplier.id}`} className="hover:underline">{x.supplier.name}</Link> <Badge tone={st.tone}>{st.label}</Badge></h2>
          <p className="mt-1 text-[13px] leading-snug text-muted">
            {[x.plan.cutoff ? `heure limite ${x.plan.cutoff}` : "pas d'heure limite renseignée",
              x.plan.status === "heure_passee" ? `prochaine commande ${fr(x.plan.nextOrderDay)}, livrée ${fr(x.plan.delivery)}` : `livré ${fr(x.plan.delivery)}`,
              x.plan.nextDelivery ? `couvre jusqu'au ${fr(x.plan.nextDelivery)} (exclu, ${x.coverage.length} j)` : null,
              x.supplier.deliveryDays.length ? `livre le ${x.supplier.deliveryDays.map((d) => WEEKDAYS[d - 1]!.short.toLowerCase()).join(", ")}` : null,
              x.supplier.phone].filter(Boolean).join(" · ")}
          </p>
          {x.rhythmMissing && <p className="mt-1 text-xs text-warning">Jours de livraison non renseignés : ALTAIR suppose une livraison tous les jours. <Link className="underline" href={`/fournisseurs/${x.supplier.id}`}>Les renseigner</Link></p>}
        </div>
        <div className="text-right">
          <p className="num text-xl font-bold tracking-tight text-fg">{x.totalHt ? formatEUR(x.totalHt) : "Donnée manquante"} <span className="text-xs font-normal tracking-normal text-muted">HT estimé</span></p>
          {x.belowMinimum && x.supplier.minOrderHt && <p className="text-xs text-warning">Sous le minimum de commande ({formatEUR(Money.of(x.supplier.minOrderHt))} HT)</p>}
        </div>
      </div>
      {toOrder.length ? (
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead><tr><th>Produit</th><th className="text-right">Stock</th><th className="text-right">Déjà commandé</th><th className="text-right">Besoin prévu</th><th className="text-right">À commander</th><th className="text-right">Montant HT</th></tr></thead>
            <tbody>{toOrder.map((l) => (
              <tr key={l.itemId}>
                <td>{l.name}{l.need.basis === "stock_cible" && <span className="ml-1 text-[11px] text-muted">(stock cible)</span>}{l.need.stockUnknown && <span className="block text-[11px] text-warning">stock inconnu (aucun inventaire) : à vérifier</span>}</td>
                <td className="num text-right">{qty(l.stock)} {l.unit}</td>
                <td className="num text-right">{new D(l.incoming).isZero() ? "—" : `${qty(l.incoming)} ${l.unit}`}</td>
                <td className="num text-right">{l.consumption ? `${qty(l.consumption)} ${l.unit}` : "—"}</td>
                <td className="num text-right font-semibold">{l.need.packs!.toString().replace(".", ",")} {l.packSize ? `${l.packLabel ?? "colis"} de ${qty(l.packSize)} ${l.unit}` : l.unit}</td>
                <td className="num text-right">{l.amountHt ? formatEUR(l.amountHt) : "prix manquant"}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <p className="text-sm text-muted">Stock suffisant d&apos;après la prévision : rien à commander pour cette livraison.</p>}
      {canManage && toOrder.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {x.draftId
            ? <Link href={`/achats/commandes/${x.draftId}`} className={buttonClass("secondary", "sm")}>Ouvrir le brouillon déjà préparé</Link>
            : <ActionForm action={prepareFromPlanAction} hidden={{ establishmentId, supplierId: x.supplier.id }} submit="Préparer le bon de commande" pending="Préparation…" className="space-y-1" />}
          <span className="text-xs text-muted">Brouillon à relire : vous l&apos;envoyez vous-même.</span>
        </div>
      )}
    </Card>
  );
}

/** Tuile tablette : un coup d'œil par fournisseur (statut, heure limite, livraison, minimum), un geste pour commander. */
function SupplierTile({ x, time, draftLinesHt, establishmentId, canManage }: { x: SupplierPlan; time: string; draftLinesHt: string | null; establishmentId: string; canManage: boolean }) {
  const st = STATUS[x.plan.status];
  const left = x.plan.status === "a_commander" ? minutesBeforeCutoff(time, x.plan.cutoff) : null;
  const basis = draftLinesHt ?? x.totalHt?.toFixed() ?? null;
  const progress = basis !== null ? minimumProgress(basis, x.supplier.minOrderHt) : null;
  const toOrder = x.lines.filter((l) => l.need.packs).length;
  return (
    <div className={`flex flex-col gap-3 rounded-2xl border bg-surface p-4 shadow-xs ${x.plan.status === "a_commander" ? "border-danger/40" : "border-border"}`} data-supplier-tile={x.supplier.id}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold text-fg">{x.supplier.name}</p>
          <p className="text-xs text-muted">{x.plan.delivery ? `Livré ${fr(x.plan.delivery)}` : "Aucune livraison prévue"}{x.supplier.deliveryDays.length ? ` · livre le ${x.supplier.deliveryDays.map((d) => WEEKDAYS[d - 1]!.short.toLowerCase()).join(", ")}` : ""}</p>
        </div>
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>
      <p className="text-sm">
        {x.plan.cutoff ? <>Heure limite <span className="font-semibold">{x.plan.cutoff}</span>{left !== null && <span className={`ml-1 font-semibold ${left <= 60 ? "text-danger" : "text-fg"}`}>({cutoffLabel(left)})</span>}</> : <span className="text-muted">Pas d&apos;heure limite renseignée</span>}
        {x.plan.status === "pas_aujourdhui" && x.plan.nextOrderDay && <span className="block text-xs text-muted">Prochaine commande {fr(x.plan.nextOrderDay)}</span>}
      </p>
      {progress && x.supplier.minOrderHt
        ? <MinimumBar progress={progress} min={x.supplier.minOrderHt} />
        : <p className="text-xs text-muted">{x.supplier.minOrderHt ? "Minimum : prix manquant pour l'estimer" : "Pas de minimum de commande"}</p>}
      <p className="text-xs text-muted">{draftLinesHt !== null ? "Brouillon en cours" : toOrder ? `${toOrder} produit${toOrder > 1 ? "s" : ""} conseillé${toOrder > 1 ? "s" : ""} (estimation)` : "Stock suffisant d'après la prévision"}</p>
      {canManage && (x.draftId
        ? <Link href={`/achats/commandes/${x.draftId}`} className={buttonClass("primary", "md") + " w-full justify-center"}>Continuer la commande</Link>
        : toOrder
          ? <ActionForm action={prepareFromPlanAction} hidden={{ establishmentId, supplierId: x.supplier.id }} submit="Commander" pending="Préparation…" className="[&_button]:w-full" />
          : <Link href={`/achats/commandes/nouvelle?fournisseur=${x.supplier.id}&e=${establishmentId}`} className={buttonClass("secondary", "md") + " w-full justify-center"}>Commander quand même</Link>)}
    </div>
  );
}

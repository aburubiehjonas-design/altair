import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { D, Money, addDays, formatEUR } from "@/lib/finance";
import { PRICE_REQUEST_STATUS, PriceRequestError, getPriceRequest, type PriceRequestStatus } from "@/lib/services/price-requests";
import { supplierRatings } from "@/lib/services/supplier-rating";
import { listSuppliers } from "@/lib/services/purchases";
import { activeMailConfig } from "@/lib/services/mail";
import { ORDER_STATUS_LABELS, type OrderStatus } from "@/lib/services/orders";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { SupplierScoreBadge } from "@/components/purchases/supplier-score";
import { addSupplierAction, awardAction, cancelAction, recordAnswerAction, sendPriceRequestAction } from "../actions";
import { SupplierLinkForm } from "./link-form";

export const metadata: Metadata = { title: "Demande de prix" };
const fr = (v: string) => v.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "").replace(".", ",");
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const when = (d: Date) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d);
const eur = (m: Money) => formatEUR(m.round());
const small = "inline-flex h-8 items-center rounded-[10px] border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-[13px] font-semibold";
const tone: Record<PriceRequestStatus, "neutral" | "warning" | "success" | "danger"> = { brouillon: "neutral", envoyee: "warning", attribuee: "success", annulee: "danger" };

export default async function PriceRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("purchases.view");
  const { id } = await params;
  let data: Awaited<ReturnType<typeof getPriceRequest>>;
  try { data = await getPriceRequest(s.ctx, id); } catch (e) { if (e instanceof PriceRequestError) notFound(); throw e; }
  const { request: r, lines, suppliers, prices, comparison: c, orders } = data;
  const today = todayParis();
  const manage = hasPermission(s.ctx, "purchases.manage");
  const open = r.status === "brouillon" || r.status === "envoyee";
  const [ratings, allSuppliers, mail] = await Promise.all([
    supplierRatings(s.ctx, [r.establishmentId], today, { supplierIds: suppliers.map((x) => x.rs.supplierId) }),
    manage && open ? listSuppliers(s.ctx) : Promise.resolve([]),
    manage ? activeMailConfig(s.ctx.organizationId) : Promise.resolve(null),
  ]);
  const name = new Map(suppliers.map((x) => [x.rs.supplierId, x.supplier.name]));
  const others = allSuppliers.filter((x) => !name.has(x.id));
  const qtyText = (l: (typeof lines)[number]) => l.packSize ? `${fr(l.amount)} ${(l.packLabel ?? "colis").toLowerCase()}(s) de ${fr(l.packSize)} ${l.unit}` : `${fr(l.amount)} ${l.unit}`;
  const answered = suppliers.filter((x) => x.rs.answeredAt).length;
  const planText = (p: NonNullable<typeof c.recommended>) => p.bySupplier.map((b) => `${name.get(b.supplierId)} ${eur(b.totalHt)}`).join(" + ");
  const expected = r.neededBy && r.neededBy >= today ? r.neededBy : addDays(today, 2);
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats · demande de prix" title={`${r.number} · ${r.title}`}
        description={`${data.establishmentName} · réponse attendue avant le ${day(r.replyBy)}${r.neededBy ? ` · livraison souhaitée le ${day(r.neededBy)}` : ""}`}
        actions={<div className="flex items-center gap-3"><Badge tone={tone[r.status as PriceRequestStatus]}>{PRICE_REQUEST_STATUS[r.status as PriceRequestStatus]}</Badge><Link href="/achats/demandes-de-prix" className="text-sm text-muted hover:text-fg">← Demandes de prix</Link></div>} />

      {manage && r.status === "brouillon" && (
        <Card className="mb-6">
          <CardTitle hint="Chaque fournisseur reçoit un lien personnel : il voit la liste et répond ligne par ligne, sans compte à créer.">Envoyer aux {suppliers.length} fournisseur(s)</CardTitle>
          <ActionForm action={sendPriceRequestAction} hidden={{ id: r.id }} submit="Envoyer la demande" pending="Envoi…">
            {mail ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="email" value="1" defaultChecked className="h-4 w-4" /> Envoyer l&apos;e-mail par votre boîte d&apos;envoi ({mail.address}) aux fournisseurs qui ont une adresse</label>
              : <p className="text-xs text-muted">Pas de boîte d&apos;envoi active : après l&apos;envoi, ouvrez l&apos;e-mail prérempli ou copiez le lien de chaque fournisseur.</p>}
          </ActionForm>
        </Card>
      )}

      <Card className="mb-6" data-section="rfq-suppliers">
        <CardTitle hint={`${answered} réponse(s) sur ${suppliers.length}`}>Fournisseurs consultés</CardTitle>
        <ul className="divide-y divide-border">{suppliers.map(({ rs, supplier: sup }) => (
          <li key={rs.id} className="py-3" data-rfq-supplier={sup.name}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{sup.name}</span><SupplierScoreBadge rating={ratings.get(sup.id)} />
              {rs.answeredAt ? <Badge tone="success">répondu le {when(rs.answeredAt)}{rs.answeredVia === "saisie" ? " (saisi)" : rs.answeredName ? ` par ${rs.answeredName}` : ""}</Badge> : r.status === "envoyee" ? <Badge tone="warning">en attente</Badge> : null}
              {rs.emailed && <Badge>e-mail envoyé</Badge>}
            </div>
            {rs.answerNote && <p className="mt-1 text-xs text-muted">« {rs.answerNote} »</p>}
            {manage && r.status === "envoyee" && (
              <div className="mt-2 space-y-2">
                <SupplierLinkForm requestId={r.id} supplierId={sup.id} canEmail={!!mail && !!sup.email} />
                <details><summary className="cursor-pointer text-xs text-accent">Saisir sa réponse (reçue par téléphone ou e-mail)</summary>
                  <ActionForm action={recordAnswerAction} hidden={{ id: r.id, supplierId: sup.id }} submit="Enregistrer sa réponse" buttonClass={small} className="mt-2">
                    <div className="grid gap-2 sm:grid-cols-2">{lines.map((l) => {
                      const p = prices.get(sup.id)?.get(l.id);
                      return <div key={l.id}><Label htmlFor={`p-${rs.id}-${l.id}`}>{l.label} (€ HT / {l.unit})</Label><Input id={`p-${rs.id}-${l.id}`} name={`price:${l.id}`} inputMode="decimal" defaultValue={p ? fr(p) : ""} placeholder="vide = ne fournit pas" className="h-8" /></div>;
                    })}</div>
                  </ActionForm>
                </details>
              </div>
            )}
          </li>
        ))}</ul>
        {manage && open && others.length > 0 && (
          <ActionForm action={addSupplierAction} hidden={{ id: r.id }} submit="Consulter aussi" buttonClass={small} className="mt-3 flex flex-wrap items-end gap-2 space-y-0">
            <div><Label htmlFor="rfq-add">Ajouter un fournisseur</Label><Select id="rfq-add" name="supplierId" className="h-8 text-xs">{others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></div>
          </ActionForm>
        )}
      </Card>

      <Card className="mb-6" data-section="rfq-comparison">
        <CardTitle hint="Montant de chaque ligne = quantité × prix HT proposé par unité ; frais de livraison selon la règle de chaque fournisseur (fiche fournisseur).">Comparatif</CardTitle>
        {!answered ? <p className="text-sm text-muted">Les prix s&apos;affichent ici dès la première réponse.</p> : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead><tr><th>Produit</th>{suppliers.map((x) => <th key={x.rs.id} className="text-right">{x.supplier.name}</th>)}</tr></thead>
              <tbody>
                {lines.map((l) => {
                  const cl = c.lines.find((x) => x.lineId === l.id)!;
                  return (
                    <tr key={l.id} data-rfq-line={l.label}>
                      <td><span className="font-medium">{l.label}</span><span className="block text-xs text-muted">{qtyText(l)}</span></td>
                      {suppliers.map((x) => {
                        const amount = cl.offers.get(x.rs.supplierId);
                        const p = prices.get(x.rs.supplierId)?.get(l.id);
                        const best = cl.bestSupplierId === x.rs.supplierId;
                        return <td key={x.rs.id} className={`num text-right ${best ? "font-semibold text-success" : ""}`} data-best={best ? "1" : undefined}>
                          {amount ? <>{eur(amount)}<span className="block text-[11px] font-normal text-muted">{fr(p!)} € / {l.unit}{data.awarded.get(l.id) === x.rs.supplierId ? " · retenu" : ""}</span></> : <span className="text-xs text-muted">{x.rs.answeredAt ? "ne fournit pas" : "—"}</span>}
                        </td>;
                      })}
                    </tr>
                  );
                })}
                <tr><td className="text-xs text-muted">Livraison</td>{c.suppliers.map((x) => <td key={x.supplierId} className="num text-right text-xs">{x.covered ? eur(x.feeHt) : "—"}</td>)}</tr>
                <tr className="font-semibold"><td>Total HT</td>{c.suppliers.map((x) => <td key={x.supplierId} className="num text-right">{x.covered ? eur(x.totalHt) : "—"}{x.covered > 0 && !x.complete && <span className="block text-[11px] font-normal text-muted">{x.covered} ligne(s) sur {lines.length}</span>}</td>)}</tr>
              </tbody>
            </table>
          </div>
        )}
        {c.recommended && (
          <div className="mt-4" data-recommended={c.recommended.kind}>
            <Alert tone="info" title={c.recommended.kind === "par_ligne" ? `Conseil : le moins cher par ligne, ${eur(c.recommended.totalHt)} HT livraison comprise` : `Conseil : tout chez ${name.get(c.recommended.bySupplier[0]!.supplierId)}, ${eur(c.recommended.totalHt)} HT livraison comprise`}>
              <p className="text-xs">{planText(c.recommended)}.{c.perLine && c.single && c.recommended.kind === "un_fournisseur" && c.perLine.coverage === c.single.coverage ? ` Le moins cher par ligne coûterait ${eur(c.perLine.totalHt)} avec ${c.perLine.bySupplier.length} livraisons.` : ""}
                {c.perLine && c.perLine.coverage < lines.length ? ` ${lines.length - c.perLine.coverage} ligne(s) sans aucun prix.` : ""}
                {c.single && c.perLine && c.recommended.kind === "par_ligne" ? ` Économie de ${eur(Money.of(new D(c.single.totalHt.amount).minus(c.perLine.totalHt.amount)))} par rapport au meilleur fournisseur unique (${name.get(c.single.bySupplier[0]!.supplierId)}).` : ""}</p>
            </Alert>
          </div>
        )}
        {manage && r.status === "envoyee" && (c.perLine || c.single) && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {c.perLine && (
              <ActionForm action={awardAction} hidden={{ id: r.id, plan: "par_ligne" }} submit={`Créer ${c.perLine.bySupplier.length} bon(s) : moins cher par ligne`} pending="Création…" confirm="Créer les bons de commande en brouillon et clore la demande ?">
                <div><Label htmlFor="aw-pl">Livraison prévue le</Label><Input id="aw-pl" name="expectedDate" type="date" defaultValue={expected} className="h-8" /></div>
              </ActionForm>
            )}
            {c.single && (
              <ActionForm action={awardAction} hidden={{ id: r.id, plan: "un_fournisseur" }} submit={`Tout commander chez ${name.get(c.single.bySupplier[0]!.supplierId)}`} pending="Création…" confirm="Créer le bon de commande en brouillon et clore la demande ?">
                <div><Label htmlFor="aw-un">Livraison prévue le</Label><Input id="aw-un" name="expectedDate" type="date" defaultValue={expected} className="h-8" /></div>
              </ActionForm>
            )}
          </div>
        )}
        <p className="mt-3 text-[11px] text-muted">À l&apos;attribution, les prix reçus deviennent les offres des fournisseurs (source « demande de prix ») : le comparatif des achats et le prix prérempli des commandes en profitent.</p>
      </Card>

      {orders.length > 0 && (
        <Card className="mb-6"><CardTitle>Bons de commande créés</CardTitle>
          <ul className="space-y-2 text-sm">{orders.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2"><Link href={`/achats/commandes/${o.id}`} className="font-medium hover:text-accent">{o.number ?? "Brouillon"} · {name.get(o.supplierId)}</Link>
              <span className="flex items-center gap-2"><span className="num">{formatEUR(Money.of(o.totalHt))} HT</span><Badge>{ORDER_STATUS_LABELS[o.status as OrderStatus]}</Badge></span></li>
          ))}</ul>
        </Card>
      )}

      {manage && open && <ActionForm action={cancelAction} hidden={{ id: r.id }} submit="Annuler la demande" buttonClass={small} confirm="Annuler la demande ? Les liens des fournisseurs ne fonctionneront plus." />}
    </>
  );
}

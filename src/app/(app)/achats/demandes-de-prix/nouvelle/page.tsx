import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { priceRequestCatalog } from "@/lib/services/price-requests";
import { supplierRatings } from "@/lib/services/supplier-rating";
import { addDays } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, EmptyState, Input, Label, PageHeader, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { SupplierScoreBadge } from "@/components/purchases/supplier-score";
import { loadScope } from "../../../scope-data";
import { createPriceRequestAction } from "../actions";

export const metadata: Metadata = { title: "Nouvelle demande de prix" };
const fr = (v: string) => v.replace(/\.?0+$/, "").replace(".", ",");

export default async function NewPriceRequestPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("purchases.manage");
  const scope = await loadScope(s.ctx, await searchParams);
  const today = todayParis();
  const estId = scope.selection === "all" ? scope.establishments[0]?.id : scope.selection;
  if (!estId) return <><PageHeader eyebrow="ALTAIR Achats" title="Nouvelle demande de prix" /><Card><EmptyState title="Aucun établissement accessible" /></Card></>;
  const catalog = await priceRequestCatalog(s.ctx, estId);
  const ratings = await supplierRatings(s.ctx, [estId], today, { supplierIds: catalog.suppliers.map((x) => x.id) });
  const suggested = catalog.items.filter((i) => i.suggested).length;
  const items = [...catalog.items].sort((a, b) => Number(!!b.suggested) - Number(!!a.suggested));
  const supName = new Map(catalog.suppliers.map((x) => [x.id, x.name]));
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats" title="Nouvelle demande de prix"
        description="Les produits sous le stock cible sont déjà cochés avec la quantité recommandée, et les fournisseurs qui les vendent aussi. Ajustez, puis envoyez : chaque fournisseur répondra en ligne."
        actions={<Link href="/achats/demandes-de-prix" className="text-sm text-muted hover:text-fg">← Demandes de prix</Link>} />
      {scope.establishments.length > 1 && (
        <form method="get" className="mb-4 flex flex-wrap items-end gap-2" aria-label="Choisir l'établissement">
          <div><label htmlFor="np-e" className="mb-1.5 block text-[13px] font-medium text-fg/90">Établissement</label><Select id="np-e" name="e" defaultValue={estId} className="h-9 text-[13px]">{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>
          <button className={buttonClass("secondary", "sm") + " h-9"}>Changer</button>
        </form>
      )}
      {!catalog.items.length ? <Card><EmptyState title="Aucun produit">Créez vos produits (ou importez une facture) pour demander des prix.</EmptyState></Card> : (
        <ActionForm action={createPriceRequestAction} submit="Créer la demande" pending="Création…" hidden={{ establishmentId: estId }}>
          <Card>
            <CardTitle hint={suggested ? `${suggested} produit(s) à commander d'après le stock cible, cochés pour vous` : "Aucun produit sous le stock cible : cochez ceux à chiffrer"}>Produits et quantités</CardTitle>
            <div className="max-h-[28rem] overflow-auto">
              <table className={tableClass + " max-sm:[&_td]:border-b-0 max-sm:[&_td]:p-0"}>
                <thead className="max-sm:sr-only"><tr><th><span className="sr-only">Choisir</span></th><th>Produit</th><th className="text-right">Stock</th><th>Quantité</th><th>Vendu par</th></tr></thead>
                <tbody className="max-sm:block">{items.map((i) => (
                  <tr key={i.itemId} data-rfq-item={i.name} className="max-sm:grid max-sm:grid-cols-[auto_minmax(0,1fr)_auto] max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-2 max-sm:border-b max-sm:border-border/70 max-sm:py-3 max-sm:last:border-b-0">
                    <td><input type="checkbox" name={`pick:${i.itemId}`} defaultChecked={!!i.suggested} aria-label={`Demander le prix de ${i.name}`} className="h-4 w-4 shrink-0" /></td>
                    <td><span className="font-medium">{i.name}</span>{i.family && <span className="block text-xs text-muted">{i.family}</span>}</td>
                    <td className="num text-right text-xs max-sm:text-muted max-sm:before:content-['Stock_']">{i.stock ? `${fr(i.stock.toString())} ${i.unit}` : "—"}</td>
                    <td className="max-sm:col-span-2 max-sm:col-start-2"><div className="flex items-center gap-1.5"><Input name={`qty:${i.itemId}`} inputMode="decimal" defaultValue={i.suggested ? fr(i.suggested) : ""} className="h-8 w-20" aria-label={`Quantité de ${i.name}`} />
                      <span className="text-xs text-muted">{i.packSize ? `${(i.packLabel ?? "colis").toLowerCase()}(s) de ${fr(i.packSize)} ${i.unit}` : i.unit}</span></div></td>
                    <td className="text-xs text-muted max-sm:col-span-2 max-sm:col-start-2 max-sm:before:content-['Vendu_par_:_']">{i.supplierIds.map((x) => supName.get(x)).filter(Boolean).join(", ") || "—"}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </Card>
          <Card>
            <CardTitle hint="Cochés : ceux qui vendent au moins un produit à commander. La note vient de leurs commandes, livraisons et factures.">Fournisseurs consultés</CardTitle>
            <ul className="grid gap-2 sm:grid-cols-2">{catalog.suppliers.map((x) => (
              <li key={x.id}><label className="flex items-center gap-2 rounded-xl border border-border bg-surface-2/60 px-3 py-2.5 text-sm">
                <input type="checkbox" name="supplier" value={x.id} defaultChecked={x.suggested} className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1"><span className="font-medium">{x.name}</span><span className="block text-xs text-muted">{x.items} produit(s) déjà vendu(s){x.email ? "" : " · pas d'e-mail : lien à transmettre"}</span></span>
                <SupplierScoreBadge rating={ratings.get(x.id)} />
              </label></li>
            ))}</ul>
          </Card>
          <Card>
            <div className="grid gap-3 sm:grid-cols-3">
              <div><Label htmlFor="np-reply" required>Réponse attendue avant le</Label><Input id="np-reply" name="replyBy" type="date" defaultValue={addDays(today, 2)} min={today} /></div>
              <div><Label htmlFor="np-need">Livraison souhaitée le</Label><Input id="np-need" name="neededBy" type="date" defaultValue={addDays(today, 4)} min={today} /></div>
              <div><Label htmlFor="np-title">Titre (facultatif)</Label><Input id="np-title" name="title" maxLength={120} placeholder="Viandes de la semaine" /></div>
            </div>
            <div className="mt-3"><Label htmlFor="np-note">Message aux fournisseurs (facultatif)</Label>
              <textarea id="np-note" name="note" maxLength={1000} rows={2} className="w-full rounded-[10px] border border-border px-3 py-2 text-sm text-fg" placeholder="Livraison avant 10 h, quai rue de l'arrière." /></div>
          </Card>
        </ActionForm>
      )}
    </>
  );
}

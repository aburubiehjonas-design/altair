import { Badge, Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { cn } from "@/components/ui/cn";
import { formatEUR, formatQuantity, formatUnitPrice, Money } from "@/lib/finance";
import { PURCHASE_UNITS } from "@/lib/services/purchases";
import type { offerComparison } from "@/lib/services/supplier-offers";
import { archiveOfferAction, saveOfferAction, setOfferHiddenAction } from "../../../achats/actions";

type Comparison = NonNullable<Awaited<ReturnType<typeof offerComparison>>>;
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "date inconnue");
const plain = (v: string) => formatQuantity(v).replace(/\s/g, "");
const priceInput = (v: string) => formatUnitPrice(v).replace(/\s?€$/, "").replace(/\s/g, "");
const link = "text-xs font-medium hover:underline";

/**
 * Offres fournisseurs sur la fiche produit (v0.356, demande du porteur) : chaque ligne de mercuriale du produit, modifiable sur place
 * (fournisseur, référence, libellé, conditionnement, prix, contenu, date), à masquer dans Commandes ou à supprimer ; plus l'ajout d'une offre.
 * L'offre ouverte depuis Mercuriales › Références fournisseurs arrive dépliée.
 */
export function ProductOffers({ itemId, unit, cmp, suppliers, logos, canManage, open }: {
  itemId: string; unit: string; cmp: Comparison | null; suppliers: { id: string; name: string }[]; logos: Map<string, number | null>;
  canManage: boolean; open: string | null;
}) {
  const rows = cmp?.rows ?? [];
  const per = cmp ? cmp.base.label.replace(/^par /, "/ ") : "";
  return (
    <Card id="offres" className="scroll-mt-24">
      <CardTitle hint={rows.length ? `${rows.length} offre${rows.length > 1 ? "s" : ""} · comparées ${cmp!.base.label}` : undefined}>Offres fournisseurs</CardTitle>
      {!rows.length && <p className="mb-3 text-sm text-muted">Aucune offre pour ce produit. Déposez la mercuriale d&apos;un fournisseur ou ajoutez une offre ci-dessous.</p>}
      <ul className="space-y-3" data-product-offers>
        {rows.map((r) => {
          const o = r.offer.offer;
          return (
            <li key={o.id} id={`offre-${o.id}`} className={cn("scroll-mt-24 rounded-2xl border bg-surface", open === o.id ? "border-accent" : "border-border", o.hiddenAt && "opacity-80")} data-product-offer={o.id}>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <SupplierAvatar id={o.supplierId} name={r.offer.supplierName} logo={logos.get(o.supplierId) ?? null} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{r.offer.supplierName}</p>
                  <p className="text-xs text-muted">{[o.supplierRef ? `Réf. ${o.supplierRef}` : null, o.label, o.packLabel].filter(Boolean).join(" · ") || "Sans référence"}</p>
                </div>
                <div className="text-right">
                  <p className="num font-semibold">{r.normalized ? `${formatUnitPrice(r.normalized)} ${per}` : "Donnée manquante"}</p>
                  <p className="num text-xs text-muted">{formatEUR(Money.of(o.priceHt))} / {formatQuantity(o.contentQuantity)} {o.contentUnit} · {day(o.priceDate)}</p>
                </div>
                <div className="flex w-full flex-wrap gap-1.5 sm:w-auto">
                  {r.best && <Badge tone="success">Meilleur prix</Badge>}
                  {o.hiddenAt && <Badge tone="warning">Masqué dans Commandes</Badge>}
                </div>
              </div>
              {canManage && (
                <details open={open === o.id} className="border-t border-border px-4 py-3">
                  <summary className="cursor-pointer text-sm font-medium text-accent">Modifier cette offre</summary>
                  <ActionForm action={saveOfferAction} submit="Enregistrer" hidden={{ id: o.id, itemId }} className="mt-3">
                    <OfferFields prefix={o.id} unit={unit} suppliers={suppliers} initial={{
                      supplierId: o.supplierId, supplierRef: o.supplierRef ?? "", label: o.label ?? "", packLabel: o.packLabel ?? "",
                      priceHt: priceInput(o.priceHt), contentQuantity: plain(o.contentQuantity), contentUnit: o.contentUnit, priceDate: o.priceDate ?? "",
                    }} />
                  </ActionForm>
                  <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-border pt-3">
                    <ActionForm action={setOfferHiddenAction} submit={o.hiddenAt ? "Afficher dans Commandes" : "Masquer dans Commandes"} hidden={{ id: o.id, hidden: o.hiddenAt ? "0" : "1" }} buttonClass={`${link} text-muted hover:text-fg`} className="space-y-0" />
                    <ActionForm action={archiveOfferAction} submit="Supprimer l'offre" hidden={{ id: o.id }} buttonClass={`${link} text-danger`} className="space-y-0"
                      confirm={`Supprimer cette offre de ${r.offer.supplierName} ? Le produit ne sera plus proposé chez ce fournisseur dans Commandes ; les commandes passées restent intactes.`} />
                  </div>
                </details>
              )}
            </li>
          );
        })}
      </ul>
      {canManage && (
        <details className="mt-4 rounded-2xl border border-dashed border-border p-4" open={!rows.length}>
          <summary className="cursor-pointer text-sm font-semibold">Ajouter une offre</summary>
          {suppliers.length ? (
            <ActionForm action={saveOfferAction} submit="Ajouter l'offre" reset hidden={{ itemId }} className="mt-3">
              <OfferFields prefix="new" unit={unit} suppliers={suppliers} initial={{ supplierId: "", supplierRef: "", label: "", packLabel: "", priceHt: "", contentQuantity: "1", contentUnit: unit, priceDate: "" }} />
            </ActionForm>
          ) : <p className="mt-2 text-sm text-muted">Créez d&apos;abord un fournisseur dans Fournisseurs.</p>}
        </details>
      )}
    </Card>
  );
}

function OfferFields({ prefix, unit, suppliers, initial }: {
  prefix: string; unit: string; suppliers: { id: string; name: string }[];
  initial: { supplierId: string; supplierRef: string; label: string; packLabel: string; priceHt: string; contentQuantity: string; contentUnit: string; priceDate: string };
}) {
  const id = (k: string) => `of-${prefix}-${k}`;
  const units = PURCHASE_UNITS.includes(initial.contentUnit as never) ? PURCHASE_UNITS : [initial.contentUnit, ...PURCHASE_UNITS];
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div><Label htmlFor={id("sup")} required>Fournisseur</Label>
        <Select id={id("sup")} name="supplierId" required defaultValue={initial.supplierId}>
          {!initial.supplierId && <option value="" disabled>Choisir…</option>}
          {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </Select></div>
      <div><Label htmlFor={id("ref")}>Référence fournisseur</Label><Input id={id("ref")} name="supplierRef" defaultValue={initial.supplierRef} maxLength={60} /></div>
      <div><Label htmlFor={id("label")}>Libellé chez le fournisseur</Label><Input id={id("label")} name="label" defaultValue={initial.label} maxLength={120} /></div>
      <div><Label htmlFor={id("pack")}>Conditionnement</Label><Input id={id("pack")} name="packLabel" defaultValue={initial.packLabel} maxLength={60} placeholder="ex. Colis de 6" /></div>
      <div><Label htmlFor={id("price")} required>Prix HT (€)</Label><Input id={id("price")} name="priceHt" inputMode="decimal" required defaultValue={initial.priceHt} /></div>
      <div><Label htmlFor={id("qty")} required>Contenu</Label><Input id={id("qty")} name="contentQuantity" inputMode="decimal" required defaultValue={initial.contentQuantity} /></div>
      <div><Label htmlFor={id("unit")} required>Unité du contenu</Label>
        <Select id={id("unit")} name="contentUnit" defaultValue={initial.contentUnit || unit}>{units.map((u) => <option key={u} value={u}>{u}</option>)}</Select></div>
      <div><Label htmlFor={id("date")}>Date du prix</Label><Input id={id("date")} name="priceDate" type="date" defaultValue={initial.priceDate} /></div>
    </div>
  );
}

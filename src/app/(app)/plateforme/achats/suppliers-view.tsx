import Link from "next/link";
import { D } from "@/lib/finance";
import type { PSupplier } from "@/lib/services/platform-catalog-suppliers";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, Label, Select } from "@/components/ui/primitives";
import { createCatalogSupplierAction, deleteCatalogOfferAction, deleteCatalogSupplierAction, saveCatalogOfferAction, setCatalogSupplierHiddenAction, updateCatalogSupplierAction } from "./actions";

const CATEGORY_LABEL = { food: "Alimentaire", beverage: "Boissons", cleaning_maintenance: "Entretien", other: "Autre" } as const;
const DAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const NO_FAMILY = "Sans famille";
const num = (v: string, p = 2) => new D(v).toDecimalPlaces(p).toString().replace(".", ",");
type Offer = { id: string; supplierId: string; itemId: string; itemName: string; itemUnit: string; supplierRef: string | null; priceHt: string; contentQuantity: string; packLabel: string | null };

function SupplierFields({ s, prefix }: { s?: PSupplier; prefix: string }) {
  const f = (k: string) => `${prefix}-${k}`;
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="sm:col-span-2"><Label htmlFor={f("name")} required>Fournisseur</Label><Input id={f("name")} name="name" required maxLength={120} defaultValue={s?.name ?? ""} placeholder="Ex. Primeur du marché" /></div>
      <div><Label htmlFor={f("family")}>Famille</Label><Input id={f("family")} name="family" maxLength={60} defaultValue={s?.family ?? ""} placeholder="Ex. Poissons" /></div>
      <div><Label htmlFor={f("cat")}>Catégorie</Label><Select id={f("cat")} name="defaultCategory" defaultValue={s?.defaultCategory ?? "food"}>{Object.entries(CATEGORY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></div>
      <div className="sm:col-span-2"><Label htmlFor={f("oe")}>E-mails des commandes</Label><Input id={f("oe")} name="orderEmail" defaultValue={s?.orderEmail ?? ""} placeholder="commandes@fournisseur.fr" /></div>
      <div><Label htmlFor={f("min")}>Franco (€ HT)</Label><Input id={f("min")} name="minOrderHt" inputMode="decimal" defaultValue={s?.minOrderHt ? num(s.minOrderHt) : ""} /></div>
      <div><Label htmlFor={f("cut")}>Heure limite</Label><Input id={f("cut")} name="orderCutoff" type="time" defaultValue={s?.orderCutoff ?? ""} /></div>
      <div><Label htmlFor={f("lead")}>Délai (jours)</Label><Input id={f("lead")} name="leadTimeDays" inputMode="numeric" defaultValue={s?.leadTimeDays ?? ""} /></div>
      <fieldset className="sm:col-span-3"><legend className="mb-1 text-sm font-medium">Jours de livraison</legend>
        <div className="flex flex-wrap gap-3">{DAYS.map((d, i) => <label key={d} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="deliveryDays" value={i + 1} defaultChecked={s?.deliveryDays.includes(i + 1)} className="h-4 w-4 accent-[var(--accent)]" />{d}</label>)}</div>
      </fieldset>
      <div><Label htmlFor={f("fee")}>Frais de livraison</Label>
        <Select id={f("fee")} name="deliveryFeeMode" defaultValue={s?.deliveryFeeMode ?? "none"}><option value="none">Aucun</option><option value="fixed">Montant fixe</option>{s?.deliveryFeeMode === "tiers" && <option value="tiers">Offerts dès le franco</option>}</Select>
        {s?.deliveryFeeTiers && <input type="hidden" name="deliveryFeeTiers" value={JSON.stringify(s.deliveryFeeTiers)} />}
      </div>
      <div><Label htmlFor={f("fix")}>Montant (€ HT)</Label><Input id={f("fix")} name="deliveryFeeFixed" inputMode="decimal" defaultValue={s?.deliveryFeeFixed ? num(s.deliveryFeeFixed) : ""} /></div>
      <div><Label htmlFor={f("tel")}>Téléphone</Label><Input id={f("tel")} name="phone" maxLength={30} defaultValue={s?.phone ?? ""} /></div>
      <div className="sm:col-span-3"><Label htmlFor={f("note")}>Cas particulier</Label><Input id={f("note")} name="orderNote" maxLength={300} defaultValue={s?.orderNote ?? ""} placeholder="Ex. Commande le dimanche pour le lundi" /></div>
      <input type="hidden" name="email" value={s?.email ?? ""} /><input type="hidden" name="siret" value={s?.siret ?? ""} />
      <input type="hidden" name="addressLine" value={s?.addressLine ?? ""} /><input type="hidden" name="postalCode" value={s?.postalCode ?? ""} /><input type="hidden" name="city" value={s?.city ?? ""} />
    </div>
  );
}

const rule = (s: PSupplier) => [
  s.deliveryDays.length ? s.deliveryDays.map((d) => DAYS[d - 1]).join(" ") : null,
  s.orderCutoff ? `avant ${s.orderCutoff.replace(":", " h ")}` : null,
  s.leadTimeDays !== null ? `J-${s.leadTimeDays}` : null,
  s.minOrderHt ? `franco ${num(s.minOrderHt)} €` : null,
].filter(Boolean).join(" · ");

/** Vue Fournisseurs et prix de la base Achats commune (v0.227). */
export function SuppliersView({ suppliers, offers, restaurantsPerSupplier, items, q, showHidden, open }: {
  suppliers: PSupplier[]; offers: Offer[]; restaurantsPerSupplier: Map<string, number>; items: { name: string; unit: string }[]; q: string; showHidden: boolean;
  /** Fournisseur dont la fiche et les prix sont ouverts (v0.242 : un seul à la fois, la page reste légère). */
  open?: string | null;
}) {
  const href = (id: string | null) => {
    const u = new URLSearchParams({ vue: "fournisseurs" });
    if (q) u.set("q", q);
    if (showHidden) u.set("masques", "1");
    if (id) u.set("ouvrir", id);
    return `/plateforme/achats?${u.toString()}${id ? `#f-${id}` : ""}`;
  };
  const shown = suppliers.filter((s) => (!q || `${s.name} ${s.family ?? ""}`.toLowerCase().includes(q)) && (showHidden || !s.hiddenAt));
  const families = [...new Set(shown.map((s) => s.family ?? NO_FAMILY))].sort((a, b) => (a === NO_FAMILY ? 1 : b === NO_FAMILY ? -1 : a.localeCompare(b, "fr")));
  const bySupplier = new Map<string, Offer[]>();
  for (const o of offers) bySupplier.set(o.supplierId, [...(bySupplier.get(o.supplierId) ?? []), o]);
  return (
    <>
      <Card className="mb-6" data-catalog-supplier-new>
        <CardTitle hint="Numéro client et contact restent propres à chaque restaurant">Ajouter un fournisseur</CardTitle>
        <ActionForm action={createCatalogSupplierAction} submit="Ajouter à la base" reset><SupplierFields prefix="ns" /></ActionForm>
      </Card>
      {open && <datalist id="catalog-items">{items.map((i) => <option key={`${i.name}|${i.unit}`} value={`${i.name} · ${i.unit}`} />)}</datalist>}
      {!shown.length ? <EmptyState title={suppliers.length ? "Aucun fournisseur ne correspond" : "Aucun fournisseur"}>{suppliers.length ? "Changez la recherche." : "Importez l'export fournisseurs et le planning, ou ajoutez un premier fournisseur."}</EmptyState> : (
        <div className="space-y-5" data-catalog-suppliers>
          {families.map((fam) => {
            const rows = shown.filter((s) => (s.family ?? NO_FAMILY) === fam);
            return (
              <section key={fam}>
                <h2 className="mb-2 flex items-baseline justify-between text-sm font-semibold uppercase tracking-wider text-fg/80"><span>{fam}</span><span className="text-xs text-muted">{rows.length}</span></h2>
                <ul className="divide-y divide-border rounded-2xl border border-border bg-surface shadow-xs">
                  {rows.map((s) => {
                    const list = bySupplier.get(s.id) ?? [];
                    const n = restaurantsPerSupplier.get(s.id) ?? 0;
                    return (
                      <li key={s.id} id={`f-${s.id}`} className="scroll-mt-24 px-4 py-3" data-catalog-supplier={s.name}>
                        <div className="flex flex-wrap items-center gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="font-medium">{s.name}{s.hiddenAt && <Badge tone="warning" className="ml-2">Masqué</Badge>}</p>
                            <p className="text-xs text-muted">{rule(s) || "Sans planning"} · {list.length} prix · chez {n} restaurant{n > 1 ? "s" : ""}</p>
                            {s.orderNote && <p className="text-xs font-medium text-danger">{s.orderNote}</p>}
                          </div>
                          <ActionForm action={setCatalogSupplierHiddenAction} submit={s.hiddenAt ? "Afficher" : "Masquer"} hidden={{ id: s.id, hidden: s.hiddenAt ? "0" : "1" }} buttonClass="text-xs font-medium text-muted hover:text-fg hover:underline" className="space-y-0" />
                          <ActionForm action={deleteCatalogSupplierAction} submit="Supprimer" hidden={{ id: s.id }} confirm={`Supprimer « ${s.name} » et ses prix de la base ? Retiré aussi chez les restaurants qui ne l'utilisent pas.`} buttonClass="text-xs font-medium text-danger hover:underline" className="space-y-0" />
                        </div>
                        {open !== s.id ? <Link href={href(s.id)} className="mt-1 inline-block text-xs font-medium text-accent">Fiche et prix</Link> : (
                          <div className="mt-3 space-y-4" data-catalog-supplier-open>
                            <ActionForm action={updateCatalogSupplierAction} submit="Enregistrer la fiche" hidden={{ id: s.id }}><SupplierFields s={s} prefix={`s-${s.id}`} /></ActionForm>
                            {list.length > 0 && (
                              <ul className="divide-y divide-border rounded-xl border border-border" data-catalog-offers>
                                {list.map((o) => (
                                  <li key={o.id} className="flex flex-wrap items-end gap-2 px-3 py-2 text-sm" data-catalog-offer={o.itemName}>
                                    <div className="min-w-40 flex-1"><p className="font-medium">{o.itemName}</p><p className="text-xs text-muted">{o.supplierRef ? `Réf. ${o.supplierRef} · ` : ""}{o.packLabel ? `${o.packLabel} de ${num(o.contentQuantity, 3)} ${o.itemUnit}` : `par ${o.itemUnit}`}</p></div>
                                    <ActionForm action={saveCatalogOfferAction} submit="OK" hidden={{ id: o.id, supplierId: s.id, itemId: o.itemId, supplierRef: o.supplierRef ?? "", packLabel: o.packLabel ?? "" }} className="flex items-end gap-2 space-y-0"
                                      buttonClass="h-9 rounded-lg border border-border px-3 text-xs font-medium hover:border-accent hover:text-accent">
                                      <label className="text-xs text-muted">Prix HT<Input name="priceHt" inputMode="decimal" defaultValue={num(o.priceHt, 4)} className="h-9 w-24" /></label>
                                      <label className="text-xs text-muted">Contenu<Input name="contentQuantity" inputMode="decimal" defaultValue={num(o.contentQuantity, 3)} className="h-9 w-20" /></label>
                                    </ActionForm>
                                    <ActionForm action={deleteCatalogOfferAction} submit="Retirer" hidden={{ id: o.id }} buttonClass="h-9 text-xs font-medium text-danger hover:underline" className="space-y-0" />
                                  </li>
                                ))}
                              </ul>
                            )}
                            <ActionForm action={saveCatalogOfferAction} submit="Ajouter le prix" hidden={{ supplierId: s.id }} reset>
                              <div className="grid gap-2 sm:grid-cols-5">
                                <div className="sm:col-span-2"><Label htmlFor={`o-${s.id}-item`} required>Produit</Label><Input id={`o-${s.id}-item`} name="item" list="catalog-items" required placeholder="Choisir un produit de la base" /></div>
                                <div><Label htmlFor={`o-${s.id}-ref`}>Référence</Label><Input id={`o-${s.id}-ref`} name="supplierRef" maxLength={60} /></div>
                                <div><Label htmlFor={`o-${s.id}-price`} required>Prix HT</Label><Input id={`o-${s.id}-price`} name="priceHt" inputMode="decimal" required /></div>
                                <div><Label htmlFor={`o-${s.id}-qty`}>Contenu</Label><Input id={`o-${s.id}-qty`} name="contentQuantity" inputMode="decimal" placeholder="1" /></div>
                              </div>
                            </ActionForm>
                            <Link href={href(null)} scroll={false} className="inline-block text-xs font-medium text-muted hover:text-fg">Fermer</Link>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

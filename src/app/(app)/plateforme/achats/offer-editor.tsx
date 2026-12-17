import { D } from "@/lib/finance";
import { NET_UNITS, PACK_CHOICES } from "@/lib/services/platform/platform-catalog";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Input, Select } from "@/components/ui/primitives";
import {
  deleteCatalogOfferAction,
  saveCatalogOfferAction,
  setAccountOfferPriceAction,
  setCatalogOfferRestaurantsAction,
} from "./actions";

export type CatalogOffer = {
  id: string;
  supplierId: string;
  itemId: string;
  itemName: string;
  itemUnit: string;
  supplierRef: string | null;
  label: string | null;
  priceHt: string;
  contentQuantity: string;
  packLabel: string | null;
  netQuantity: string | null;
  netUnit: string | null;
  restricted: boolean;
  restaurantIds: string[];
  /** Prix propre à l'établissement choisi (v0.302) ; null = prix de la base. */
  accountPriceHt?: string | null;
};
export type Client = { id: string; name: string };

const num = (v: string, p = 2) => new D(v).toDecimalPlaces(p).toString().replace(".", ",");
const field = "text-xs text-muted";
/** Prix : au moins deux décimales (3,90), jusqu'à quatre (0,1235). */
const price = (v: string) => {
  const d = new D(v).toDecimalPlaces(4);
  return (d.decimalPlaces() < 2 ? d.toFixed(2) : d.toString()).replace(".", ",");
};

/** Résumé d'un prix : « Carton de 6 bouteille · 75 cl · Réf. 123 ». */
export function offerSummary(o: CatalogOffer) {
  return [
    o.packLabel
      ? `${o.packLabel}${/pack de \d/i.test(o.packLabel) ? "" : ` de ${num(o.contentQuantity, 3)}`} ${o.itemUnit}`
      : `par ${o.itemUnit}`,
    o.netQuantity && o.netUnit ? `${num(o.netQuantity, 3)} ${o.netUnit}` : null,
    o.supplierRef ? `Réf. ${o.supplierRef}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Un prix de la mercuriale d'un fournisseur, modifiable en détail (v0.259, demande du porteur du 07/12/2026) : prix HT,
 * conditionnement, contenu, poids ou volume et son unité, référence ; et les restaurants qui peuvent l'utiliser.
 */
export function OfferEditor({
  o,
  title,
  clients,
  account = null,
}: {
  o: CatalogOffer;
  title: string;
  clients: Client[];
  account?: Client | null;
}) {
  const packs = [
    ...PACK_CHOICES,
    ...(o.packLabel && !(PACK_CHOICES as readonly string[]).includes(o.packLabel) ? [o.packLabel] : []),
  ];
  const chosen = new Set(o.restaurantIds);
  return (
    <li className="px-3 py-2 text-sm" data-catalog-offer={title}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-40 flex-1">
          <p className="font-medium">
            {title}
            {o.restricted && (
              <Badge tone="info" className="ml-2">
                {o.restaurantIds.length} restaurant{o.restaurantIds.length > 1 ? "s" : ""}
              </Badge>
            )}
          </p>
          <p className="text-xs text-muted">{offerSummary(o)}</p>
        </div>
        {account ? (
          <p className="num text-right font-semibold" data-offer-account-price>
            {price(o.accountPriceHt ?? o.priceHt)} € HT
            <span className="block text-xs font-normal text-muted">
              {o.accountPriceHt ? `propre à ${account.name} · base ${price(o.priceHt)} €` : "prix de la base"}
            </span>
          </p>
        ) : (
          <p className="num font-semibold">{price(o.priceHt)} € HT</p>
        )}
        <ActionForm
          action={deleteCatalogOfferAction}
          submit="Retirer"
          hidden={{ id: o.id }}
          confirm={`Retirer le prix de « ${title} » ?`}
          buttonClass="text-xs font-medium text-danger hover:underline"
          className="space-y-0"
        />
      </div>
      {account && (
        <details className="mt-1" data-offer-account-edit>
          <summary className="cursor-pointer text-xs font-medium text-accent">Prix pour {account.name}</summary>
          <ActionForm
            action={setAccountOfferPriceAction}
            submit="Enregistrer"
            hidden={{ id: o.id, org: account.id }}
            className="mt-2 flex flex-wrap items-end gap-2 space-y-0"
            buttonClass="h-9 rounded-lg bg-accent px-3 text-xs font-semibold text-white"
          >
            <label className={field}>
              Prix HT (€) pour {account.name}
              <Input
                name="priceHt"
                inputMode="decimal"
                defaultValue={o.accountPriceHt ? price(o.accountPriceHt) : ""}
                placeholder={price(o.priceHt)}
                className="h-9 w-32"
              />
            </label>
            <span className="pb-2 text-xs text-muted">Vide = prix de la base ({price(o.priceHt)} €)</span>
          </ActionForm>
        </details>
      )}
      <details className="mt-1 group" data-offer-edit>
        <summary className="cursor-pointer text-xs font-medium text-accent">
          {account ? "Modifier le prix de la base" : "Modifier"}
        </summary>
        <ActionForm
          action={saveCatalogOfferAction}
          submit="Enregistrer"
          hidden={{ id: o.id, supplierId: o.supplierId, itemId: o.itemId }}
          className="mt-2 space-y-2"
          buttonClass="h-9 rounded-lg bg-accent px-3 text-xs font-semibold text-white"
        >
          <div className="grid gap-2 sm:grid-cols-4 lg:grid-cols-7">
            <label className={field}>
              Prix HT (€)
              <Input name="priceHt" inputMode="decimal" required defaultValue={price(o.priceHt)} className="h-9" />
            </label>
            <label className={field}>
              Conditionnement
              <Select name="packLabel" defaultValue={o.packLabel ?? ""} className="h-9">
                <option value="">À l&apos;unité</option>
                {packs.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </label>
            <label className={field}>
              Contenu ({o.itemUnit})
              <Input
                name="contentQuantity"
                inputMode="decimal"
                defaultValue={num(o.contentQuantity, 3)}
                className="h-9"
              />
            </label>
            <label className={field}>
              Poids / volume
              <Input
                name="netQuantity"
                inputMode="decimal"
                defaultValue={o.netQuantity ? num(o.netQuantity, 3) : ""}
                placeholder="Ex. 0,75"
                className="h-9"
              />
            </label>
            <label className={field}>
              Unité
              <Select name="netUnit" defaultValue={o.netUnit ?? ""} className="h-9">
                <option value="">—</option>
                {NET_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </Select>
            </label>
            <label className={field}>
              Référence
              <Input name="supplierRef" maxLength={60} defaultValue={o.supplierRef ?? ""} className="h-9" />
            </label>
            <label className={field}>
              Libellé fournisseur
              <Input name="label" maxLength={160} defaultValue={o.label ?? ""} className="h-9" />
            </label>
          </div>
        </ActionForm>
      </details>
      <details className="mt-1" data-offer-restaurants>
        <summary className="cursor-pointer text-xs font-medium text-accent">
          Restaurants : {o.restricted ? `${o.restaurantIds.length} sur ${clients.length}` : "tous"}
        </summary>
        <ActionForm
          action={setCatalogOfferRestaurantsAction}
          submit="Enregistrer"
          hidden={{ id: o.id }}
          className="mt-2 space-y-2"
          buttonClass="h-9 rounded-lg bg-accent px-3 text-xs font-semibold text-white"
        >
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                name="mode"
                value="tous"
                defaultChecked={!o.restricted}
                className="accent-[var(--accent)]"
              />{" "}
              Tous les restaurants
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                name="mode"
                value="choisis"
                defaultChecked={o.restricted}
                className="accent-[var(--accent)]"
              />{" "}
              Seulement ceux cochés
            </label>
          </div>
          {clients.length ? (
            <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
              {clients.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="org"
                    value={c.id}
                    defaultChecked={chosen.has(c.id)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />{" "}
                  {c.name}
                </label>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted">Aucun restaurant abonné à Achats pour l&apos;instant.</p>
          )}
        </ActionForm>
      </details>
    </li>
  );
}

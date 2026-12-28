import { packName } from "@/lib/purchasing/count-units";
import { deNom } from "@/lib/format/lieu";
import { OpenedSince } from "@/components/ui/opened-since";
import { unitCount } from "@/lib/format/quantite";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { cn } from "@/components/ui/cn";
import { D, formatEUR, formatQuantity, formatUnitPrice, Money } from "@/lib/finance";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { offerPackSize } from "@/lib/services/purchasing/supplier-offers-lecture";
import { type offerComparison } from "@/lib/services/purchasing/supplier-offers-comparaison";
import { offerUnitPrice } from "@/lib/finance";
import { archiveOfferAction, saveOfferAction, setOfferHiddenAction } from "../../../achats/actions";
import { OfferFields, type OfferFieldsInitial, type OfferMode } from "./offer-fields";

type Comparison = NonNullable<Awaited<ReturnType<typeof offerComparison>>>;
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "date inconnue");
const plain = (v: string) => formatQuantity(v).replace(/\s/g, "");
const priceInput = (v: string) => formatUnitPrice(v).replace(/\s?€$/, "").replace(/\s/g, "");
const link = "text-xs font-medium hover:underline";

/**
 * Offres fournisseurs sur la fiche produit (v0.357, demande du porteur) : chaque ligne de mercuriale du produit, modifiable sur place
 * (fournisseur, référence, libellé, conditionnement, prix, contenu, date), à masquer dans Commandes ou à supprimer ; plus l'ajout d'une offre.
 * L'offre ouverte depuis Mercuriales › Références fournisseurs arrive dépliée.
 */
export function ProductOffers({
  itemId,
  itemName,
  unit,
  cmp,
  suppliers,
  logos,
  canManage,
  canDelete,
  open,
}: {
  itemId: string;
  itemName: string;
  unit: string;
  cmp: Comparison | null;
  suppliers: { id: string; name: string }[];
  logos: Map<string, number | null>;
  canManage: boolean;
  /** Faux pour une personne limitée à un établissement : l'offre sert à tous. */
  canDelete: boolean;
  open: string | null;
}) {
  const rows = cmp?.rows ?? [];
  const per = cmp ? cmp.base.label.replace(/^par /, "/ ") : "";
  const units = PURCHASE_UNITS.includes(unit as never) ? PURCHASE_UNITS : [unit, ...PURCHASE_UNITS];
  return (
    <Card id="offres" className="scroll-mt-24">
      <CardTitle
        hint={
          rows.length ? `${rows.length} offre${rows.length > 1 ? "s" : ""} · comparées ${cmp!.base.label}` : undefined
        }
      >
        Offres fournisseurs
      </CardTitle>
      {!rows.length && (
        <p className="mb-3 text-sm text-muted">
          Aucune offre pour ce produit. Déposez la mercuriale d&apos;un fournisseur ou ajoutez une offre ci-dessous.
        </p>
      )}
      <ul className="space-y-3" data-product-offers>
        {rows.map((r) => {
          const o = r.offer.offer;
          const pack = offerPackSize(o, unit),
            unitPrice = offerUnitPrice(
              { priceHt: o.priceHt, contentQuantity: o.contentQuantity, contentUnit: o.contentUnit },
              unit,
            );
          // Vendu au kilo, à l'unité… : « 7,00 € / 1 kg » redisait « 7,00 € / kg » juste au-dessus (C03-320).
          const repeated =
            !!r.normalized &&
            r.normalized.eq(o.priceHt) &&
            new D(o.contentQuantity).eq(1) &&
            cmp?.base.label === `par ${o.contentUnit}`;
          return (
            <li
              key={o.id}
              id={`offre-${o.id}`}
              className={cn(
                "scroll-mt-24 rounded-2xl border bg-surface",
                open === o.id ? "border-accent" : "border-border",
                o.hiddenAt && "border-dashed bg-surface-2/40",
              )}
              data-product-offer={o.id}
            >
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <SupplierAvatar
                  id={o.supplierId}
                  name={r.offer.supplierName}
                  logo={logos.get(o.supplierId) ?? null}
                  size="sm"
                />
                <div className="min-w-0 flex-1 basis-40">
                  <p className="font-semibold">{r.offer.supplierName}</p>
                  <p className="text-xs text-muted">
                    {[o.supplierRef ? `Réf. ${o.supplierRef}` : null, o.label, o.packLabel]
                      .filter(Boolean)
                      .join(" · ") || "Sans référence"}
                  </p>
                </div>
                <div className="ml-auto text-right">
                  <p className="num font-semibold">
                    {r.normalized ? `${formatUnitPrice(r.normalized)} ${per}` : "Donnée manquante"}
                  </p>
                  <p className="num text-xs text-muted">
                    {!repeated &&
                      `${formatEUR(Money.of(o.priceHt))} / ${unitCount(o.contentQuantity, o.contentUnit)} · `}
                    {day(o.priceDate)}
                  </p>
                  {pack && unitPrice && (
                    <p className="num text-xs font-medium" data-offer-pack-price>
                      {packName(o.packLabel) ?? "Colis"} x{plain(pack)} :{" "}
                      {formatEUR(Money.of(unitPrice.times(pack)).round())} HT
                    </p>
                  )}
                </div>
                <div className="flex w-full flex-wrap gap-1.5 sm:w-auto">
                  {r.best && <Badge tone="success">Meilleur prix</Badge>}
                  {o.hiddenAt && <Badge tone="warning">Masqué dans Commandes</Badge>}
                </div>
              </div>
              {canManage && (
                <details open={open === o.id} className="border-t border-border px-4 py-3">
                  <summary className="cursor-pointer text-sm font-medium text-accent">Modifier cette offre</summary>
                  <ActionForm
                    action={saveOfferAction}
                    submit="Enregistrer"
                    hidden={{ id: o.id, itemId }}
                    lus={shownOffer(initialOffer(o, unit), unit)}
                    className="mt-3"
                  >
                    <OpenedSince />
                    <OfferFields
                      prefix={o.id}
                      unit={unit}
                      units={units}
                      suppliers={suppliers}
                      itemName={itemName}
                      initial={initialOffer(o, unit)}
                    />
                  </ActionForm>
                  <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-border pt-3">
                    <ActionForm
                      action={setOfferHiddenAction}
                      submit={o.hiddenAt ? "Afficher dans Commandes" : "Masquer dans Commandes"}
                      hidden={{ id: o.id, hidden: o.hiddenAt ? "0" : "1" }}
                      buttonClass={`${link} text-muted hover:text-fg`}
                      className="space-y-0"
                    />
                    {canDelete && (
                      <ActionForm
                        action={archiveOfferAction}
                        submit="Supprimer l'offre"
                        hidden={{ id: o.id }}
                        buttonClass={`${link} text-danger`}
                        className="space-y-0"
                        confirm={`Supprimer cette offre ${deNom(r.offer.supplierName)} ? Le produit ne sera plus proposé chez ce fournisseur dans Commandes ; les commandes passées restent intactes.`}
                      />
                    )}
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
              <OfferFields
                prefix="new"
                unit={unit}
                units={units}
                suppliers={suppliers}
                itemName={itemName}
                initial={{
                  supplierId: "",
                  supplierRef: "",
                  label: "",
                  packLabel: "",
                  priceHt: "",
                  contentQuantity: "1",
                  contentUnit: unit,
                  priceDate: "",
                  mode: "unite",
                  packCount: "",
                }}
              />
            </ActionForm>
          ) : (
            <p className="mt-2 text-sm text-muted">Créez d&apos;abord un fournisseur dans Fournisseurs.</p>
          )}
        </details>
      )}
    </Card>
  );
}

/** Mode de prix d'une offre existante : à l'unité, au colis (contenu = colis) ou autre quantité (v0.417). */
function initialMode(
  o: { contentQuantity: string; contentUnit: string; packLabel: string | null; orderPackSize: string | null },
  unit: string,
): { mode: OfferMode; packCount: string } {
  const q = Number(o.contentQuantity),
    pack = o.orderPackSize ? plain(o.orderPackSize) : "";
  if (o.contentUnit !== unit) return { mode: "autre", packCount: pack };
  if (q === 1) return { mode: "unite", packCount: pack };
  if (!o.orderPackSize || Number(o.orderPackSize) === q) return { mode: "colis", packCount: plain(o.contentQuantity) };
  return { mode: "autre", packCount: pack };
}

function initialOffer(
  o: Parameters<typeof initialMode>[0] & {
    supplierId: string;
    supplierRef: string | null;
    label: string | null;
    priceHt: string;
    priceDate: string | null;
  },
  unit: string,
): OfferFieldsInitial {
  return {
    supplierId: o.supplierId,
    supplierRef: o.supplierRef ?? "",
    label: o.label ?? "",
    packLabel: o.packLabel ?? "",
    priceHt: priceInput(o.priceHt),
    contentQuantity: plain(o.contentQuantity),
    contentUnit: o.contentUnit,
    priceDate: o.priceDate ?? "",
    ...initialMode(o, unit),
  };
}

/** Ce que les cases envoient si personne n'y touche (les cases cachées de `OfferFields` comprises). */
function shownOffer({ mode, ...i }: OfferFieldsInitial, unit: string): Record<string, string> {
  return { ...i, priceMode: mode, contentUnit: mode === "autre" ? i.contentUnit || unit : unit };
}

/** Page Stock : le tableau des produits. */
import { priceOrigin } from "@/lib/purchasing/price-origin";
import { orderNeed } from "@/lib/purchasing/order-need";
import { unitCount } from "@/lib/format/quantite";
import Link from "next/link";
import { ProductThumb } from "@/components/purchasing/module-header";
import { productImage } from "@/lib/purchasing/product-images";
import type { itemDisplayPhotos } from "@/lib/services/purchasing/product-photo-library";
import type { StockRow } from "@/lib/services/purchasing/stocks-niveaux";
import { formatEUR, formatQuantity, formatUnitPrice, type D } from "@/lib/finance";
import { Badge, tableClass } from "@/components/ui/primitives";
import { PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { day } from "./commun";

const statusBadge = (r: StockRow) =>
  ({
    inconnu: <Badge>Inconnu</Badge>,
    rupture: <Badge tone="danger">Rupture</Badge>,
    sous_minimum: <Badge tone="warning">Sous le minimum</Badge>,
    ok: <Badge tone="success">OK</Badge>,
  })[r.status];

/** Stock théorique (FIN-STOCK-005) : chiffre séparé, jamais à la place du stock compté. */
function theoCell(r: StockRow) {
  const t = r.theoretical;
  if (!t) return <span className="text-xs font-normal text-muted">Donnée manquante</span>;
  // Donnée manquante d'abord : sans inventaire validé ou sans vente importée, rien n'est mesuré (ni couvert, ni non couvert).
  if (t.consumed === null || t.quantity === null) {
    const reason = r.uncounted
      ? "Case laissée vide au dernier inventaire : stock inconnu."
      : t.since
        ? "Aucune vente importée depuis le dernier inventaire."
        : "Aucun inventaire validé.";
    return (
      <span data-manque={reason} className="text-xs font-normal text-muted" title={reason}>
        Donnée manquante
      </span>
    );
  }
  if (!t.covered)
    return (
      <span className="text-xs text-muted" title={t.warnings.join(" ")}>
        non couvert
      </span>
    );
  const title = [
    `Stock en continu (${formatQuantity(r.quantity!)} : dernier inventaire + entrées − pertes) − consommation théorique (${unitCount(t.consumed, r.item.unit)}) depuis l'inventaire du ${day(t.since!)}.`,
    "Estimation de gestion : ventes × fiches techniques.",
    ...t.warnings,
  ].join(" ");
  return (
    <span title={title} className={t.quantity.lt(0) ? "text-danger" : undefined}>
      {unitCount(t.quantity, r.item.unit)}
      {t.warnings.length > 0 && (
        <span className="ml-1 text-xs text-warning" aria-label="Avertissement">
          !
        </span>
      )}
    </span>
  );
}

/** Une carte par produit au téléphone. */
export function TableauDuStock({
  est,
  rows,
  own,
  incoming,
  noInventory,
  withLevels,
}: {
  est: string;
  rows: StockRow[];
  own: Awaited<ReturnType<typeof itemDisplayPhotos>>;
  /** Déjà en livraison, par produit. */ incoming: Map<string, D>;
  /** Aucun inventaire validé : les colonnes de quantité disparaissent. */ noInventory: boolean;
  /** Au moins un seuil réglé. */ withLevels: boolean;
}) {
  return (
    <table className={`${tableClass} ${PHONE_CARDS_TROIS} md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5`}>
      <thead>
        <tr>
          <th>Produit</th>
          {!noInventory && <th className="text-right">En stock</th>}
          {!noInventory && (
            <th
              className="text-right"
              title="Stock en continu (dernier inventaire + entrées − pertes) − consommation théorique (ventes × fiches) depuis le dernier inventaire. Estimation de gestion, ne remplace pas le stock en continu."
            >
              Théorique
            </th>
          )}
          {withLevels && <th className="text-right">Minimum / cible</th>}
          {!noInventory && <th className="text-right">À commander</th>}
          <th className="text-right">Dernier prix HT</th>
          {!noInventory && <th className="text-right">Valeur HT</th>}
          {!noInventory && <th>État</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <LigneDuStock
            key={r.item.id}
            est={est}
            r={r}
            photo={own.get(r.item.id)}
            incoming={incoming.get(r.item.id)}
            noInventory={noInventory}
            withLevels={withLevels}
          />
        ))}
      </tbody>
    </table>
  );
}

/** Quantités, seuils, prix, valeur et état d'un produit. */
function LigneDuStock({
  est,
  r,
  photo,
  incoming,
  noInventory,
  withLevels,
}: {
  est: string;
  r: StockRow;
  photo: Parameters<typeof productImage>[3];
  incoming: D | undefined;
  noInventory: boolean;
  withLevels: boolean;
}) {
  const need = orderNeed(r.toOrder, incoming);
  return (
    <tr>
      <td className="case-large -order-2">
        <span className="flex items-start gap-3">
          <ProductThumb src={productImage(r.item.name, r.item.family, r.item.category, photo)} size="sm" />
          <span className="min-w-0">
            <Link href={`/stocks/produits/${r.item.id}?e=${est}`} className="font-medium hover:text-accent">
              {r.item.name}
            </Link>
            <div className="mt-0.5 flex flex-wrap gap-1">
              {r.item.family && <Badge>{r.item.family}</Badge>}
              {r.item.storageZone && <span className="text-xs text-muted">{r.item.storageZone}</span>}
            </div>
          </span>
        </span>
      </td>
      {!noInventory && (
        <td data-label="En stock" className="num text-right font-medium">
          {r.quantity === null ? (
            <span
              className="text-xs font-normal text-muted"
              title={r.uncounted ? "Case laissée vide au dernier inventaire." : "Aucun inventaire validé."}
            >
              {r.uncounted ? "Non compté" : "Donnée manquante"}
            </span>
          ) : (
            unitCount(r.quantity, r.item.unit)
          )}
        </td>
      )}
      {!noInventory && (
        <td
          data-label="Théorique"
          className={`num text-right ${vide(r.quantity === null)}`}
          data-theoretical={r.item.name}
        >
          {theoCell(r)}
        </td>
      )}
      {withLevels && (
        <td
          data-label="Minimum / cible"
          className={`num whitespace-nowrap text-right text-muted ${vide(!r.minStock && !r.targetStock)}`}
        >
          {r.minStock || r.targetStock
            ? `${r.minStock ? formatQuantity(r.minStock) : "—"} / ${r.targetStock ? formatQuantity(r.targetStock) : "—"}`
            : "—"}
        </td>
      )}
      {!noInventory && (
        <td data-label="À commander" className={`num text-right ${vide(!need.left?.gt(0) && !need.incoming)}`}>
          <span className="min-w-0">
            {need.left?.gt(0) ? unitCount(need.left, r.item.unit) : "—"}
            {need.incoming && (
              <span className="block text-xs text-muted" data-stock-incoming>
                {unitCount(need.incoming, r.item.unit)} en livraison
              </span>
            )}
          </span>
        </td>
      )}
      <td data-label="Dernier prix HT" className="num text-right">
        {r.price ? (
          <span className="whitespace-nowrap" title={priceOrigin(r.price)}>
            {formatUnitPrice(r.price.price)}
            <span className="block whitespace-normal text-xs text-muted">
              {`/ ${r.item.unit}${r.price.source === "catalogue" ? " · cat." : ""}`}
            </span>
          </span>
        ) : (
          <span data-manque="Aucun prix d'achat connu pour ce produit." className="text-xs text-muted">
            Donnée manquante
          </span>
        )}
      </td>
      {!noInventory && (
        <td data-label="Valeur HT" className={`num text-right ${vide(r.quantity === null && !r.value)}`}>
          {r.value ? (
            <span
              title={
                r.unitCost && r.method !== "dernier_prix"
                  ? `Coût unitaire retenu : ${formatUnitPrice(r.unitCost.toString())}`
                  : undefined
              }
            >
              {formatEUR(r.value)}
            </span>
          ) : (
            <span
              data-manque="Il manque le prix ou le comptage d'un produit pour calculer sa valeur."
              className="text-xs text-muted"
            >
              Donnée manquante
            </span>
          )}
        </td>
      )}
      {!noInventory && (
        <td data-label="État" className="-order-1">
          {statusBadge(r)}
          {r.levelSource === "theorique" && (
            <span
              className="ml-1 text-xs text-muted"
              title="État et quantité à commander calculés sur le stock théorique (réglage de l'établissement)"
            >
              théo.
            </span>
          )}
        </td>
      )}
    </tr>
  );
}

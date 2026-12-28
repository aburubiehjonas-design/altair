/** Produit : stock en continu et mouvements. */
import { orderNeedText } from "@/lib/purchasing/order-need";
import { priceOrigin } from "@/lib/purchasing/price-origin";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import { isCentralPurchasingPath } from "@/lib/purchasing/central";
import Link from "next/link";
import { productMovements } from "@/lib/services/purchasing/stocks-mouvements";
import { formatEUR, formatUnitPrice, type D } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { SettingsForm } from "../../settings-form";
import { day, dec, type Article, type Niveau } from "./commun";

/** Calcul du stock, prix retenu, alerte et seuils. */
export function StockEnContinu({
  item,
  r,
  est,
  estName,
  incoming,
  canManage,
}: {
  item: Article;
  r: Niveau;
  /** Établissement affiché. */ est: string | undefined;
  estName: string;
  /** Commandé, pas encore reçu. */ incoming: D | undefined;
  canManage: boolean;
}) {
  return (
    <Card>
      <CardTitle hint={`${estName} · au ${day(todayParis())}`}>
        <span id="stock" className="scroll-mt-24">
          Stock en continu
        </span>
      </CardTitle>
      {!r || r.quantity === null ? (
        <p className="text-sm text-muted">
          {r?.uncounted
            ? "Donnée manquante : ce produit n'a pas été compté au dernier inventaire (case laissée vide). Comptez-le au prochain, avec 0 s'il n'y en a plus."
            : "Donnée manquante : aucun inventaire validé pour cet établissement."}
        </p>
      ) : (
        <Calcul item={item} r={r} quantity={r.quantity} />
      )}
      <p className="mt-4 text-sm">
        Prix retenu :{" "}
        {r?.price ? (
          <>
            <span className="num font-medium">
              {formatUnitPrice(r.price.price)} / {item.unit}
            </span>{" "}
            <span className="text-xs text-muted">({priceOrigin(r.price)})</span>
          </>
        ) : (
          <span data-manque="Aucun prix d'achat connu pour ce produit." className="text-muted">
            Donnée manquante
          </span>
        )}
      </p>
      {r && r.status !== "ok" && r.status !== "inconnu" && (
        <div className="mt-4">
          <Alert
            tone={r.status === "rupture" ? "danger" : "warning"}
            title={r.status === "rupture" ? "Rupture de stock" : "Sous le stock minimum"}
          >
            {orderNeedText(r.toOrder, incoming, item.unit)}
          </Alert>
        </div>
      )}
      {canManage && est && r && (
        <div className="mt-6 border-t border-border pt-4">
          <h3 className="mb-3 text-body font-semibold text-fg">Seuils pour {estName}</h3>
          <SettingsForm
            compact
            establishmentId={est}
            rows={[
              {
                itemId: item.id,
                name: item.name,
                unit: item.unit,
                family: item.family,
                minStock: dec(r.minStock?.toString() ?? null),
                targetStock: dec(r.targetStock?.toString() ?? null),
              },
            ]}
          />
        </div>
      )}
    </Card>
  );
}

/** Dernier inventaire, plus les entrées, moins les sorties. */
function Calcul({
  item,
  r,
  quantity,
}: {
  item: Article;
  r: NonNullable<Niveau>;
  quantity: NonNullable<NonNullable<Niveau>["quantity"]>;
}) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-y-2 text-sm">
      <dt className="text-muted">Dernier inventaire{r.baseline ? ` (${day(r.baseline.date)})` : ""}</dt>
      <dd className="num text-right">
        {r.baseline ? unitCount(r.baseline.quantity, item.unit) : `0 ${item.unit} (non compté)`}
      </dd>
      <dt className="text-muted">+ Achats nets depuis</dt>
      <dd className="num text-right">{unitCount(r.purchased, item.unit)}</dd>
      {r.transferredIn.gt(0) && (
        <>
          <dt className="text-muted">+ Transferts reçus depuis</dt>
          <dd className="num text-right">{unitCount(r.transferredIn, item.unit)}</dd>
        </>
      )}
      {r.transferredOut.gt(0) && (
        <>
          <dt className="text-muted">− Transferts envoyés depuis</dt>
          <dd className="num text-right">{unitCount(r.transferredOut, item.unit)}</dd>
        </>
      )}
      <dt className="text-muted">− Pertes depuis</dt>
      <dd className="num text-right">{unitCount(r.lost, item.unit)}</dd>
      <dt className="font-semibold">= En stock</dt>
      <dd className="num text-right font-semibold">{unitCount(quantity, item.unit)}</dd>
      <dt className="text-muted">Valeur HT</dt>
      <dd className="num text-right">{r.value ? formatEUR(r.value) : "Donnée manquante"}</dd>
    </dl>
  );
}

/** Inventaires, achats, transferts et pertes, du plus récent au plus ancien. */
export function Mouvements({
  moves,
  central,
  achats,
}: {
  moves: Awaited<ReturnType<typeof productMovements>>;
  central: boolean;
  /** Voit les achats : la réception ouvre sa commande. */ achats: boolean;
}) {
  return (
    <Card>
      <CardTitle hint="Inventaires validés, factures et avoirs, pertes">Mouvements</CardTitle>
      {!moves.length ? (
        <p className="text-sm text-muted">Aucun mouvement.</p>
      ) : (
        <div className="max-h-112 overflow-auto">
          <table className={`${tableClass} ${PHONE_CARDS}`}>
            <thead>
              <tr>
                <th>Date</th>
                <th>Mouvement</th>
                <th>Établissement</th>
                <th className="text-right">Quantité</th>
              </tr>
            </thead>
            <tbody>
              {moves.map((m, i) => (
                <tr key={i} className={m.cancelled ? "text-muted line-through" : undefined}>
                  <td data-label="Date" className="num">
                    {day(m.date)}
                  </td>
                  <td>
                    {m.href &&
                    (achats || !m.href.startsWith("/achats/")) &&
                    (central || !isCentralPurchasingPath(m.href)) ? (
                      <Link href={m.href} className="hover:text-accent">
                        {m.label}
                      </Link>
                    ) : (
                      m.label
                    )}
                    {m.cancelled && <Badge className="ml-2">annulé</Badge>}
                  </td>
                  <td data-label="Établissement" className="text-xs text-muted">
                    {m.establishment}
                  </td>
                  <td data-label="Quantité" className="num text-right">
                    {m.kind === "inventaire" ? "= " : m.quantity.isNegative() ? "" : "+"}
                    {unitCount(m.quantity, m.unit)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

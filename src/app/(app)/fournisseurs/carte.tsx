/** Fournisseurs : la carte d'un fournisseur. */
import { francoLabel, francoOf } from "@/lib/purchasing/franco";
import Link from "next/link";
import { Phone } from "lucide-react";
import { WEEKDAYS, normalizeDays } from "@/lib/purchasing/order-day";
import { Badge } from "@/components/ui/primitives";
import { supplierRatings } from "@/lib/services/purchasing/supplier-rating";
import { supplierReferenceCounts } from "@/lib/services/purchasing/supplier-directory";
import { SupplierScoreBadge } from "@/components/purchases/supplier-score";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { cn } from "@/components/ui/cn";
import { supplierHiddenRestaurants } from "@/lib/services/platform/platform-catalog";
import { OfferHiddenRestaurants } from "@/components/purchasing/offer-hidden-restaurants";
import { formatPhone } from "@/lib/contact";
import { rhythm, type Logos, type SupplierRow } from "./commun";

/** Coordonnées, délai, franco, jours de livraison, références et note. */
export function CarteFournisseur({
  x,
  logo,
  refs,
  rating,
  perRestaurant,
}: {
  x: SupplierRow;
  logo: NonNullable<ReturnType<Logos["get"]>> | null;
  refs: ReturnType<Awaited<ReturnType<typeof supplierReferenceCounts>>["get"]>;
  rating: ReturnType<Awaited<ReturnType<typeof supplierRatings>>["get"]>;
  /** Restaurants où il est masqué, pour l'administration de la Base Achats. */ perRestaurant: Awaited<
    ReturnType<typeof supplierHiddenRestaurants>
  > | null;
}) {
  const r = refs;
  // Aucun jour coché = livre tous les jours (même règle que Commander et le planning).
  const days = normalizeDays(x.deliveryDays).length ? normalizeDays(x.deliveryDays) : [1, 2, 3, 4, 5, 6, 7];
  const fr = francoOf(x),
    franco = fr ? francoLabel(fr).replace(/ HT$/, "") : "Sans franco";
  return (
    <>
      <Link
        href={`/fournisseurs/${x.id}`}
        className={cn(
          "flex h-full gap-2.5 rounded-xl border border-border bg-surface p-3 shadow-xs hover:border-border-strong touch-manipulation",
          perRestaurant && x.platformSupplierId && "pb-9",
        )}
        data-supplier-card={x.name}
      >
        <SupplierAvatar id={x.id} name={x.name} logo={logo} size="md" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="line-clamp-2 pr-6 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">
            {x.name}
            {x.archivedAt && <Badge className="ml-2">Archivé</Badge>}
          </p>
          <p className="flex min-w-0 items-center gap-1 truncate text-xs text-muted">
            {x.phone && <Phone className="h-3 w-3 shrink-0" aria-hidden />}
            <span className="truncate">
              {[formatPhone(x.phone), x.contactName, x.city].filter(Boolean).join(" · ") || "Coordonnées à compléter"}
            </span>
          </p>
          <p className="num text-xs text-muted" data-supplier-terms>
            {rhythm(x.leadTimeDays, x.orderCutoff)} · {franco}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <span
              className="flex gap-0.5"
              aria-label={`Livre : ${
                days.length === 7
                  ? "tous les jours"
                  : WEEKDAYS.filter((d) => days.includes(d.n))
                      .map((d) => d.short)
                      .join(", ")
              }`}
              data-supplier-days
            >
              {WEEKDAYS.map((d) => (
                <span
                  key={d.n}
                  aria-hidden
                  className={cn(
                    "grid h-[18px] w-[18px] place-items-center rounded text-xs font-semibold",
                    days.includes(d.n) ? "bg-accent-soft text-accent" : "text-muted/60",
                  )}
                >
                  {d.short.charAt(0)}
                </span>
              ))}
            </span>
            <span className="shrink-0 text-xs">
              {r ? (
                <span className="text-accent">{r.refs} réf.</span>
              ) : (
                <span className="text-muted">Sans mercuriale</span>
              )}
            </span>
          </div>
          {/* Note fournisseur seulement quand elle existe : la carte reste courte (détail et « Donnée manquante » sur la fiche). */}
          {rating?.score && (
            <div className="pt-0.5">
              <SupplierScoreBadge rating={rating} />
            </div>
          )}
        </div>
      </Link>
      {perRestaurant && x.platformSupplierId && (
        <div className="absolute bottom-3 right-4">
          <OfferHiddenRestaurants
            kind="supplier"
            offerId={x.platformSupplierId}
            clients={perRestaurant.clients}
            hidden={perRestaurant.hiddenBySupplier.get(x.platformSupplierId) ?? []}
            label={x.name}
          />
        </div>
      )}
    </>
  );
}

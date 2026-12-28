/** Comparatif des achats, vue « Par fournisseur ». */
import { PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import Link from "next/link";
import { supplierComparison } from "@/lib/services/purchasing/supplier-offers-comparaison";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { cn } from "@/components/ui/cn";
import { Badge, Card, EmptyState, tableClass } from "@/components/ui/primitives";
import { eurosCourts, feeText } from "@/lib/purchasing/delivery-fee-text";
import { francoLabel, francoOf } from "@/lib/purchasing/franco";
import { pluriel } from "@/lib/format/pluriel";

import { DAYS, missing, pct, day, ago } from "./commun";

type Comparatif = Awaited<ReturnType<typeof supplierComparison>>;
type Logos = Awaited<ReturnType<typeof suppliersWithLogo>>;

function LigneFournisseur({ r, today, logos }: { r: Comparatif["suppliers"][number]; today: string; logos: Logos }) {
  const sup = r.supplier;
  const franco = francoOf(sup);
  const fee = feeText(sup);
  const share = r.compared ? Math.round((r.cheapest / r.compared) * 100) : 0;
  return (
    <tr data-supplier-row={sup.name}>
      <td>
        <Link href={`/fournisseurs/${sup.id}`} className="flex items-center gap-2.5 hover:text-accent">
          <SupplierAvatar id={sup.id} name={sup.name} logo={logos.get(sup.id)} size="sm" />
          <span>
            <span className="line-clamp-2 font-semibold break-words" title={sup.name}>
              {sup.name}
            </span>
            <span className="block text-xs text-muted">
              {sup.family ? `${sup.family} · ` : ""}
              {pluriel(r.references, "référence")}
            </span>
          </span>
        </Link>
      </td>
      <td data-label="Le moins cher sur" className={r.compared ? undefined : "case-ligne"}>
        {r.compared ? (
          <span
            className="flex items-center gap-2"
            title={`Meilleur prix sur ${r.cheapest} des ${r.compared} produits qu'un autre fournisseur vend aussi`}
          >
            <span className="h-1.5 w-16 max-md:w-8 overflow-hidden rounded-full bg-surface-2">
              <span className="block h-full rounded-full bg-success" style={{ width: `${share}%` }} />
            </span>
            <span className="num whitespace-nowrap">
              {r.cheapest} / {r.compared}
            </span>
          </span>
        ) : (
          <span className="text-xs text-muted">Aucun produit en concurrence</span>
        )}
      </td>
      <td
        data-label="Écart moyen"
        className={cn(
          "num text-right font-semibold whitespace-nowrap",
          vide(!r.compared),
          r.avgGapPct?.gt(0) ? "text-danger" : "text-success",
        )}
      >
        {r.avgGapPct === null ? "—" : r.avgGapPct.isZero() ? "0 %" : pct(r.avgGapPct)}
      </td>
      <td
        data-label="Économies possibles"
        className={cn("num text-right font-semibold", vide(!r.compared))}
        title={
          r.savingProducts
            ? `${pluriel(r.savingProducts, "produit acheté chez lui, moins cher", "produits achetés chez lui, moins chers")} ailleurs · estimation`
            : undefined
        }
      >
        {/* Sans produit en concurrence, rien n'a été comparé : un « 0 € » vert disait qu'il est au meilleur prix (C03-224). */}
        {r.saving.amount.gt(0) ? (
          eurosCourts(r.saving.amount)
        ) : r.compared ? (
          <span className="text-success">0 €</span>
        ) : (
          "—"
        )}
      </td>
      <td data-label="Livraison" className="case-large">
        <div className="space-y-1 text-xs text-muted min-w-40">
          <p>Frais : {fee ?? "donnée manquante"}</p>
          {/* Même lecture que Fournisseurs : bouteilles et litres compris, vide = sans franco (C03-248). */}
          <p className="num">{franco ? francoLabel(franco).replace(/ HT$/, "") : "Sans franco"}</p>
          <span
            className="flex gap-0.5"
            aria-label={
              sup.deliveryDays.length
                ? `Livre : ${sup.deliveryDays.map((d) => ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"][d - 1]).join(", ")}`
                : "Tous les jours"
            }
          >
            {DAYS.map((d, i) => {
              const on = !sup.deliveryDays.length || sup.deliveryDays.includes(i + 1);
              return (
                <span
                  key={i}
                  className={cn(
                    "grid h-5 w-5 place-items-center rounded text-xs font-semibold",
                    on ? "bg-accent-soft text-accent" : "bg-surface-2 text-muted",
                  )}
                >
                  {d}
                </span>
              );
            })}
          </span>
          <p>
            Heure limite : <span className="num">{sup.orderCutoff ?? "donnée manquante"}</span>
          </p>
        </div>
      </td>
      <td data-label="Mercuriale">
        {r.lastPriceDate ? (
          <Badge tone={r.stale ? "warning" : "success"} title={`Dernier prix reçu le ${day(r.lastPriceDate)}`}>
            {ago(r.lastPriceDate, today)}
          </Badge>
        ) : (
          missing
        )}
      </td>
    </tr>
  );
}

export function VueFournisseurs({ data, logos }: { data: Comparatif; logos: Logos }) {
  return (
    <Card>
      {!data.suppliers.length ? (
        <EmptyState title="Aucune mercuriale">
          Importez la mercuriale de chaque fournisseur pour comparer leurs prix.
        </EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table
              className={`${tableClass} ${PHONE_CARDS_TROIS} md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5`}
              data-comparatif-fournisseurs
            >
              <thead>
                <tr>
                  <th>Fournisseur</th>
                  <th>Le moins cher sur</th>
                  <th className="text-right">Écart moyen</th>
                  {/* Économies juste après les prix : sur tablette, la dernière colonne sortait de l'écran (audit 23/12). */}
                  <th className="text-right">Économies possibles</th>
                  {/* Frais, franco, jours et heure limite réunis (C03-034) : dix colonnes sortaient de l'écran d'une tablette. */}
                  <th>Livraison</th>
                  <th>Mercuriale</th>
                </tr>
              </thead>
              <tbody>
                {data.suppliers.map((r) => (
                  <LigneFournisseur key={r.supplier.id} r={r} today={data.today} logos={logos} />
                ))}
              </tbody>
            </table>
          </div>
          <dl className="mt-4 grid gap-x-8 gap-y-1.5 border-t border-border pt-3 text-xs text-muted sm:grid-cols-2">
            <div>
              <dt className="inline font-semibold text-fg">Le moins cher sur</dt>{" "}
              <dd className="inline">
                : produits où il a le meilleur prix, parmi ceux qu&apos;un autre fournisseur vend aussi.
              </dd>
            </div>
            <div>
              <dt className="inline font-semibold text-fg">Écart moyen</dt>{" "}
              <dd className="inline">
                : de combien il est plus cher que le meilleur prix, en moyenne sur ces produits (0 % = toujours le moins
                cher).
              </dd>
            </div>
            <div>
              <dt className="inline font-semibold text-fg">Économies possibles</dt>{" "}
              <dd className="inline">
                : (dernier prix payé chez lui − meilleur prix ailleurs) × quantité achetée sur 12 mois. Estimation.
              </dd>
            </div>
            <div>
              <dt className="inline font-semibold text-fg">Mercuriale</dt>{" "}
              <dd className="inline">
                : date du dernier prix reçu. Orange au-delà de 30 jours : le comparatif peut être faux.
              </dd>
            </div>
          </dl>
        </>
      )}
    </Card>
  );
}

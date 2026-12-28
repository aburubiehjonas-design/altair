/** Comparatif des achats, vue « Par produit ». */
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import Link from "next/link";
import { supplierComparison } from "@/lib/services/purchasing/supplier-offers-comparaison";
import { D } from "@/lib/finance";
import { FigureInline } from "@/components/finance/figure";
import { Pager } from "@/components/ui/pager";
import { cn } from "@/components/ui/cn";
import { Card, EmptyState, Input, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";

import { PAGE, pct, unitPrice, day } from "./commun";

type Comparatif = Awaited<ReturnType<typeof supplierComparison>>;

function LigneProduit({ p }: { p: Comparatif["products"][number] }) {
  return (
    <tr data-product-row={p.item.name}>
      <td>
        <Link href={`/achats/prix/${p.item.id}`} className="font-semibold hover:text-accent">
          {p.item.name}
        </Link>
        <details className="text-xs text-muted">
          <summary className="min-h-8 cursor-pointer py-1.5">
            {`comparé ${p.base.label.replace("par L", "par litre")}`}
            {p.base.content
              ? ` (1 ${p.base.itemUnit} = ${unitCount(p.base.content.quantity, p.base.content.unit)})`
              : ""}{" "}
            · {p.prices.length} fournisseurs
          </summary>
          <ul className="mt-1 space-y-0.5">
            {p.prices.map((x) => (
              <li key={x.supplierId} className="num">
                {x.supplierName} : {unitPrice(x.normalized)} {p.base.label}
                {x.gapPct && !x.gapPct.isZero() ? ` (${pct(x.gapPct)})` : ""}
              </li>
            ))}
          </ul>
          {p.incomparable > 0 && (
            <p className="mt-1 text-warning">
              {pluriel(p.incomparable, "offre non comparable", "offres non comparables")} : unité ou contenu à préciser.
            </p>
          )}
        </details>
      </td>
      <td data-label="Meilleur prix">
        <div className="min-w-0 max-md:text-right">
          <span className="num font-semibold text-success">
            {unitPrice(p.best!.normalized)} {p.base.label.replace("par ", "/ ")}
          </span>
          <span className="line-clamp-2 text-xs text-muted" title={p.best!.supplierName}>
            {p.best!.supplierName}
          </span>
        </div>
      </td>
      <td data-label="2e offre">
        <div className="min-w-0 max-md:text-right">
          {p.second ? (
            <>
              <span className="num">
                {unitPrice(p.second.normalized)} {p.base.label.replace("par ", "/ ")}
              </span>
              <span className="line-clamp-2 text-xs text-muted" title={p.second.supplierName}>
                {p.second.supplierName}
                {p.second.gapPct && !p.second.gapPct.isZero() ? ` · ${pct(p.second.gapPct)}` : " · même prix"}
              </span>
            </>
          ) : (
            "—"
          )}
        </div>
      </td>
      <td data-label="Vous payez">
        <div className="min-w-0 max-md:text-right">
          {p.lastPaid?.normalized ? (
            <>
              <span className="num">
                {unitPrice(p.lastPaid.normalized)} {p.base.label.replace("par ", "/ ")}
              </span>
              <span className="block text-xs text-muted">
                {p.lastPaid.supplier}, le {day(p.lastPaid.date)}
              </span>
            </>
          ) : p.lastPaid ? (
            <span
              data-manque="Unité du prix payé impossible à comparer."
              className="text-xs text-muted"
              title="Unité du prix payé impossible à comparer"
            >
              Donnée manquante
            </span>
          ) : (
            <span className="text-xs text-muted">Jamais acheté</span>
          )}
        </div>
      </td>
      <td
        data-label="Écart"
        className={cn("num text-right font-semibold", p.paidGapPct?.gt(0) ? "text-danger" : "text-success")}
      >
        {p.paidGapPct === null ? "—" : p.paidGapPct.gt(0) ? pct(p.paidGapPct) : "0 %"}
      </td>
      <td data-label="Acheté sur 12 mois" className="num text-right">
        {p.quantity12mInBase && p.quantity12mInBase.gt(0)
          ? unitCount(
              p.quantity12mInBase.toDecimalPlaces(p.quantity12mInBase.gte(10) ? 0 : 1, D.ROUND_HALF_UP),
              p.base.unit,
            )
          : "—"}
      </td>
      <td data-label="Économie possible" className="text-right font-semibold">
        <FigureInline figure={p.saving} />
      </td>
    </tr>
  );
}

export function VueProduits({
  data,
  products,
  families,
  famille,
  q,
  selection,
  page,
  pages,
  href,
}: {
  data: Comparatif;
  /** Produits du filtre, déjà rangés par économie. */
  products: Comparatif["products"];
  families: string[];
  famille: string;
  q: string;
  selection: string;
  page: number;
  pages: number;
  href: (o: { vue?: string; page?: number }) => string;
}) {
  return (
    <Card>
      <form method="get" className="mb-3 flex flex-wrap items-center gap-2">
        <input type="hidden" name="vue" value="produits" />
        {selection !== "all" && <input type="hidden" name="e" value={selection} />}
        <Input
          name="q"
          defaultValue={q}
          placeholder="Rechercher un produit"
          className="h-9 w-56 text-meta"
          aria-label="Rechercher un produit"
        />
        {families.length > 0 && (
          <Select name="famille" defaultValue={famille} className="h-9 w-auto text-meta" aria-label="Famille">
            <option value="">Toutes les familles</option>
            {families.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </Select>
        )}
        <button className={buttonClass("secondary", "sm") + " h-9"}>Filtrer</button>
        <span className="ml-auto text-xs text-muted">
          {pluriel(products.length, "produit")} · les plus grosses économies d&apos;abord
        </span>
      </form>
      {!products.length ? (
        <EmptyState
          title={data.products.length ? "Aucun produit pour ce filtre" : "Aucun produit vendu par deux fournisseurs"}
        >
          {data.products.length
            ? "Changez le nom ou la famille pour en voir d'autres."
            : "Importez la mercuriale de chaque fournisseur : un produit proposé par deux fournisseurs apparaît ici."}
        </EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className={`${tableClass} ${PHONE_CARDS}`} data-comparatif-produits>
              <thead>
                <tr>
                  <th>Produit</th>
                  <th>Meilleur prix</th>
                  <th>2e offre</th>
                  <th>Vous payez</th>
                  <th className="text-right">Écart</th>
                  <th className="text-right">Acheté sur 12 mois</th>
                  <th className="text-right">Économie possible</th>
                </tr>
              </thead>
              <tbody>
                {products.slice((page - 1) * PAGE, page * PAGE).map((p) => (
                  <LigneProduit key={p.item.id} p={p} />
                ))}
              </tbody>
            </table>
          </div>
          <MotsDuTableau
            mots={{
              "2e offre": "Le meilleur prix chez un autre fournisseur que le moins cher.",
              "Vous payez": "Le dernier prix que vous avez payé pour ce produit.",
              Écart: "De combien votre dernier prix dépasse le meilleur prix. 0 % : vous payez déjà le meilleur prix.",
              "Économie possible":
                "Ce que vous auriez gagné sur vos achats des 12 derniers mois en payant le meilleur prix. C'est une estimation.",
            }}
          />
          <Pager
            className="mt-4"
            page={page}
            pages={pages}
            href={(n) => href({ page: n })}
            label="Pages des produits"
          />
          <p className="mt-3 border-t border-border pt-3 text-xs text-muted">
            Prix HT. Les offres masquées, les fournisseurs archivés et les produits vendus par un seul fournisseur sont
            exclus. Unité impossible à comparer : « Donnée manquante », jamais 0.
          </p>
        </>
      )}
    </Card>
  );
}

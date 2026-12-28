/** Page Stock : les chiffres en haut de la page. */
import { pluriel } from "@/lib/format/pluriel";
import type { StockRow } from "@/lib/services/purchasing/stocks-niveaux";
import { Money, formatEUR, valuationLabel } from "@/lib/finance";
import { Card } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";

/** Valeur, alertes, produits suivis et couverture des ventes. */
export function ChiffresDuStock({
  all,
  known,
  uncounted,
}: {
  all: StockRow[];
  /** Produits dont la quantité est connue. */ known: StockRow[];
  /** Produits laissés vides au dernier inventaire. */ uncounted: number;
}) {
  const totalValue = Money.sum(known.map((r) => r.value ?? Money.zero()));
  // Au-delà de 100 000 €, le montant sortait de sa case sur un petit téléphone.
  const wide = totalValue.amount.gte(100_000);
  const alerts = all.filter((r) => r.status === "rupture" || r.status === "sous_minimum").length;
  const noPrice = known.filter((r) => r.value === null && r.quantity!.gt(0)).length;
  const coverage = all[0]?.theoretical?.coverage ?? null;
  return (
    <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 [&>section]:p-5">
      <Card>
        <p className="min-h-[22px] text-meta font-medium leading-snug text-muted">Valeur du stock HT</p>
        <p
          className={`num mt-2 font-bold ${known.length ? `whitespace-nowrap leading-none tracking-[-0.035em] ${wide ? "text-lead sm:text-h2" : "text-h2"}` : "text-body"}`}
        >
          {known.length ? formatEUR(totalValue) : "Donnée manquante"}
        </p>
        <p className="mt-1 text-xs text-muted">
          {all[0] ? valuationLabel(all[0].method) : "Dernier prix d'achat"} · estimation de gestion
          {uncounted > 0 && ` · hors ${pluriel(uncounted, "produit non compté", "produits non comptés")}`}
          {noPrice > 0 && ` · hors ${pluriel(noPrice, "produit sans prix", "produits sans prix")}`}
        </p>
      </Card>
      <Card>
        <p className="min-h-[22px] text-meta font-medium leading-snug text-muted">Produits en alerte</p>
        <p className={`num mt-2 font-bold ${known.length ? "text-h1 leading-none tracking-[-0.035em]" : "text-body"}`}>
          {known.length ? alerts : "Donnée manquante"}
        </p>
        <p className="mt-1 text-xs text-muted">Rupture ou sous le minimum</p>
      </Card>
      <Card>
        <p className="min-h-[22px] text-meta font-medium leading-snug text-muted">Produits suivis</p>
        <p className="num mt-2 text-h1 font-bold leading-none tracking-[-0.035em]">{all.length}</p>
        <p className="mt-1 text-xs text-muted">Actifs</p>
      </Card>
      {coverage ? (
        <FigureCard figure={{ ...coverage, label: "Couverture des ventes" }} />
      ) : (
        <Card>
          <p className="min-h-[22px] text-meta font-medium leading-snug text-muted">Couverture des ventes</p>
          <p className="mt-2 text-body font-bold">Donnée manquante</p>
        </Card>
      )}
    </div>
  );
}

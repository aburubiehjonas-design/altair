/** Ventes ↔ fiches : produits vendus à relier à une fiche. */
import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { formatEUR, readableQuantity, type Period } from "@/lib/finance";
import { type SoldProductRow } from "@/lib/services/purchasing/sales-recipes";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { linkByNameAction } from "./actions";
import { matchSoldProductsByName } from "@/lib/finance/sales-name-match";
import { pluriel } from "@/lib/format/pluriel";
import { day, type Fiche } from "./commun";
import { Association } from "./association";

/** Même nom en caisse et sur la fiche : tout relier d'un geste. */
export function MemeNom({
  byName,
  canMap,
  selection,
  period,
}: {
  byName: ReturnType<typeof matchSoldProductsByName>;
  canMap: boolean;
  selection: string;
  period: Period;
}) {
  return (
    <Card className="mb-6" data-section="name-links">
      <CardTitle hint="Même nom en caisse et sur la fiche technique. 1 portion par vente, ventes passées comprises.">
        {pluriel(byName.length, "plat", "plats")} à relier à sa fiche du même nom
      </CardTitle>
      <ul className="mb-4 space-y-1 text-sm">
        {byName.slice(0, 12).map((m) => (
          <li key={m.key}>
            {m.label} <span className="text-muted">→ fiche « {m.recipeName} »</span>
          </li>
        ))}
        {byName.length > 12 && <li className="text-muted">et {byName.length - 12} autres</li>}
      </ul>
      {canMap ? (
        <ActionForm
          action={linkByNameAction}
          hidden={{ e: selection, from: period.from, to: period.to }}
          submit={`Relier ${byName.length > 1 ? `les ${byName.length} plats` : "ce plat"}`}
          pending="Liaison…"
          className="space-y-0"
        />
      ) : (
        <p className="text-xs text-muted">
          Un membre sans restriction d&apos;établissement peut les relier d&apos;un clic.
        </p>
      )}
    </Card>
  );
}

/** Produits vendus sans fiche, du plus vendu au moins vendu. */
export function SansFiche({
  unmapped,
  showAmounts,
  canMap,
  canCreate,
  recipes,
}: {
  unmapped: SoldProductRow[];
  showAmounts: boolean;
  canMap: boolean;
  /** Peut ouvrir « Nouvelle fiche » (elle lit aussi le stock). */ canCreate: boolean;
  recipes: Fiche[];
}) {
  return (
    <Card>
      <CardTitle hint="Triés par quantité vendue. « Hors stock » : supplément, service, carte cadeau… (compté comme couvert, sans consommation).">
        Produits vendus sans fiche ({unmapped.length})
      </CardTitle>
      {!unmapped.length ? (
        <p className="text-sm text-muted">Tous les produits vendus de la période ont une correspondance.</p>
      ) : (
        <div className="overflow-x-auto">
          <PhoneTable className={tableClass + " [&_th]:whitespace-nowrap"}>
            <thead>
              <tr>
                <th>Produit vendu</th>
                <th>Code article</th>
                <th className="!text-right">Quantité</th>
                <th className="!text-right">Lignes</th>
                <th>Dernière vente</th>
                {showAmounts && <th className="!text-right">CA HT</th>}
                {canMap && <th>Associer</th>}
              </tr>
            </thead>
            <tbody>
              {unmapped.map((r, i) => (
                <tr key={r.key} data-unmapped={r.label}>
                  <td className="min-w-40 font-medium">{r.label}</td>
                  <td className="text-muted">{r.code ?? "—"}</td>
                  <td className="num text-right">{readableQuantity(r.quantity)}</td>
                  <td className="num text-right text-muted">{r.lines}</td>
                  <td className="text-muted">{day(r.lastSale)}</td>
                  {showAmounts && (
                    <td className="num text-right">{r.amountHt ? formatEUR(r.amountHt) : "Donnée manquante"}</td>
                  )}
                  {canMap && (
                    <td>
                      {recipes.length ? (
                        <Association label={r.label} uid={`u${i}`} recipes={recipes} code={r.code} />
                      ) : canCreate ? (
                        <Link
                          href="/menus/nouvelle"
                          className="inline-flex items-center text-xs font-medium text-accent hover:underline"
                        >
                          Créer une fiche
                        </Link>
                      ) : null}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </PhoneTable>
        </div>
      )}
    </Card>
  );
}

/** Associés, mais la fiche ne permet pas le calcul. */
export function NonCalculables({ failed }: { failed: SoldProductRow[] }) {
  return (
    <Card className="mt-6">
      <CardTitle hint="Ces produits comptent comme non couverts tant que la fiche n'est pas corrigée.">
        Non calculables ({failed.length})
      </CardTitle>
      <ul className="space-y-1 text-sm">
        {failed.map((r) => (
          <li key={r.key}>
            <span className="font-medium">{r.label}</span> <span className="text-muted">: {r.failure}</span>
            {r.recipeId && (
              <>
                {" "}
                ·{" "}
                <Link href={`/menus/${r.recipeId}`} className="text-accent hover:underline">
                  ouvrir la fiche
                </Link>
              </>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

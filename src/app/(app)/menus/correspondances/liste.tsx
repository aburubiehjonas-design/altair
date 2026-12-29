/** Ventes ↔ fiches : correspondances enregistrées. */
import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { formatQuantity, type Period } from "@/lib/finance";
import { type SoldProductRow } from "@/lib/services/purchasing/sales-recipes";
import { COURSES } from "@/lib/services/purchasing/recipes-commun";
import { Badge, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { deleteMappingAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { day, small, type Correspondances, type Fiche, type Vendus } from "./commun";
import { Association } from "./association";

const courseLabel = (c: string | null) => COURSES.find((x) => x.code === c)?.label ?? "";
const STATE_LABEL: Record<SoldProductRow["state"], string> = {
  mapped: "Associé",
  ignored: "Hors stock",
  unmapped: "Sans fiche",
  failed: "Non calculable",
};

/** Fiche, portions par vente, modification et suppression. */
export function Liste({
  mappings,
  rows,
  period,
  canMap,
  recipes,
}: {
  mappings: Correspondances;
  /** Produits vendus sur la période, pour le résumé. */ rows: Vendus["rows"];
  period: Period;
  canMap: boolean;
  recipes: Fiche[];
}) {
  return (
    <Card className="mt-6">
      <CardTitle hint="Une fiche par produit vendu. Majuscules, accents et espaces ne comptent pas. Si le produit a un code article, le lien reste bon même quand son nom change en caisse.">
        Correspondances ({mappings.length})
      </CardTitle>
      {!mappings.length ? (
        <p className="text-sm text-muted">Aucune correspondance pour l&apos;instant.</p>
      ) : (
        <div className="overflow-x-auto">
          <PhoneTable className={tableClass + " [&_th]:whitespace-nowrap"}>
            <thead>
              <tr>
                <th>Produit vendu</th>
                <th>Code article</th>
                <th>Fiche</th>
                <th className="!text-right">Portions / vente</th>
                {canMap && <th>Modifier</th>}
                {canMap && (
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {mappings.map((m, i) => (
                <tr key={m.id} data-mapping={m.matchLabel}>
                  <td className="min-w-40 font-medium">{m.matchLabel}</td>
                  <td className="text-muted">{m.matchCode ?? "—"}</td>
                  <td>
                    {m.ignored ? (
                      <Badge>Hors stock</Badge>
                    ) : (
                      <>
                        <Link href={`/menus/${m.recipeId}`} className="hover:underline">
                          {m.recipeName ?? "Fiche introuvable"}
                        </Link>
                        {m.course && <span className="ml-2 text-xs text-muted">{courseLabel(m.course)}</span>}
                        {m.archived && (
                          <Badge tone="warning" className="ml-2">
                            fiche archivée
                          </Badge>
                        )}
                      </>
                    )}
                  </td>
                  <td className="num text-right">{m.portionsPerSale ? formatQuantity(m.portionsPerSale) : "—"}</td>
                  {canMap && (
                    <td>
                      <Association
                        label={m.matchLabel}
                        uid={`m${i}`}
                        recipes={recipes}
                        current={{ recipeId: m.recipeId, portionsPerSale: m.portionsPerSale }}
                        code={m.matchCode}
                      />
                    </td>
                  )}
                  {canMap && (
                    <td>
                      <ActionForm
                        action={deleteMappingAction}
                        hidden={{ id: m.id, scope: "aujourdhui" }}
                        submit="Supprimer"
                        pending="…"
                        confirm={`Supprimer la correspondance « ${m.matchLabel} » ? Le produit redeviendra « sans fiche » à partir d'aujourd'hui ; les ventes d'avant gardent leur association.`}
                        className="space-y-0"
                        buttonClass={small}
                      />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </PhoneTable>
        </div>
      )}
      {rows.length > 0 && (
        <p className="mt-3 text-xs text-muted">
          Période du {day(period.from)} au {day(period.to)} · {pluriel(rows.length, "produit vendu")} dont{" "}
          {pluriel(rows.filter((r) => r.state === "mapped").length, "associé")},{" "}
          {rows.filter((r) => r.state === "ignored").length} hors stock · {STATE_LABEL.failed.toLowerCase()} :{" "}
          {rows.filter((r) => r.state === "failed").length}.
        </p>
      )}
    </Card>
  );
}

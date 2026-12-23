import { pluriel } from "@/lib/format/pluriel";
import Link from "next/link";
import { Badge, Card, CardTitle, Input, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { CIQUAL_CREDIT, CIQUAL_PAGE, NUTRIENTS, NUTRIENT_LABELS, type Nutrient } from "@/lib/public-data/ciqual";
import type { recipeNutritionFor, searchCiqual } from "@/lib/services/purchasing/recipe-nutrition";
import { setProductCiqualAction } from "../nutrition-actions";

const fr = (v: string) => v.replace(".", ",");

/**
 * Valeurs nutritionnelles (v0.764) : calculées seules d'après la table Ciqual de l'Anses et les quantités de la fiche.
 * Un ingrédient sans aliment reconnu ou sans poids connu est signalé (jamais compté 0) ; un responsable des stocks peut
 * choisir l'aliment d'un produit (recherche par nom, ?ciqual=<produit>&q=<texte>).
 */
export function NutritionCard({
  recipeId,
  data,
  canChoose,
  choosing,
  results,
  query,
}: {
  recipeId: string;
  data: NonNullable<Awaited<ReturnType<typeof recipeNutritionFor>>>;
  canChoose: boolean;
  choosing: string | null;
  results: Awaited<ReturnType<typeof searchCiqual>>;
  query: string;
}) {
  const n = data.nutrition;
  const value = (v: string | null, k: Nutrient) =>
    v === null ? <span className="text-muted">Donnée manquante</span> : `${fr(v)} ${NUTRIENT_LABELS[k].unit}`;
  return (
    <Card data-nutrition>
      <CardTitle hint="Estimation d'après la table Ciqual de l'Anses, à partir des ingrédients crus">
        Valeurs nutritionnelles
      </CardTitle>
      {!data.tableLoaded ? (
        <p className="text-sm text-muted">
          La table Ciqual n&apos;est pas encore chargée : ALTAIR la télécharge seul à la prochaine passe automatique.
        </p>
      ) : !n || !n.perPortion ? (
        <p className="text-sm text-muted">
          Donnée manquante : aucun ingrédient n&apos;a à la fois un aliment Ciqual reconnu et un poids connu.
        </p>
      ) : (
        <>
          {(n.linesNoFood > 0 || n.linesUnknownWeight > 0 || (n.coveragePct ?? 100) < 100) && (
            <p
              className="mb-2 rounded-lg border border-warning/25 bg-warning/8 px-3 py-2 text-sm text-fg"
              data-nutrition-partial
            >
              <strong>Valeurs incomplètes</strong> : certains ingrédients ne sont pas comptés (détail sous le tableau),
              la portion réelle est plus riche.
            </p>
          )}
          <table className={`${tableClass} text-sm`}>
            <thead>
              <tr>
                <th className="text-left">Pour</th>
                <th className="text-right">1 portion</th>
                <th className="text-right">100 g</th>
              </tr>
            </thead>
            <tbody>
              {NUTRIENTS.map((k) => (
                <tr key={k}>
                  <td className={k === "sugars" || k === "saturatedFat" ? "pl-4 text-muted" : ""}>
                    {NUTRIENT_LABELS[k].label}
                  </td>
                  <td className="text-right tabular-nums">{value(n.perPortion![k], k)}</td>
                  <td className="text-right tabular-nums">{n.per100g ? value(n.per100g[k], k) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted">
            {n.coveragePct !== null ? `${n.coveragePct} % du poids des ingrédients couvert. ` : ""}
            {n.linesNoFood ? `${pluriel(n.linesNoFood, "ingrédient")} sans aliment reconnu. ` : ""}
            {n.linesUnknownWeight
              ? `${pluriel(n.linesUnknownWeight, "ingrédient")} sans poids connu (pièce sans contenance). `
              : ""}
            {n.volumeApprox ? "Volumes comptés 1 ml = 1 g. " : ""}
            {n.belowThreshold ? "Valeurs « traces » ou « < seuil » comptées 0. " : ""}
            Cuisson non comptée.
          </p>
        </>
      )}
      {data.ingredients.length > 0 && (
        <details className="mt-3 text-sm" open={!!choosing}>
          <summary className="cursor-pointer font-medium">Aliment retenu pour chaque ingrédient</summary>
          <ul className="mt-2 divide-y divide-border/60">
            {data.ingredients.map((i) => (
              <li key={i.itemId} className="py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{i.name}</span>
                  <span className="text-xs">
                    {i.ciqualName ? (
                      <>
                        {i.ciqualName}{" "}
                        <Badge tone={i.source === "choisi" ? "success" : "neutral"}>
                          {i.source === "choisi" ? "choisi" : "automatique"}
                        </Badge>
                      </>
                    ) : i.source === null ? (
                      <span className="text-muted">recherche à la prochaine passe</span>
                    ) : (
                      <span className="text-muted">aucun aliment reconnu</span>
                    )}
                    {canChoose && choosing !== i.itemId && (
                      <Link
                        href={`/menus/${recipeId}?ciqual=${i.itemId}#nutrition`}
                        className="ml-2 text-accent underline"
                        scroll={false}
                      >
                        Changer
                      </Link>
                    )}
                  </span>
                </div>
                {canChoose && choosing === i.itemId && (
                  <div className="mt-2 space-y-2 rounded-lg bg-surface-2 p-3" id="nutrition">
                    <form method="get" action={`/menus/${recipeId}`} className="flex gap-2">
                      <input type="hidden" name="ciqual" value={i.itemId} />
                      <Input name="q" defaultValue={query || i.name} aria-label="Chercher un aliment Ciqual" />
                      <button type="submit" className="rounded-lg border border-border px-3 text-sm font-medium">
                        Chercher
                      </button>
                    </form>
                    {results.length === 0 && query && <p className="text-xs text-muted">Aucun aliment trouvé.</p>}
                    <ul className="space-y-1">
                      {results.map((f) => (
                        <li key={f.code}>
                          <ActionForm
                            action={setProductCiqualAction}
                            hidden={{ itemId: i.itemId, recipeId, code: String(f.code) }}
                            submit={f.name}
                            buttonClass="w-full rounded-lg border border-border bg-surface px-3 py-2 text-left text-sm hover:bg-surface-3"
                          />
                        </li>
                      ))}
                    </ul>
                    {i.source === "choisi" && (
                      <ActionForm
                        action={setProductCiqualAction}
                        hidden={{ itemId: i.itemId, recipeId, code: "auto" }}
                        submit="Revenir à la recherche automatique"
                        buttonClass="text-xs text-accent underline"
                      />
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="mt-3 text-xs text-muted">
        Source :{" "}
        <a href={CIQUAL_PAGE} className="underline" target="_blank" rel="noopener noreferrer">
          {CIQUAL_CREDIT}
        </a>{" "}
        (Licence Ouverte). Estimation, pas un étiquetage réglementaire.
      </p>
    </Card>
  );
}

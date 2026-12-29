/** Fiche technique : versions de la composition et étapes de fabrication. */
import { recipeVersionHistory } from "@/lib/services/purchasing/recipes-graphe";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { frDecimal } from "../recipe-data";
import { pluriel } from "@/lib/format/pluriel";
import { type Recette } from "./commun";

/** Chaque version, sa date d'effet et son auteur. */
export function Versions({ versions }: { versions: Awaited<ReturnType<typeof recipeVersionHistory>> }) {
  return (
    <Card className="print:hidden">
      <CardTitle hint="Chaque vente compte la recette qui servait ce jour-là.">Versions de la composition</CardTitle>
      <ul className="space-y-1 text-sm" data-versions={versions.length}>
        {versions.map((v, i) => (
          <li key={v.id} className="flex flex-wrap items-baseline justify-between gap-2">
            <span>
              <span className="font-medium">Version {v.version}</span>
              {i === 0 && (
                <Badge tone="success" className="ml-2">
                  en vigueur
                </Badge>
              )}
            </span>
            <span className="text-muted">
              {v.effectiveFrom
                ? `à partir du ${v.effectiveFrom.split("-").reverse().join("/")}`
                : "composition d'origine"}{" "}
              · {pluriel(frDecimal(v.portions), "portion")} · {pluriel(v.lineCount, "ingrédient")}
              {v.createdBy ? ` · ${v.createdBy}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Étapes numérotées, puis notes. */
export function Fabrication({ r }: { r: Recette }) {
  return (
    <Card>
      <CardTitle>Fabrication</CardTitle>
      {r.steps.length > 0 && (
        <ol className="list-decimal space-y-1.5 pl-5 text-sm">
          {r.steps.map((st, i) => (
            <li key={i} className="whitespace-pre-line">
              {st}
            </li>
          ))}
        </ol>
      )}
      {r.method && (
        <>
          <h3 className="mt-5 mb-1.5 text-body font-semibold text-fg">Notes</h3>
          <p className="whitespace-pre-line text-sm text-muted">{r.method}</p>
        </>
      )}
    </Card>
  );
}

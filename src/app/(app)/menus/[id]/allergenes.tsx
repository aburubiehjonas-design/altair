/** Fiche technique : allergènes contenus et traces. */
import { allergenLabel } from "@/lib/recipes/allergens";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { type Donnees } from "./commun";

/** Allergènes des ingrédients, des préparations et ajoutés par la cuisine. */
export function Allergenes({ allergens }: { allergens: Donnees["allergens"] }) {
  return (
    <Card>
      <CardTitle hint="Ingrédients, préparations et ajouts de la cuisine">Allergènes</CardTitle>
      {!allergens.contains.length && !allergens.traces.length ? (
        <p className="text-sm text-muted">Aucun allergène déclaré. Vérifiez les fiches produits.</p>
      ) : (
        <div className="space-y-2 text-sm">
          {allergens.contains.length > 0 && (
            <p>
              <span className="mr-2 text-muted">Contient</span>
              {allergens.contains.map((c) => (
                <Badge key={c} tone="danger" className="mr-1 mb-1">
                  {allergenLabel(c)}
                </Badge>
              ))}
            </p>
          )}
          {allergens.traces.length > 0 && (
            <p>
              <span className="mr-2 text-muted">Peut contenir des traces</span>
              {allergens.traces.map((c) => (
                <Badge key={c} tone="warning" className="mr-1 mb-1">
                  {allergenLabel(c)}
                </Badge>
              ))}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

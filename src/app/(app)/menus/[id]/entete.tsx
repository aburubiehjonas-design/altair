/** Fiche technique : boutons du titre et messages de retour. */
import { FormPending } from "@/components/ui/form-pending";
import Link from "next/link";
import { ChefHat, Copy, Pencil, UtensilsCrossed } from "lucide-react";
import { Alert, Button, buttonClass } from "@/components/ui/primitives";
import { PrintButton } from "@/components/ui/print-button";
import { duplicateRecipeAction } from "../../stocks/actions";
import { type Cout, type Recette } from "./commun";

/** Modifier, fabrication, repas du personnel, imprimer, dupliquer. */
export function Actions({
  r,
  modifiable,
  canManage,
  canStaffMeal,
}: {
  r: Recette;
  modifiable: boolean;
  canManage: boolean;
  canStaffMeal: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden" data-recipe-actions>
      {modifiable && (
        <Link href={`/menus/${r.id}?modifier=1`} className={buttonClass("primary", "sm")} data-recipe-edit>
          <Pencil className="h-4 w-4" /> Modifier
        </Link>
      )}
      <Link href={`/menus/${r.id}/fabrication`} className={buttonClass("secondary", "sm")}>
        <ChefHat className="h-4 w-4" /> Fiche de fabrication
      </Link>
      {canStaffMeal && r.course !== "preparation" && (
        <Link href={`/menus/repas-personnel?fiche=${r.id}`} className={buttonClass("secondary", "sm")}>
          <UtensilsCrossed className="h-4 w-4" /> Repas du personnel
        </Link>
      )}
      <PrintButton pdf={`/menus/${r.id}/pdf`} />
      {canManage && (
        <form action={duplicateRecipeAction}>
          <FormPending />
          <input type="hidden" name="id" value={r.id} />
          <Button type="submit" variant="secondary" size="sm">
            <Copy className="h-4 w-4" /> Dupliquer
          </Button>
        </form>
      )}
    </div>
  );
}

/** Création, enregistrement, photo refusée, préparation en boucle. */
export function Messages({
  retour,
  cost,
}: {
  /** Paramètres de l'adresse : ce qui vient d'être fait. */ retour: Record<string, string | string[] | undefined>;
  cost: Cout;
}) {
  return (
    <>
      {retour.cree === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Fiche technique créée." />
        </div>
      )}
      {retour.photo === "erreur" && (
        <div className="mb-4">
          <Alert tone="warning" title="La photo du plat n'a pas été enregistrée.">
            Ajoutez-la à nouveau ci-dessous (JPEG, PNG ou WebP).
          </Alert>
        </div>
      )}
      {retour.enregistree === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Fiche technique enregistrée." />
        </div>
      )}
      {(cost.cycle || cost.tooDeep) && (
        <div className="mb-4">
          <Alert
            tone="danger"
            title={
              cost.cycle ? "Cette fiche s'utilise elle-même via une préparation" : "Trop de niveaux de préparations"
            }
          >
            Le coût ne peut pas être calculé : retirez la préparation en cause.
          </Alert>
        </div>
      )}
    </>
  );
}

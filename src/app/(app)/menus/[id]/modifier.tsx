/** Fiche technique : page de modification (photo, composition, archivage). */
import { FormPending } from "@/components/ui/form-pending";
import { Alert, Button, Card, CardTitle } from "@/components/ui/primitives";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { RecipeForm } from "../recipe-form";
import { recipeFormOptions, recipeInitial } from "../recipe-data";
import { AskForm } from "@/components/ui/ask-form";
import { archiveRecipeAction } from "../../stocks/actions";
import { RecipePhoto } from "../recipe-photo";
import { type Donnees, type Recette } from "./commun";

/** Photo du plat, puis composition et prix. */
export function Modifier({
  data,
  opts,
  photoId,
  copie,
  canArchive,
  archiveQuestion,
}: {
  data: Donnees;
  opts: Awaited<ReturnType<typeof recipeFormOptions>>;
  photoId: string | null;
  copie: boolean;
  canArchive: boolean;
  archiveQuestion: string | null;
}) {
  const r = data.recipe;
  return (
    <>
      <ModuleHeader title={`Modifier : ${r.name}`} back={`/menus/${r.id}`} />
      {copie && (
        <div className="mb-4">
          <Alert tone="success" title="Copie créée.">
            Renommez-la et ajustez-la ci-dessous.
          </Alert>
        </div>
      )}
      <div className="space-y-6">
        <Card>
          <CardTitle hint="Rangée aussi dans la médiathèque">Photo du plat</CardTitle>
          <RecipePhoto recipeId={r.id} name={r.name} photoUrl={photoId ? `/media/${photoId}` : null} canManage />
        </Card>
        <Card>
          <CardTitle action={!canArchive && !r.archivedAt ? undefined : <Archiver r={r} question={archiveQuestion} />}>
            Composition et prix
          </CardTitle>
          <RecipeForm {...opts} initial={recipeInitial(data)} />
        </Card>
      </div>
    </>
  );
}

/** Archiver (avec question si la fiche sert ailleurs) ou restaurer. */
function Archiver({ r, question }: { r: Recette; question: string | null }) {
  return question ? (
    <AskForm action={archiveRecipeAction} message={question} confirmLabel="Oui, archiver">
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="archived" value="1" />
      <Button type="submit" variant="secondary" size="sm">
        Archiver la fiche
      </Button>
    </AskForm>
  ) : (
    <form action={archiveRecipeAction}>
      <FormPending />
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="archived" value={r.archivedAt ? "0" : "1"} />
      <Button type="submit" variant="secondary" size="sm">
        {r.archivedAt ? "Restaurer la fiche" : "Archiver la fiche"}
      </Button>
    </form>
  );
}

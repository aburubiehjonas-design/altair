import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { HOME_BLOCKS, HOME_TILES, type HomeItemKey } from "@/lib/home/prefs";
import { saveHomeDisplayAction } from "@/app/(app)/actions";

/** « Personnaliser » : ce que cette personne voit sur son accueil, sans rien changer pour les autres. */
export function DisplayForm({ hidden, withFigures }: { hidden: ReadonlySet<HomeItemKey>; withFigures: boolean }) {
  const groups = [
    { label: "Blocs", items: HOME_BLOCKS.filter((b) => withFigures || b.key !== "chiffres") },
    ...(withFigures ? [{ label: "Chiffres clés", items: HOME_TILES }] : []),
  ];
  // Un élément non proposé à cette personne garde son réglage au lieu d'être masqué en silence.
  const shown = new Set<HomeItemKey>(groups.flatMap((g) => g.items.map((i) => i.key)));
  const kept = [...HOME_BLOCKS, ...HOME_TILES].filter((i) => !shown.has(i.key) && !hidden.has(i.key));
  return (
    <Card className="mb-6 scroll-mt-24" id="affichage" data-home-display-form>
      <CardTitle hint="Pour vous seulement. « À faire » reste toujours affiché.">
        Personnaliser l&apos;accueil
      </CardTitle>
      <ActionForm
        action={saveHomeDisplayAction}
        submit="Enregistrer"
        buttonClass={buttonClass("primary", "md")}
        className="space-y-4"
      >
        {kept.map((i) => (
          <input key={i.key} type="hidden" name="voir" value={i.key} />
        ))}
        {/* Ce que cet écran montrait : un choix fait entre-temps sur un autre appareil n'est pas effacé. */}
        <input type="hidden" name="avant" value="" />
        {[...HOME_BLOCKS, ...HOME_TILES]
          .filter((i) => !hidden.has(i.key))
          .map((i) => (
            <input key={i.key} type="hidden" name="avant" value={i.key} />
          ))}
        {groups.map((g) => (
          <fieldset key={g.label}>
            <legend className="mb-1 text-sm font-semibold text-fg">{g.label}</legend>
            <div className="grid grid-cols-2 gap-x-3 sm:gap-x-4 lg:grid-cols-4">
              {g.items.map((i) => (
                <label
                  key={i.key}
                  className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 text-sm leading-snug text-fg"
                >
                  <input
                    type="checkbox"
                    name="voir"
                    value={i.key}
                    defaultChecked={!hidden.has(i.key)}
                    className="h-5 w-5 shrink-0 accent-[var(--accent)]"
                  />
                  {i.label}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </ActionForm>
    </Card>
  );
}

import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { todayParis } from "@/lib/web/scope";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { SetMenuForm } from "../set-menu-form";
import { emptyMenu, recipeChoices } from "../menu-data";

export const metadata: Metadata = { title: "Nouveau menu prédéfini" };

export default async function NewSetMenuPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("quotes.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Commercial"
        title="Nouveau menu prédéfini"
        description="Un menu de groupe ou d'événement est proposé automatiquement aux demandes qui correspondent (date, personnes, budget) et repris dans le devis."
      />
      <SetMenuForm
        id={null}
        initial={emptyMenu(est.id)}
        establishments={scope.establishments}
        recipes={await recipeChoices(s.ctx)}
        today={todayParis()}
      />
    </>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { haccpAllergens } from "@/lib/services/haccp/allergen-matrix";
import { dishesToComplete } from "@/lib/haccp/allergens";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { TeamAllergens } from "./team-allergens";
import { pluriel } from "@/lib/format/pluriel";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Allergènes" };

const fmt = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * Allergènes pour l'équipe (v0.383) : un client demande « il y a du gluten ? », le serveur ou le cuisinier
 * touche l'allergène sur la tablette et lit la réponse plat par plat. Données des fiches techniques, jamais saisies ici.
 */
export default async function HaccpAllergensPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const { dishes, updatedAt } = await haccpAllergens(s.ctx, est?.id);
  const toComplete = dishesToComplete(dishes);
  const canFix = !s.tablet && hasPermission(s.ctx, "recipes.manage");
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Allergènes" description="Touchez ce que le client ne mange pas." />
      {!dishes.length ? (
        <EmptyState title="Aucun plat à la carte">
          Donnez un prix de vente à vos fiches techniques.
          {canFix && (
            <>
              {" "}
              <Link href="/menus" className="text-accent underline underline-offset-2">
                Ouvrir les fiches techniques
              </Link>
            </>
          )}
        </EmptyState>
      ) : (
        <div className="space-y-5">
          {toComplete.length > 0 && (
            <Alert tone="warning" title={`${pluriel(toComplete.length, "plat")} à compléter`}>
              <ul className="mt-1 space-y-0.5" data-allergens-missing>
                {toComplete.slice(0, 8).map((d) => (
                  <li key={d.id}>
                    <strong>{d.name}</strong> : {d.undeclared.slice(0, 4).join(", ")}
                    {d.undeclared.length > 4 ? "…" : ""}
                  </li>
                ))}
                {toComplete.length > 8 && <li>et {pluriel(toComplete.length - 8, "autre")}.</li>}
              </ul>
              <p className="mt-2">
                {canFix ? (
                  <Link href="/menus/allergenes" className="font-semibold underline underline-offset-2">
                    Compléter
                  </Link>
                ) : (
                  "Prévenez le responsable."
                )}
              </p>
            </Alert>
          )}
          <TeamAllergens
            dishes={dishes.map(({ id, name, courseLabel, contains, traces, undeclared }) => ({
              id,
              name,
              courseLabel,
              contains,
              traces,
              undeclared,
            }))}
          />
          <p className="text-xs text-muted">
            {scope.establishments.length > 1 && est ? `Carte de ${est.name}. ` : ""}Depuis les fiches techniques
            {updatedAt ? `, mises à jour le ${fmt(updatedAt)}` : ""}. En cas de doute, ne rien garantir.
          </p>
        </div>
      )}
    </>
  );
}

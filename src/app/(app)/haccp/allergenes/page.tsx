import { deLieu } from "@/lib/format/lieu";
import { LienIci } from "@/components/ui/lien-ici";
import { StagedRows } from "@/components/ui/staged-rows";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { sansFicheTechnique } from "@/lib/haccp/hors-pack";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { hasPermission } from "@/lib/auth/permissions";
import { haccpAllergens } from "@/lib/services/haccp/allergen-matrix";
import { dishesToComplete } from "@/lib/haccp/allergens";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { TeamAllergens } from "./team-allergens";
import { pluriel } from "@/lib/format/pluriel";
import { loadScope } from "../../scope-data";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Allergènes" };

const fmt = (d: Date) =>
  dateFr({
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);

/**
 * Allergènes pour l'équipe (v0.383) : un client demande « il y a du gluten ? », le serveur ou le cuisinier
 * touche l'allergène sur la tablette et lit la réponse plat par plat. Données des fiches techniques, jamais saisies ici.
 */
/** « Velouté (fiche technique sans ingrédient) » sous le plat « Velouté » : le nom n'est pas répété. */
const missing = (d: { name: string; undeclared: string[] }) =>
  d.undeclared.map((u) => (u.startsWith(`${d.name} (`) ? u.slice(d.name.length + 2, -1) : u));

export default async function HaccpAllergensPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const dansAppli = !!storeAppFromUserAgent((await headers()).get("user-agent"));
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const { dishes, unpriced, updatedAt } = await haccpAllergens(s.ctx, est?.id);
  const toComplete = dishesToComplete(dishes);
  const canFix = !s.tablet && hasPermission(s.ctx, "recipes.manage") && !pathHidden("/menus", viewOf(s.org!));
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Allergènes" description="Touchez ce que le client ne mange pas." />
      {!dishes.length ? (
        <EmptyState title="Aucun plat à la carte">
          {sansFicheTechnique(viewOf(s.org!), !s.tablet && hasPermission(s.ctx, "recipes.manage"), dansAppli)}
          {canFix && (
            <>
              {" "}
              <Link href="/menus" data-par-le-site className="text-accent underline underline-offset-2">
                Ouvrir les fiches techniques
              </Link>
            </>
          )}
        </EmptyState>
      ) : (
        <div className="space-y-5">
          {toComplete.length > 0 && (
            <Alert tone="warning" title={`${pluriel(toComplete.length, "plat")} à compléter`}>
              {/* Repliée : en salle, le choix « Sans » passe avant la liste des fiches à finir (chaque plat le dit déjà). */}
              <details data-allergens-missing>
                <summary className="inline-flex min-h-11 cursor-pointer items-center underline underline-offset-2">
                  Voir ce qui manque
                </summary>
                <ul className="mt-1 space-y-0.5">
                  <StagedRows
                    first={0}
                    rows={toComplete.map((d) => (
                      <li key={d.id}>
                        <strong>{d.name}</strong>&nbsp;: {missing(d).slice(0, 4).join(", ")}
                        {d.undeclared.length > 4 ? "…" : ""}
                      </li>
                    ))}
                  />
                </ul>
              </details>
              <p className="mt-2">
                {canFix ? (
                  <LienIci href="/menus/allergenes" className="font-semibold underline underline-offset-2">
                    Compléter
                  </LienIci>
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
              undeclared: missing({ name, undeclared }),
            }))}
          />
          {unpriced.length > 0 && (
            <details className="text-sm" data-allergens-unpriced>
              <summary className="inline-flex min-h-11 cursor-pointer items-center underline underline-offset-2">
                {pluriel(unpriced.length, "plat")} sans prix de vente, absent{unpriced.length > 1 ? "s" : ""} de cette
                liste
              </summary>
              <p className="mt-1 text-muted">
                {unpriced.slice(0, 30).join(", ")}
                {unpriced.length > 30 ? "…" : ""}. Ne rien garantir au client sur ces plats.
              </p>
            </details>
          )}
          <p className="text-xs text-muted">
            {scope.establishments.length > 1 && est ? `Carte ${deLieu(est.name)}. ` : ""}Depuis les fiches techniques
            {updatedAt ? `, mises à jour le ${fmt(updatedAt)}` : ""}. En cas de doute, ne rien garantir.
          </p>
        </div>
      )}
    </>
  );
}

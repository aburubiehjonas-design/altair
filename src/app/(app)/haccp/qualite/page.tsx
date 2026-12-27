import { serviceDay } from "@/lib/haccp/service-time";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { sansFicheTechnique } from "@/lib/haccp/hors-pack";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { hasPermission } from "@/lib/auth/permissions";
import { DEFAULT_TOLERANCE_PCT } from "@/lib/quality/dish";
import { dishTargets, listDishChecks } from "@/lib/services/compliance/dish-quality";
import { todayParis } from "@/lib/web/scope";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { DishTargets } from "./dish-targets";
import { PhoneFold } from "@/components/ui/phone-fold";
import { ControlerAssiette, DerniersControles, RegulariteParPlat } from "./parties";

export const metadata: Metadata = { title: "Contrôle qualité des plats" };
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
export default async function QualitePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const dansAppli = !!storeAppFromUserAgent((await headers()).get("user-agent"));
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "haccp.record"),
    canTarget = hasPermission(s.ctx, "recipes.manage");
  const today = todayParis();
  const from = minus(today, 29);
  const [dishes, checks] = est
    ? await Promise.all([dishTargets(s.ctx), listDishChecks(s.ctx, est.id, from, today)])
    : [[], []];
  const todayChecks = checks.filter((c) => !c.cancelledAt && serviceDay(c.checkedAt) === serviceDay(new Date()));
  // Plus de fiche active : rien à saisir, mais les contrôles déjà faits restent lisibles (C12-224).
  const saisie = dishes.length > 0 && (canRecord || canTarget);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Contrôle qualité des plats"
        description={`Au passe : pesez l'assiette, jugez le dressage, prenez une photo. ALTAIR compare au poids de la fiche technique (tolérance de ${DEFAULT_TOLERANCE_PCT} % par défaut) et suit chaque plat sur 30 jours.`}
        actions={
          <EstablishmentPicker action="/haccp/qualite" establishments={scope.establishments} selected={est?.id ?? ""} />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : !dishes.length && !checks.length ? (
        <EmptyState
          title="Aucune fiche technique"
          action={
            canTarget && !pathHidden("/menus", viewOf(s.org!)) ? (
              <Link href="/menus" data-par-le-site className="text-sm text-accent hover:underline">
                Créer les fiches techniques
              </Link>
            ) : undefined
          }
        >
          {sansFicheTechnique(viewOf(s.org!), !s.tablet && hasPermission(s.ctx, "recipes.manage"), dansAppli)}
        </EmptyState>
      ) : (
        <div className={`grid grid-cols-1 gap-6 ${saisie ? "xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]" : ""}`}>
          {saisie && (
            <div className="min-w-0 space-y-6">
              {canRecord && <ControlerAssiette est={est.id} dishes={dishes} today={todayChecks.length} />}
              {canTarget && (
                <PhoneFold label={`Cibles par plat (${dishes.length})`}>
                  <Card className="min-w-0">
                    <CardTitle hint="Poids d'une portion servie, tolérance et dressage attendu">
                      Cibles par plat
                    </CardTitle>
                    <DishTargets dishes={dishes} />
                  </Card>
                </PhoneFold>
              )}
            </div>
          )}
          <div className="min-w-0 space-y-6">
            <RegulariteParPlat checks={checks} />
            <DerniersControles checks={checks} canCancel={hasPermission(s.ctx, "haccp.manage")} />
          </div>
        </div>
      )}
    </>
  );
}

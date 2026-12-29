import type { Metadata } from "next";
import { LongList } from "@/components/ui/long-list";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  listFamilies,
  listServicePeriods,
  listUnmappedLabels,
  since90Days,
} from "@/lib/services/finance/sales-settings";
import { Alert, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { Correspondances } from "./correspondances";
import { CarteFamilles } from "./familles";
import { HorairesDuRestaurant } from "./horaires-service";

export const metadata: Metadata = { title: "Familles et services" };

export default async function SalesSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("sales.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const canEdit = hasPermission(s.ctx, "sales.import");
  const orgWide = s.ctx.establishmentIds === null;
  const [{ families, rules }, periods, unmapped] = await Promise.all([
    listFamilies(s.ctx),
    listServicePeriods(s.ctx, scope.establishmentIds),
    listUnmappedLabels(s.ctx, scope.establishmentIds, since90Days(todayParis())),
  ]);
  const canFamilies = canEdit && orgWide;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Ventes"
        title="Familles et services"
        description="Vos familles de produits et vos horaires de service. Ils servent à lire toutes vos ventes, même passées : aucune vente n'est modifiée, et chaque changement est noté au journal."
      />
      {!canEdit && <Alert tone="info" title="Votre rôle permet la consultation des réglages, pas leur modification." />}
      {canEdit && !orgWide && (
        <Alert
          tone="info"
          title="Les familles valent pour toute l'organisation : seuls les membres sans restriction d'établissement peuvent les modifier."
        />
      )}

      <div className="mt-6 grid items-start gap-6 xl:grid-cols-2">
        <CarteFamilles families={families} canFamilies={canFamilies} several={scope.establishments.length > 1} />
        <Correspondances families={families} rules={rules} unmapped={unmapped} canFamilies={canFamilies} />
      </div>

      <Card className="mt-6">
        <CardTitle hint="Quand le fichier ne dit pas si c'était le midi ou le soir, ALTAIR le trouve avec l'heure de la vente. Un service peut finir après minuit (22:00 → 02:00) ; deux services ne se chevauchent pas.">
          Horaires de service
        </CardTitle>
        {/* Grand groupe : un formulaire par restaurant, 63 à la suite. Recherche et 20 lignes d'abord (C07-128). */}
        <LongList
          placeholder="Chercher un restaurant"
          empty="Aucun restaurant ne correspond."
          filterClassName="mb-1"
          rows={scope.establishments
            .filter((e) => scope.establishmentIds.includes(e.id))
            .map((e) => {
              const mine = periods.filter((p) => p.establishmentId === e.id);
              return {
                id: e.id,
                search: e.name,
                node: (
                  <HorairesDuRestaurant
                    e={e}
                    mine={mine}
                    canEdit={canEdit}
                    replie={scope.establishmentIds.length > 1}
                  />
                ),
              };
            })}
        />
      </Card>
    </>
  );
}

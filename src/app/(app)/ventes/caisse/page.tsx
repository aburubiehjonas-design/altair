import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { cashpadToday, getCashpadSettings } from "@/lib/services/finance/cashpad";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { ClosuresCard, ConnectionCard, LinksCard, TodayCard } from "./parties";

export const metadata: Metadata = { title: "Caisse Cashpad" };
export const dynamic = "force-dynamic";

/**
 * Ventes › Caisse (v0.635.2, demande du porteur du 19/12/2026) : la caisse Cashpad de chaque établissement reliée à ALTAIR.
 * Les accès donnés par Cashpad se saisissent ici, établissement par établissement ; chaque clôture arrive ensuite toute
 * seule dans les ventes, que lisent le planning, les stocks, les serveurs et la Finance.
 */
export default async function CashpadPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("sales.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const configure = hasPermission(s.ctx, "connect.manage");
  const canSync = hasPermission(s.ctx, "sales.import");
  const st = await getCashpadSettings(s.ctx, est.id);
  const ready = st.linked;
  const today = ready ? await cashpadToday(s.ctx, est.id) : null;
  const view = viewOf(s.org);
  const links = [
    { slug: "ventes", href: "/ventes/analyse", label: "Ventes détaillées : produits, heures, services, canaux" },
    { slug: "ventes", href: "/ventes/tickets", label: "Tickets un par un" },
    { slug: "ventes", href: "/ventes/serveurs", label: "Serveurs : chiffre par heure travaillée" },
    { slug: "planning", href: "/planning", label: "Planning : masse salariale en % du chiffre d'affaires" },
    { slug: "masse-salariale", href: "/finance/masse-salariale", label: "Masse salariale prévue et réelle" },
    { slug: "stocks", href: "/stocks/ratio-matiere", label: "Stocks : consommation théorique et coût matière" },
    { slug: "benefice", href: "/finance/benefice", label: "Bénéfice du jour, de la semaine, du mois" },
  ].filter((l) => moduleVisible(l.slug, view) && lienOuvrable(s.ctx, l.href));

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Ventes"
        title="Caisse Cashpad"
        description="Votre caisse reliée à ALTAIR : chaque service clôturé arrive tout seul dans vos ventes, puis dans le planning, les stocks et la Finance. Cashpad reste la caisse officielle : ALTAIR ne modifie jamais ses données."
        actions={
          <EstablishmentPicker action="/ventes/caisse" establishments={scope.establishments} selected={est.id} />
        }
      />
      <div className="grid items-start gap-6 xl:grid-cols-2">
        {/* `key` : une clé commencée pour un restaurant ne reste pas dans le formulaire d'un autre (C12-267). */}
        <ConnectionCard key={est.id} est={est} st={st} configure={configure} canSync={canSync} />

        <div className="min-w-0 space-y-6">
          <TodayCard today={today} />

          {links.length > 0 && <LinksCard links={links} />}
        </div>
      </div>

      {st.closures.length > 0 && (
        <ClosuresCard key={est.id} estId={est.id} closures={st.closures} canReread={canSync && ready} />
      )}
    </>
  );
}

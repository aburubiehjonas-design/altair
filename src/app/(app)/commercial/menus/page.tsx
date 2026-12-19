import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { D, Money, formatEUR } from "@/lib/finance";
import { AVAILABILITY_LABEL, MENU_CATEGORIES, occasionLabel, type Availability } from "@/lib/set-menus/rules";
import { listSetMenus } from "@/lib/services/purchasing/set-menus";
import { FOOD_COST_ALERT_PCT } from "@/lib/services/purchasing/recipes";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { frDay } from "@/lib/quotes/affichage";

export const metadata: Metadata = { title: "Menus prédéfinis" };
const TONE: Record<Availability, "success" | "info" | "neutral" | "warning"> = {
  permanent: "success",
  en_cours: "success",
  a_venir: "info",
  termine: "neutral",
  inactif: "warning",
};

export default async function SetMenusPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("quotes.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const today = todayParis();
  const menus = await listSetMenus(s.ctx, scope.selection, today);
  const manage = hasPermission(s.ctx, "quotes.manage");
  const newHref = `/commercial/menus/nouveau${scope.selection !== "all" ? `?e=${scope.selection}` : ""}`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Commercial"
        title="Menus prédéfinis"
        description="Vos formules, menus de groupe et menus d'événement (Noël, Saint-Valentin…). Ils sont proposés automatiquement aux demandes de groupe selon la date, le nombre de personnes et le budget, montrés sur votre formulaire de demande en ligne, et repris ligne à ligne dans le devis."
        actions={
          manage && (
            <Link href={newHref} className={buttonClass()}>
              Nouveau menu
            </Link>
          )
        }
      />
      {!menus.length ? (
        <Card className="border-0! bg-transparent! p-0! shadow-none!">
          <EmptyState
            title="Aucun menu prédéfini"
            action={
              manage ? (
                <Link href={newHref} className={buttonClass("secondary", "sm")}>
                  Créer un menu
                </Link>
              ) : undefined
            }
          >
            Créez par exemple un menu séminaire à 45 € ou un menu de Noël daté du 24 au 25 décembre : il sera proposé
            tout seul aux demandes qui correspondent.
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-6">
          {MENU_CATEGORIES.map((c) => {
            const list = menus.filter((m) => m.category === c.code);
            if (!list.length) return null;
            return (
              <Card key={c.code} data-menu-category={c.code}>
                <CardTitle hint={c.hint}>{c.label}</CardTitle>
                <ul className="divide-y divide-border">
                  {list.map((m) => (
                    <li key={m.id} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        {manage ? (
                          <Link href={`/commercial/menus/${m.id}`} className="font-medium hover:underline">
                            {m.name}
                          </Link>
                        ) : (
                          <span className="font-medium">{m.name}</span>
                        )}
                        <span className="block text-xs text-muted">
                          {[
                            occasionLabel(m.occasion),
                            m.availableFrom && m.availableTo
                              ? m.availableFrom === m.availableTo
                                ? `le ${frDay(m.availableFrom)}`
                                : `du ${frDay(m.availableFrom)} au ${frDay(m.availableTo)}`
                              : null,
                            m.minGuests || m.maxGuests ? `${m.minGuests ?? 1} à ${m.maxGuests ?? "∞"} pers.` : null,
                            scope.selection === "all" ? m.establishment : null,
                          ]
                            .filter(Boolean)
                            .join(" · ") || "Toute l'année, sans limite de convives"}
                        </span>
                      </div>
                      {m.cost && (
                        <span
                          className="text-xs text-muted"
                          data-menu-cost
                          title="Coût matière estimé des plats liés (une portion par étape), rapporté au prix HT des lignes repas. Formule à choix : du choix le moins cher au plus cher."
                        >
                          {m.cost.costMin && m.cost.costMax ? (
                            <>
                              coût matière{" "}
                              {m.cost.costMin === m.cost.costMax ? (
                                formatEUR(Money.of(m.cost.costMin))
                              ) : (
                                <>
                                  {formatEUR(Money.of(m.cost.costMin))} à {formatEUR(Money.of(m.cost.costMax))}
                                </>
                              )}
                              {m.cost.foodCostPct && (
                                <>
                                  {" "}
                                  ·{" "}
                                  <Badge
                                    tone={new D(m.cost.foodCostPct).gte(FOOD_COST_ALERT_PCT) ? "warning" : "success"}
                                  >
                                    {m.cost.foodCostBestPct && m.cost.foodCostBestPct !== m.cost.foodCostPct
                                      ? `${m.cost.foodCostBestPct.replace(".", ",")} à `
                                      : ""}
                                    {m.cost.foodCostPct.replace(".", ",")} %
                                  </Badge>
                                </>
                              )}
                            </>
                          ) : (
                            "Donnée manquante (coût d'une fiche)"
                          )}
                        </span>
                      )}
                      <span className="num text-sm font-semibold">
                        {formatEUR(Money.of(m.perPerson))}{" "}
                        <span className="text-xs font-normal text-muted">/ pers.</span>
                      </span>
                      <Badge tone={TONE[m.state]}>{AVAILABILITY_LABEL[m.state]}</Badge>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
          <p className="text-xs text-muted">
            Prix TTC saisis par vous. Coût matière : estimation de gestion depuis les fiches techniques (dernier prix
            d&apos;achat connu), jamais un résultat comptable.
          </p>
        </div>
      )}
    </>
  );
}

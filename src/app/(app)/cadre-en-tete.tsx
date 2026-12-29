/** En-tête des pages (voir `layout.tsx`). */
import Link from "next/link";
import type { categoriesFor } from "@/lib/shell/categories";
import { CategoryBar } from "@/components/shell/category-bar";
import { AltairMark } from "@/components/brand/logo";
import type { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { RestaurantSwitcher, type RestaurantGroup } from "@/components/shell/restaurant-switcher";
import { switchRestaurantAction } from "./restaurant-actions";

/** Les catégories ou l'application, le restaurant, puis le compte (`children`) à droite. */
export function EnTete({
  storeApp,
  restaurants,
  categories,
  back,
  children,
}: {
  storeApp: ReturnType<typeof storeAppFromUserAgent>;
  restaurants: { current: string; groups: RestaurantGroup[] } | null;
  categories: ReturnType<typeof categoriesFor>;
  /** Page à retrouver après un changement de restaurant. */ back: string;
  children: React.ReactNode;
}) {
  return (
    <header className="@container brand-stripe print:hidden sticky couche:max-lg:relative top-0 z-20 flex h-[calc(4rem+var(--encoche-haut,env(safe-area-inset-top)))] items-center gap-2 bg-bg/90 px-3 pt-[var(--encoche-haut,env(safe-area-inset-top))] backdrop-blur-xl lg:h-[60px] lg:px-6">
      <Link
        href="/"
        className={`-m-1.5 shrink-0 p-1.5 @max-[12rem]:hidden lg:hidden ${storeApp ? "hidden sm:block" : ""}`}
        aria-label="ALTAIR, accueil"
      >
        <AltairMark className="h-8 w-8" title="" />
      </Link>
      {storeApp ? (
        // Audit applis 23/12 (v0.839) : à 320 px (iPhone SE) ou en grand texte, pastille + sélecteur (6,5 rem mini)
        // passaient sous le logo IA.LTAIR. La pastille se masque quand la zone fait moins de 11 rem (requête de conteneur,
        // donc aussi en grand texte ; l'appli se reconnaît à son icône) et le sélecteur ne dépasse plus la zone.
        <div className="@container flex min-w-0 flex-1 items-center gap-2">
          <span
            className="shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold text-white @max-[11rem]:hidden"
            style={{ background: storeApp.color }}
            data-store-app={storeApp.code}
          >
            {storeApp.shortName}
          </span>
          {restaurants && (
            <RestaurantSwitcher
              action={switchRestaurantAction}
              current={restaurants.current}
              groups={restaurants.groups}
              back={back}
            />
          )}
        </div>
      ) : (
        <div className="flex min-w-0 flex-1">
          <CategoryBar categories={categories} />
        </div>
      )}
      {!storeApp && restaurants && (
        <RestaurantSwitcher
          compact
          action={switchRestaurantAction}
          current={restaurants.current}
          groups={restaurants.groups}
          back={back}
        />
      )}
      {children}
    </header>
  );
}

"use client";
import dynamic from "next/dynamic";
import { auRetourDuReseau } from "@/lib/web/au-retour-du-reseau";

/**
 * Parties de la mise en page qui ne servent que dans les applications des stores : chargées à part (v0.882), pour que le site
 * ouvert dans un navigateur n'en porte pas le poids.
 */
export const StoreAppFiles = dynamic(() =>
  auRetourDuReseau(() => import("./store-app-files").then((m) => m.StoreAppFiles)),
);
export const PullToRefresh = dynamic(() =>
  auRetourDuReseau(() => import("./pull-to-refresh").then((m) => m.PullToRefresh)),
);
export const AppPushBridge = dynamic(() => auRetourDuReseau(() => import("./app-push").then((m) => m.AppPushBridge)));
/** Ne sert qu'à une page restée ouverte après minuit : rien à charger avant l'affichage. */
export const DayWatch = dynamic(() => auRetourDuReseau(() => import("./day-watch").then((m) => m.DayWatch)), {
  ssr: false,
});
/** Barre du bas de la fonction ou d'une application (une quarantaine d'icônes) : les autres comptes ont `UnifiedTabBar`. */
export const TabBar = dynamic(() => auRetourDuReseau(() => import("./tab-bar").then((m) => m.TabBar)));
export const StoreAppLinkGuard = dynamic(() =>
  auRetourDuReseau(() => import("./store-app-link-guard").then((m) => m.StoreAppLinkGuard)),
);
/** Tablette ou borne appairée seulement (v0.911) : un compte ouvert dans un navigateur n'en porte pas le poids. */
export const DeviceLogout = dynamic(() =>
  auRetourDuReseau(() => import("./device-logout").then((m) => m.DeviceLogout)),
);
export const TabletTabs = dynamic(() =>
  auRetourDuReseau(() => import("@/app/tablette/tablet-tabs").then((m) => m.TabletTabs)),
);
/** Pointage gardé sans réseau par un responsable qui pointe dans l'appli PLANNING ou POINTEUSE : il part de n'importe quelle page. */
export const KeptPunches = dynamic(
  () => auRetourDuReseau(() => import("@/components/team/my-space/kept-punches").then((m) => m.KeptPunches)),
  {
    ssr: false,
  },
);

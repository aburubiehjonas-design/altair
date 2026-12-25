"use client";
import dynamic from "next/dynamic";

/**
 * Parties de la mise en page qui ne servent que dans les applications des stores : chargées à part (v0.882), pour que le site
 * ouvert dans un navigateur n'en porte pas le poids.
 */
export const StoreAppFiles = dynamic(() => import("./store-app-files").then((m) => m.StoreAppFiles));
export const PullToRefresh = dynamic(() => import("./pull-to-refresh").then((m) => m.PullToRefresh));
export const AppPushBridge = dynamic(() => import("./app-push").then((m) => m.AppPushBridge));
/** Ne sert qu'à une page restée ouverte après minuit : rien à charger avant l'affichage. */
export const DayWatch = dynamic(() => import("./day-watch").then((m) => m.DayWatch), { ssr: false });
export const StoreAppLinkGuard = dynamic(() => import("./store-app-link-guard").then((m) => m.StoreAppLinkGuard));
/** Tablette ou borne appairée seulement (v0.911) : un compte ouvert dans un navigateur n'en porte pas le poids. */
export const DeviceLogout = dynamic(() => import("./device-logout").then((m) => m.DeviceLogout));
export const TabletTabs = dynamic(() => import("@/app/tablette/tablet-tabs").then((m) => m.TabletTabs));
/** Pointage gardé sans réseau par un responsable qui pointe dans l'appli PLANNING ou POINTEUSE : il part de n'importe quelle page. */
export const KeptPunches = dynamic(() => import("@/components/team/my-space/kept-punches").then((m) => m.KeptPunches), {
  ssr: false,
});
/** Tablette appairée seulement (tour 87, appli Commande) : garde l'écran allumé, rien à afficher. */
export const KeepAwake = dynamic(() => import("@/components/pwa/keep-awake").then((m) => m.KeepAwake), { ssr: false });
export const TabletTabs = dynamic(() => import("@/app/tablette/tablet-tabs").then((m) => m.TabletTabs));

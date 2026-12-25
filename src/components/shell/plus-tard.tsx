"use client";
import dynamic from "next/dynamic";

/**
 * Veilleurs de la mise en page qui n'affichent rien à l'ouverture : chargés juste après l'écran (v0.901), pour que chaque
 * page ne porte pas leur poids avant de s'afficher (budget de poids des écrans, `pnpm budget:poids`).
 */
export const SessionWatch = dynamic(() => import("./session-watch").then((m) => m.SessionWatch), { ssr: false });
export const RestaurantWatch = dynamic(() => import("./restaurant-watch").then((m) => m.RestaurantWatch), {
  ssr: false,
});
export const KeepFolds = dynamic(() => import("./keep-folds").then((m) => m.KeepFolds), { ssr: false });
export const FloatingDetails = dynamic(() => import("./floating-details").then((m) => m.FloatingDetails), {
  ssr: false,
});
export const ShowReply = dynamic(() => import("./show-reply").then((m) => m.ShowReply), { ssr: false });
export const SearchOnTop = dynamic(() => import("./search-on-top").then((m) => m.SearchOnTop), { ssr: false });
export const FocusOnScreen = dynamic(() => import("./focus-on-screen").then((m) => m.FocusOnScreen), { ssr: false });
export const BackCloses = dynamic(() => import("./back-closes").then((m) => m.BackCloses), { ssr: false });
export const KeepSearch = dynamic(() => import("./keep-search").then((m) => m.KeepSearch), { ssr: false });
export const AncreAuClavier = dynamic(() => import("./ancre-au-clavier").then((m) => m.AncreAuClavier), { ssr: false });
export const AssistanceTimeLeft = dynamic(() => import("./assistance-time-left").then((m) => m.AssistanceTimeLeft), {
  ssr: false,
});
/** Verrou d'écran des tablettes : pris un instant après l'ouverture, rien ne se voit. */
export const KeepAwake = dynamic(() => import("@/components/pwa/keep-awake").then((m) => m.KeepAwake), { ssr: false });

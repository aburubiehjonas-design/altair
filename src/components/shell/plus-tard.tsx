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
export const FloatingDetails = dynamic(() => import("./floating-details").then((m) => m.FloatingDetails), {
  ssr: false,
});
/** Zones qui défilent rendues atteignables au clavier : calcul fait une fois la page posée. */
export const ScrollRegions = dynamic(() => import("./scroll-regions").then((m) => m.ScrollRegions), { ssr: false });

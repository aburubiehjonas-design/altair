"use client";
import dynamic from "next/dynamic";
import { auRetourDuReseau } from "@/lib/web/au-retour-du-reseau";

/**
 * Veilleurs de la mise en page qui n'affichent rien à l'ouverture : chargés juste après l'écran (v0.901), pour que chaque
 * page ne porte pas leur poids avant de s'afficher (budget de poids des écrans, `pnpm budget:poids`).
 */
export const SessionWatch = dynamic(
  () => auRetourDuReseau(() => import("./session-watch").then((m) => m.SessionWatch)),
  { ssr: false },
);
export const RestaurantWatch = dynamic(
  () => auRetourDuReseau(() => import("./restaurant-watch").then((m) => m.RestaurantWatch)),
  {
    ssr: false,
  },
);
export const KeepFolds = dynamic(() => auRetourDuReseau(() => import("./keep-folds").then((m) => m.KeepFolds)), {
  ssr: false,
});
export const FloatingDetails = dynamic(
  () => auRetourDuReseau(() => import("./floating-details").then((m) => m.FloatingDetails)),
  {
    ssr: false,
  },
);
export const ShowReply = dynamic(() => auRetourDuReseau(() => import("./show-reply").then((m) => m.ShowReply)), {
  ssr: false,
});
export const SearchOnTop = dynamic(() => auRetourDuReseau(() => import("./search-on-top").then((m) => m.SearchOnTop)), {
  ssr: false,
});
export const FocusOnScreen = dynamic(
  () => auRetourDuReseau(() => import("./focus-on-screen").then((m) => m.FocusOnScreen)),
  { ssr: false },
);
export const BackCloses = dynamic(() => auRetourDuReseau(() => import("./back-closes").then((m) => m.BackCloses)), {
  ssr: false,
});
export const KeepSearch = dynamic(() => auRetourDuReseau(() => import("./keep-search").then((m) => m.KeepSearch)), {
  ssr: false,
});
export const AncreAuClavier = dynamic(
  () => auRetourDuReseau(() => import("./ancre-au-clavier").then((m) => m.AncreAuClavier)),
  { ssr: false },
);
export const AssistanceTimeLeft = dynamic(
  () => auRetourDuReseau(() => import("./assistance-time-left").then((m) => m.AssistanceTimeLeft)),
  {
    ssr: false,
  },
);
/** Verrou d'écran des tablettes : pris un instant après l'ouverture, rien ne se voit. */
export const KeepAwake = dynamic(
  () => auRetourDuReseau(() => import("@/components/pwa/keep-awake").then((m) => m.KeepAwake)),
  { ssr: false },
);

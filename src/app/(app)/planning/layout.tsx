import type { ReactNode } from "react";
import { moduleAppMetadata } from "@/lib/pwa/module-apps";

/** Application installable du module : sa propre icône sur l'écran d'accueil (v0.224). */
export const metadata = moduleAppMetadata("planning");

export default function PlanningLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

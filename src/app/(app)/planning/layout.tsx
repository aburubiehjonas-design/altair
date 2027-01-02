import { type ReactNode, Suspense } from "react";
import { FreshSpace } from "@/components/team/my-space/fresh-space";
import { moduleAppMetadata } from "@/lib/pwa/module-apps";
import { ManifestSync } from "@/components/shell/manifest-sync";

/** Application installable du module : sa propre icône sur l'écran d'accueil (v0.224). */
export const metadata = moduleAppMetadata("planning");

export default function PlanningLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <ManifestSync prefix="/planning" />
      {/* Appli rouverte (tour 242) : les gestes d'un collègue arrivent sans rien toucher, sauf pendant une saisie. */}
      <Suspense fallback={null}>
        <FreshSpace sauf="[data-planning-modal]" allume />
      </Suspense>
      {children}
    </>
  );
}

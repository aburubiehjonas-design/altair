import { PublicLinkBrand } from "@/components/brand/public-link";
import type { Metadata } from "next";
import { InspectionShareView } from "./view";

export const metadata: Metadata = {
  title: "Dossier de contrôle",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Page publique du lien temporaire transmis au contrôleur : le jeton reste dans le fragment de l'adresse (#jeton=…). */
export default function InspectionSharePage() {
  return (
    <main className="relative min-h-dvh px-4 py-8">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,var(--accent-soft),transparent_60%)]"
      />
      <div className="relative mx-auto w-full max-w-2xl">
        <PublicLinkBrand />
        <InspectionShareView />
      </div>
    </main>
  );
}

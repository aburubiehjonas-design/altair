import type { ReactNode } from "react";
import { moduleAppMetadata } from "@/lib/pwa/module-apps";
import { ManifestSync } from "@/components/shell/manifest-sync";
import { PurchasingGroupTabs } from "@/components/purchasing/group-tabs";
import { FreshPurchases } from "@/components/purchasing/fresh-purchases";
import { KeptSends } from "@/components/purchasing/kept-sends";
import { KeptLosses } from "@/components/purchasing/kept-losses";
import { KeepPurchasingPages } from "@/components/purchasing/keep-pages";

/** Application installable du module : sa propre icône sur l'écran d'accueil (v0.224). */
export const metadata = moduleAppMetadata("achats");

/**
 * Module Achats : ses pages sont dans la colonne de gauche (Opérations, Achats, Recettes, Paramètres, v0.244) sur ordinateur,
 * et dans la barre du bas et l'accueil du module sur tablette et téléphone.
 */
export default function PurchasesLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <ManifestSync prefix="/achats" />
      <PurchasingGroupTabs />
      <FreshPurchases />
      <KeptSends />
      <KeptLosses />
      <KeepPurchasingPages />
      {children}
    </>
  );
}

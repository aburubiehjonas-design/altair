import type { ReactNode } from "react";
import { PurchasingGroupTabs } from "@/components/purchasing/group-tabs";

/** Fournisseurs : onglets du groupe « Fournisseurs et prix » des restaurants (audit Achats A-01). */
export default function SuppliersLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <PurchasingGroupTabs />
      {children}
    </>
  );
}

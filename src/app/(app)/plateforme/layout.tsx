import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { BASE_ACHATS_ACTIVE } from "@/lib/purchasing/central";
import { AdminNav } from "./nav";

/**
 * Cadre commun de l'administration ALTAIR (refonte v0.660) : le titre et les cinq onglets sont écrits une seule fois ici,
 * plus dans chaque page. Le contrôle d'accès est fait avant tout affichage : un compte qui n'est pas administrateur ALTAIR
 * reçoit « Page introuvable », sans le menu (audit AA-11). Chaque page refait son propre contrôle (défense en profondeur).
 */
export default async function PlatformLayout({ children }: { children: ReactNode }) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  return (
    <div data-admin-altair>
      <AdminNav baseAchats={BASE_ACHATS_ACTIVE} />
      {children}
    </div>
  );
}

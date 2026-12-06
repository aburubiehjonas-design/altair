import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isCentralPurchasing } from "@/lib/purchasing/central";

/** Centrale d'achat (v0.233) : fournisseurs, mercuriales et prix gérés par l'administration ALTAIR seulement. */
export default async function CentralPurchasingLayout({ children }: { children: React.ReactNode }) {
  const s = await requirePage();
  if (!isCentralPurchasing(s.user)) notFound();
  return children;
}

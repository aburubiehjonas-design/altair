import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isCentralPurchasing } from "./central";

/** Garde des pages réservées à l'administration ALTAIR (v0.233, v0.235) : « Page introuvable » pour un compte restaurant. */
export async function requireCentralPurchasingPage() {
  const s = await requirePage();
  if (!isCentralPurchasing(s.user)) notFound();
  return s;
}

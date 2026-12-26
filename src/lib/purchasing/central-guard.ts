import { suiteIci } from "@/lib/web/suite-ici";
import { redirect } from "next/navigation";
import { requirePage, requestPath } from "@/lib/auth/session";
import { isCentralPurchasing, reservedPageFallback } from "./central";

/**
 * Garde des pages réservées à l'administration ALTAIR (v0.233, v0.235). Un compte restaurant est conduit à la page la plus
 * proche qu'il peut ouvrir, avec une explication (v0.539, audit du 17/12/2026, ACH-02), et non plus à « Page introuvable ».
 */
export async function requireCentralPurchasingPage() {
  const s = await requirePage();
  if (!isCentralPurchasing(s.user)) redirect(await suiteIci(reservedPageFallback(await requestPath())));
  return s;
}

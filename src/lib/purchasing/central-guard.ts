import { suiteIci } from "@/lib/web/suite-ici";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { hasPermission } from "@/lib/auth/permissions";
import { requirePage, requestPathAndSearch } from "@/lib/auth/session";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { isCentralPurchasing, reservedPageFallback } from "./central";

/**
 * Garde des pages réservées à l'administration ALTAIR (v0.233, v0.235). Un compte restaurant est conduit à la page la plus
 * proche qu'il peut ouvrir, avec une explication (v0.539, audit du 17/12/2026, ACH-02), et non plus à « Page introuvable ».
 */
export async function requireCentralPurchasingPage() {
  const s = await requirePage();
  if (!isCentralPurchasing(s.user)) {
    const factures =
      !s.tablet &&
      hasPermission(s.ctx, "finance.view") &&
      !pathHidden("/finance/factures", viewOf(s.org)) &&
      !storeAppFromUserAgent((await headers()).get("user-agent"));
    redirect(await suiteIci(reservedPageFallback(await requestPathAndSearch(), factures)));
  }
  return s;
}

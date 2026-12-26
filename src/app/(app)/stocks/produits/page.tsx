import { suiteIci } from "@/lib/web/suite-ici";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isCentralPurchasing } from "@/lib/purchasing/central";

/**
 * /stocks/produits n'a pas de liste à lui (AC-11, audit Achats du 18/12/2026) : on y arrivait depuis Nouveautés et on voyait
 * « Page introuvable ». Les produits se gèrent dans Mercuriales (restaurant) ou Produits et stock (administration ALTAIR).
 */
export default async function ProductsIndex() {
  const s = await requirePage();
  redirect(await suiteIci(isCentralPurchasing(s.user) ? "/stocks" : "/achats/mercuriales"));
}

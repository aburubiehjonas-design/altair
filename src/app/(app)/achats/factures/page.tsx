import { suiteIci } from "@/lib/web/suite-ici";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isCentralPurchasing } from "@/lib/purchasing/central";

/** /achats/factures sans liste à elle (AC-11) : « Factures et avoirs » pour l'administration ALTAIR, Avoirs pour un restaurant. */
export default async function InvoicesIndex() {
  const s = await requirePage();
  redirect(await suiteIci(isCentralPurchasing(s.user) ? "/achats" : "/achats/avoirs"));
}

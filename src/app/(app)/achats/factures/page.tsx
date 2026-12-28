import { suiteIci } from "@/lib/web/suite-ici";
import { redirect } from "next/navigation";
import { requireCentralPurchasingPage } from "@/lib/purchasing/central-guard";

/** /achats/factures sans liste à elle (AC-11) : « Factures et avoirs » pour l'administration ALTAIR, Finance › Fournisseurs pour un restaurant. */
export default async function InvoicesIndex() {
  await requireCentralPurchasingPage();
  redirect(await suiteIci("/achats"));
}

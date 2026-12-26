import { suiteIci } from "@/lib/web/suite-ici";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { pennylaneAnswers } from "@/lib/services/finance/pennylane-commun";

/**
 * Entrée du module Finance (lot 0, 14/12/2026) : tant qu'aucun établissement n'a Pennylane, on commence par le brancher ;
 * ensuite « Mon argent » (lot 3, v0.454).
 */
export default async function FinanceHome() {
  const s = await requirePage("finance.view");
  if (hasPermission(s.ctx, "bank.view")) {
    // FIN-17 : une seule requête (et non une par établissement).
    if (!(await pennylaneAnswers(s.ctx))) redirect(await suiteIci("/banque/pennylane"));
  }
  redirect(await suiteIci("/finance/mon-argent"));
}

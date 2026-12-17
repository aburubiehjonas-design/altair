import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/account/structure";
import { getPennylaneSettings } from "@/lib/services/finance/pennylane";

/**
 * Entrée du module Finance (lot 0, 14/12/2026) : tant qu'aucun établissement n'a Pennylane, on commence par le brancher ;
 * ensuite « Mon argent » (lot 3, v0.454).
 */
export default async function FinanceHome() {
  const s = await requirePage("finance.view");
  if (hasPermission(s.ctx, "bank.view")) {
    const ests = await listEstablishments(s.ctx);
    let connected = false;
    for (const e of ests) {
      const p = await getPennylaneSettings(s.ctx, e.e.id);
      if (p.hasToken && p.status !== "disabled") {
        connected = true;
        break;
      }
    }
    if (!connected) redirect("/banque/pennylane");
  }
  redirect("/finance/mon-argent");
}

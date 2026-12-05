import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

/**
 * Ancienne page générale « Tablettes de l'établissement » (v0.154), retirée à la demande du porteur (v0.202) : chaque
 * module a sa seule page « Tablettes et téléphones ». Les anciens liens mènent à celle du premier module géré.
 */
export default async function TabletsRedirect() {
  const s = await requirePage();
  if (hasPermission(s.ctx, "haccp.manage")) redirect("/haccp/appareils");
  if (hasPermission(s.ctx, "clock.manage")) redirect("/pointeuse/appareils");
  if (hasPermission(s.ctx, "purchases.manage")) redirect("/achats/appareils");
  redirect("/acces-refuse");
}

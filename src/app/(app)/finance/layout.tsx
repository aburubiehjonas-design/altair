import type { ReactNode } from "react";
import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { FinanceNav } from "./finance-nav";

/** Onglets de la rubrique Finance en cours (UX-006), pour les comptes qui ont accès à la finance. */
export default async function FinanceLayout({ children }: { children: ReactNode }) {
  const s = await currentSession();
  return (
    <>
      {s?.ctx && hasPermission(s.ctx, "finance.view") && (
        <FinanceNav accounting={hasPermission(s.ctx, "accounting.view")} />
      )}
      {children}
    </>
  );
}

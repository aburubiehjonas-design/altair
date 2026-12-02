import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { HACCP_FIELD_TABS, HACCP_REGISTER_PATHS } from "@/lib/haccp/sections";

export default async function HaccpLayout({ children }: { children: ReactNode }) {
  const s = await currentSession();
  // Sur la tablette HACCP, la navigation passe par les onglets du bas (Accueil, Historique, Tâches, Paramètres).
  if (s?.tablet) return <>{children}</>;
  return (
    <>
      <SubNav label="Sections HACCP" items={[
        ...HACCP_FIELD_TABS.filter((t) => !("record" in t) || (s?.ctx && hasPermission(s.ctx, "haccp.record"))).map((t) => ({ href: t.href, label: t.label, exact: "exact" in t ? t.exact : undefined })),
        { href: "/haccp/registres", label: "Registres et réglages", match: HACCP_REGISTER_PATHS },
      ]} />
      {children}
    </>
  );
}

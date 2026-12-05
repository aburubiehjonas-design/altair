import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";

export default function ServiceLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SubNav label="Sections du service" items={[
        { href: "/service", label: "Mon service", exact: true },
        { href: "/service/briefing", label: "Briefing" },
        { href: "/service/liaison", label: "Cahier de liaison" },
        { href: "/service/caisse", label: "Caisse" },
        { href: "/service/incidents", label: "Incidents" },
      ]} />
      {children}
    </>
  );
}

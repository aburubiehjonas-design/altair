import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";

export default function HaccpLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SubNav label="Sections HACCP" items={[
        { href: "/haccp", label: "Aujourd'hui", exact: true, match: ["/haccp/releves"] },
        { href: "/haccp/temperatures", label: "Températures" },
        { href: "/haccp/receptions", label: "Réceptions" },
        { href: "/haccp/equipements", label: "Équipements" },
      ]} />
      {children}
    </>
  );
}

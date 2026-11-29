import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";

export default function MenusLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SubNav label="Sections des menus" items={[
        { href: "/menus", label: "Fiches techniques", exact: true, match: ["/menus/"], exclude: ["/menus/correspondances", "/menus/engineering"] },
        { href: "/menus/correspondances", label: "Ventes ↔ fiches" },
        { href: "/menus/engineering", label: "Menu engineering" },
      ]} />
      {children}
    </>
  );
}

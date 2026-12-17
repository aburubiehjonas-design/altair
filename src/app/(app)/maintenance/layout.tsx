import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";

export default function MaintenanceLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SubNav
        label="Sections maintenance"
        items={[
          { href: "/maintenance", label: "Registre", exact: true, match: ["/maintenance/equipements"] },
          { href: "/maintenance/panne", label: "Signaler une panne", match: ["/maintenance/pannes"] },
          { href: "/maintenance/couts", label: "Coûts" },
        ]}
      />
      {children}
    </>
  );
}

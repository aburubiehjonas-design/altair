import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";

export default function TasksLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SubNav
        label="Sections tâches"
        items={[
          { href: "/taches", label: "Aujourd'hui", exact: true },
          { href: "/taches/gestion", label: "Tâches prévues" },
          { href: "/taches/historique", label: "Historique" },
        ]}
      />
      {children}
    </>
  );
}

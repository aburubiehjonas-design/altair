import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

export default async function ReservationsLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("reservations.view");
  return (
    <>
      <SubNav
        label="Sections réservations"
        items={[
          { href: "/reservations", label: "Agenda", exact: true },
          { href: "/reservations/service", label: "Service en direct" },
          ...(hasPermission(s.ctx, "reservations.manage")
            ? [{ href: "/reservations/nouvelle", label: "Nouvelle réservation" }]
            : []),
          { href: "/reservations/attente", label: "Liste d'attente" },
          { href: "/reservations/horaires", label: "Horaires et capacité" },
          { href: "/reservations/plateformes", label: "Plateformes" },
        ]}
      />
      {children}
    </>
  );
}

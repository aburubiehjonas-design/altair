import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";

export default function StocksLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SubNav label="Sections du stock" items={[
        { href: "/stocks", label: "Stock", exact: true, match: ["/stocks/produits"] },
        { href: "/stocks/inventaires", label: "Inventaires" },
        { href: "/stocks/pertes", label: "Pertes" },
        { href: "/stocks/dates-limites", label: "Dates limites" },
        { href: "/stocks/transferts", label: "Transferts" },
        { href: "/stocks/seuils", label: "Seuils de stock" },
        { href: "/stocks/ecarts", label: "Théorique / réel" },
        { href: "/stocks/rotation", label: "Rotation" },
      ]} />
      {children}
    </>
  );
}

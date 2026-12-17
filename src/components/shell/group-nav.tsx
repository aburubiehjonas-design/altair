import { SubNav } from "@/components/shell/sub-nav";

/** Onglets du module Groupe (v0.161). */
export function GroupNav() {
  return (
    <SubNav
      label="Groupe"
      items={[
        { href: "/groupe", label: "Tableau de bord", exact: true },
        { href: "/groupe/flux", label: "Flux entre sociétés" },
        { href: "/groupe/resume", label: "Résumé par e-mail" },
      ]}
    />
  );
}

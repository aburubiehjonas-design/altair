import Link from "next/link";

/** Onglets de l'espace administrateur ALTAIR : Clients · Site · Base Achats (le responsable des achats ne voit que la dernière). */
export function PlatformTabs({ active, purchasingOnly = false }: { active: "clients" | "site" | "achats"; purchasingOnly?: boolean }) {
  const tab = (key: "clients" | "site" | "achats", href: string, label: string) => (
    <Link href={href} aria-current={active === key ? "page" : undefined}
      className={active === key ? "rounded-full bg-accent px-3.5 py-1.5 text-[13px] font-semibold text-white" : "rounded-full px-3.5 py-1.5 text-[13px] font-medium text-muted hover:bg-surface-2 hover:text-fg"}>{label}</Link>
  );
  return <nav aria-label="Administration ALTAIR" className="mb-6 flex gap-1">{!purchasingOnly && tab("clients", "/plateforme", "Clients")}{!purchasingOnly && tab("site", "/plateforme/site", "Site")}{tab("achats", "/plateforme/achats", "Base Achats")}</nav>;
}

export const dateFr = (d: Date | null) => d ? d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" }) : "—";
export const dateTimeFr = (d: Date | null) => d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : "—";
export const iconButton = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-fg hover:border-accent hover:text-accent disabled:opacity-50";

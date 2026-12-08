import Link from "next/link";

type Tab = "clients" | "commandes" | "avoirs" | "fiches" | "inventaires" | "site" | "achats" | "affichage" | "contrats" | "equipe";
/**
 * Onglets de l'espace administrateur ALTAIR : Clients · Commandes · Avoirs · Fiches techniques · Inventaires · Site · Base Achats · Fonds d'affiche · Contrats · Équipe.
 * Contrats (v0.271) : trames de l'avocat, super-administrateur et pôle RH & Planning.
 * Super-administrateur : tous. Membre d'un pôle : Clients (ceux de son module), plus la supervision Achats (v0.242 : commandes,
 * avoirs, fiches techniques et inventaires de tous les établissements) et la Base Achats pour le pôle Achats.
 */
export function PlatformTabs({ active, admin = true, achats = true, rh = false }: { active: Tab; admin?: boolean; achats?: boolean; rh?: boolean }) {
  const tab = (key: Tab, href: string, label: string) => (
    <Link href={href} aria-current={active === key ? "page" : undefined}
      className={active === key ? "rounded-full bg-accent px-3.5 py-1.5 text-[13px] font-semibold text-white" : "rounded-full px-3.5 py-1.5 text-[13px] font-medium text-muted hover:bg-surface-2 hover:text-fg"}>{label}</Link>
  );
  return (
    <nav aria-label="Administration ALTAIR" className="mb-6 flex flex-wrap gap-1">
      {tab("clients", "/plateforme", "Clients")}
      {(admin || achats) && tab("commandes", "/plateforme/commandes", "Commandes")}
      {(admin || achats) && tab("avoirs", "/plateforme/avoirs", "Avoirs")}
      {(admin || achats) && tab("fiches", "/plateforme/fiches", "Fiches techniques")}
      {(admin || achats) && tab("inventaires", "/plateforme/inventaires", "Inventaires")}
      {admin && tab("site", "/plateforme/site", "Site")}
      {(admin || achats) && tab("achats", "/plateforme/achats", "Base Achats")}
      {admin && tab("affichage", "/plateforme/affichage", "Fonds d'affiche")}
      {(admin || rh) && tab("contrats", "/plateforme/contrats", "Contrats")}
      {admin && tab("equipe", "/plateforme/equipe", "Équipe")}
    </nav>
  );
}

export const dateFr = (d: Date | null) => d ? d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" }) : "—";
export const dateTimeFr = (d: Date | null) => d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : "—";
export const iconButton = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-fg hover:border-accent hover:text-accent disabled:opacity-50";

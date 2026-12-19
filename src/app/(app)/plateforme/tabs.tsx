import Link from "next/link";
import { BASE_ACHATS_ACTIVE } from "@/lib/purchasing/central";

type Tab =
  | "clients"
  | "groupes"
  | "site"
  | "achats"
  | "contrats"
  | "phototheque"
  | "developpeurs"
  | "securite"
  | "vitesse"
  | "bdd"
  | "bdd-sources"
  | "bdd-journal"
  | "bdd-sante"
  | "bdd-cube";
type Group = "clients" | "groupes" | "contenus" | "site" | "technique";

/** Pages de chaque onglet : [page, lien, libellé]. */
const GROUPS: { key: Group; label: string; pages: [Tab, string, string][] }[] = [
  { key: "clients", label: "Clients", pages: [["clients", "/plateforme", "Clients"]] },
  { key: "groupes", label: "Groupes", pages: [["groupes", "/plateforme/groupes", "Groupes d'établissements"]] },
  {
    key: "contenus",
    label: "Contenus partagés",
    pages: [
      ["phototheque", "/plateforme/phototheque", "Photothèque produits"],
      ["contrats", "/plateforme/contrats", "Trames de contrat"],
      ...(BASE_ACHATS_ACTIVE ? [["achats", "/plateforme/achats", "Base Achats"] as [Tab, string, string]] : []),
    ],
  },
  { key: "site", label: "Site", pages: [["site", "/plateforme/site", "Site"]] },
  {
    key: "technique",
    label: "Technique",
    pages: [
      ["developpeurs", "/plateforme/developpeurs", "Développeurs"],
      ["securite", "/plateforme/securite", "Sécurité"],
      ["vitesse", "/plateforme/vitesse", "Vitesse réelle"],
      ["bdd", "/plateforme/base-de-donnees", "Base de données"],
      ["bdd-sources", "/plateforme/base-de-donnees/sources", "Sources"],
      ["bdd-journal", "/plateforme/base-de-donnees/qui-a-fait-quoi", "Qui a fait quoi"],
      ["bdd-cube", "/plateforme/base-de-donnees/cube", "Cube"],
      ["bdd-sante", "/plateforme/base-de-donnees/sante", "Santé"],
    ],
  },
];

/**
 * Onglets de l'espace administrateur ALTAIR, réservé au fondateur (audit admin lot 3, v0.532) : cinq onglets Clients · Groupes
 * · Contenus partagés · Site · Technique (Développeurs et Base de données), puis les pages de l'onglet ouvert. Plus aucune vue du quotidien des restaurants
 * (HACCP, RH, Achats, Marketing de tous les clients, retirées) : pour aider un restaurant, « Se connecter » sur sa fiche.
 */
export function PlatformTabs({ active }: { active: Tab }) {
  const current = GROUPS.find((g) => g.pages.some((p) => p[0] === active));
  const pill = (on: boolean, href: string, label: string, small = false) => (
    <Link
      key={href}
      href={href}
      aria-current={on ? "page" : undefined}
      className={
        on
          ? `rounded-full ${small ? "bg-accent-soft text-accent" : "bg-accent text-white"} px-3.5 py-1.5 text-meta font-semibold`
          : "rounded-full px-3.5 py-1.5 text-meta font-medium text-muted hover:bg-surface-2 hover:text-fg"
      }
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Administration ALTAIR" className="mb-6 space-y-2">
      <div className="flex flex-wrap gap-1">{GROUPS.map((g) => pill(g === current, g.pages[0]![1], g.label))}</div>
      {current && current.pages.length > 1 && (
        <div className="flex flex-wrap gap-1 border-t border-border pt-2" data-platform-subtabs>
          {current.pages.map((p) => pill(p[0] === active, p[1], p[2], true))}
        </div>
      )}
    </nav>
  );
}

export const dateFr = (d: Date | null) => (d ? d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" }) : "—");
export const dateTimeFr = (d: Date | null) =>
  d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : "—";
export const iconButton =
  "inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-fg hover:border-accent hover:text-accent disabled:opacity-50";

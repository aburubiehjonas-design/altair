import Link from "next/link";
import { BASE_ACHATS_ACTIVE } from "@/lib/purchasing/central";

type Tab =
  | "clients"
  | "commandes"
  | "avoirs"
  | "fiches"
  | "inventaires"
  | "site"
  | "achats"
  | "contrats"
  | "equipe"
  | "haccp"
  | "releves"
  | "actions"
  | "plannings"
  | "salaries"
  | "pointages"
  | "marketing"
  | "avis"
  | "groupes"
  | "phototheque"
  | "developpeurs"
  | "bdd"
  | "bdd-sources"
  | "bdd-journal"
  | "bdd-sante"
  | "bdd-cube";
type Group = "clients" | "haccp" | "rh" | "achats" | "marketing" | "site" | "equipe" | "developpeurs" | "bdd";

/** Pages de chaque groupe : [onglet, lien, libellé, réservé au super-administrateur]. */
const GROUPS: { key: Group; label: string; pages: [Tab, string, string, boolean?][] }[] = [
  {
    key: "clients",
    label: "Clients",
    pages: [
      ["clients", "/plateforme", "Clients"],
      ["groupes", "/plateforme/groupes", "Groupes d'établissements", true],
    ],
  },
  {
    key: "haccp",
    label: "HACCP",
    pages: [
      ["haccp", "/plateforme/haccp", "Vue d'ensemble"],
      ["releves", "/plateforme/haccp/releves", "Relevés"],
      ["actions", "/plateforme/haccp/actions", "Actions correctives"],
    ],
  },
  {
    key: "rh",
    label: "RH & Planning",
    pages: [
      ["plannings", "/plateforme/plannings", "Plannings"],
      ["salaries", "/plateforme/salaries", "Salariés"],
      ["pointages", "/plateforme/pointages", "Pointages"],
      ["contrats", "/plateforme/contrats", "Contrats"],
    ],
  },
  {
    key: "achats",
    label: "Achats",
    pages: [
      ["commandes", "/plateforme/commandes", "Commandes"],
      ["avoirs", "/plateforme/avoirs", "Avoirs"],
      ["fiches", "/plateforme/fiches", "Fiches techniques"],
      ["inventaires", "/plateforme/inventaires", "Inventaires"],
      ["phototheque", "/plateforme/phototheque", "Photothèque produits", true],
      ...(BASE_ACHATS_ACTIVE ? [["achats", "/plateforme/achats", "Base Achats"] as [Tab, string, string]] : []),
    ],
  },
  {
    key: "marketing",
    label: "Marketing",
    pages: [
      ["marketing", "/plateforme/marketing", "Vue d'ensemble"],
      ["avis", "/plateforme/marketing/avis", "Avis"],
    ],
  },
  { key: "site", label: "Site", pages: [["site", "/plateforme/site", "Site", true]] },
  { key: "equipe", label: "Équipe", pages: [["equipe", "/plateforme/equipe", "Équipe", true]] },
  {
    key: "developpeurs",
    label: "Développeurs",
    pages: [["developpeurs", "/plateforme/developpeurs", "Développeurs", true]],
  },
  {
    key: "bdd",
    label: "Base de données",
    pages: [
      ["bdd", "/plateforme/base-de-donnees", "Vue d'ensemble", true],
      ["bdd-sources", "/plateforme/base-de-donnees/sources", "Sources", true],
      ["bdd-journal", "/plateforme/base-de-donnees/qui-a-fait-quoi", "Qui a fait quoi", true],
      ["bdd-cube", "/plateforme/base-de-donnees/cube", "Cube", true],
      ["bdd-sante", "/plateforme/base-de-donnees/sante", "Santé", true],
    ],
  },
];

/**
 * Onglets de l'espace administrateur ALTAIR, rangés par module (v0.330) : Clients · HACCP · RH & Planning · Achats · Marketing
 * · Site · Équipe · Développeurs · Base de données, puis les pages du module ouvert. Chaque module montre la totalité des comptes clients, en lecture.
 * Super-administrateur : tous. Membre d'un pôle : Clients (ceux de son module) et les modules de ses pôles ; Site, Équipe, Développeurs, Base de données et
 * Fonds d'affiche restent au super-administrateur. `poles` (prioritaire) ou, pour les pages plus anciennes, `achats`/`rh`.
 */
export function PlatformTabs({
  active,
  admin = true,
  achats = true,
  rh = false,
  poles,
}: {
  active: Tab;
  admin?: boolean;
  achats?: boolean;
  rh?: boolean;
  poles?: readonly string[];
}) {
  const has = (g: Group) => {
    if (admin) return true;
    if (g === "clients") return true;
    if (g === "site" || g === "equipe" || g === "developpeurs" || g === "bdd") return false;
    return poles ? poles.includes(g) : (g === "achats" && achats) || (g === "rh" && rh);
  };
  const groups = GROUPS.filter((g) => has(g.key))
    .map((g) => ({ ...g, pages: g.pages.filter((p) => admin || !p[3]) }))
    .filter((g) => g.pages.length);
  const current = groups.find((g) => g.pages.some((p) => p[0] === active));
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
      <div className="flex flex-wrap gap-1">{groups.map((g) => pill(g === current, g.pages[0]![1], g.label))}</div>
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

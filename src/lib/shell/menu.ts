/**
 * Menu latéral par catégories (cahier des charges V2, § 2) : Pilotage, Finances, Ressources humaines, Exploitation,
 * Commercial, Marketing, Administration. Chaque catégorie se déplie seule ; ses entrées n'apparaissent qu'une fois ouverte.
 *
 * Une entrée est soit un module du registre (`module` : droit d'entrée `MODULE_ENTRY`, statut, page d'information si le
 * module n'est pas commencé), soit une page d'un module (`href` + `permissions`, toutes exigées, ou `anyOf`).
 * Une entrée dont le module n'existe pas (encore) dans le registre n'est jamais proposée : aucun bouton inutilisable.
 * Règle pure : le serveur revérifie toujours le droit sur chaque page.
 */
import { hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { MODULES, visibleModules } from "@/lib/modules/registry";
import { MENU_ALSO, MODULE_ENTRY } from "./navigation";

export interface MenuEntryDef {
  /** Identifiant stable (favoris). */
  id: string;
  label: string;
  icon: string;
  /** Module du registre : lien, droit et statut viennent du registre. */
  module?: string;
  href?: string;
  /** Droits tous exigés (pages hors registre). */
  permissions?: readonly Permission[];
  /** Un seul de ces droits suffit (page ouverte à plusieurs fonctions). */
  anyOf?: readonly Permission[];
  /** Autres chemins qui rendent l'entrée active. */
  also?: readonly string[];
  /** Chemins à ne pas confondre avec l'entrée (page plus précise portée par une autre entrée). */
  except?: readonly string[];
}

export interface MenuCategoryDef { id: string; label: string; icon: string; entries: readonly MenuEntryDef[] }

export const MENU_CATEGORIES: readonly MenuCategoryDef[] = [
  { id: "pilotage", label: "Pilotage", icon: "LayoutDashboard", entries: [
    { id: "accueil", label: "Tableau de bord", icon: "LayoutDashboard", module: "accueil", also: ["/tableau-de-bord"] },
    { id: "flash", label: "Flash", icon: "Zap", module: "flash" },
    { id: "objectifs", label: "Objectifs", icon: "Target", module: "budget", except: ["/finance/previsions", "/finance/simulations"] },
    { id: "statistiques", label: "Statistiques", icon: "BarChart3", module: "ventes", except: ["/ventes/challenges"] },
    { id: "rapports", label: "Rapports", icon: "FileBarChart", module: "rapports" },
    { id: "previsions", label: "Prévisions", icon: "TrendingUp", href: "/finance/previsions", permissions: ["finance.view"], also: ["/finance/simulations"] },
    { id: "alertes", label: "Alertes", icon: "Bell", module: "alertes" },
    { id: "groupe", label: "Groupe", icon: "Network", module: "groupe" },
  ] },
  { id: "finances", label: "Finances", icon: "Landmark", entries: [
    { id: "resultat", label: "Résultat", icon: "LineChart", module: "finance" },
    { id: "benefice", label: "Bénéfice", icon: "TrendingUp", module: "benefice" },
    { id: "banque", label: "Trésorerie et banque", icon: "Landmark", module: "banque", except: ["/banque/pennylane"] },
    { id: "charges", label: "Charges", icon: "Receipt", module: "charges" },
    { id: "comptabilite", label: "Pennylane", icon: "BookOpen", module: "comptabilite" },
    { id: "clotures", label: "Clôtures et bilan", icon: "ClipboardCheck", module: "clotures" },
    { id: "investissements", label: "Investissements", icon: "Briefcase", module: "investissements" },
  ] },
  { id: "rh", label: "Ressources humaines", icon: "Users", entries: [
    { id: "salaries", label: "Salariés", icon: "Users", module: "rh" },
    { id: "planning", label: "Planning", icon: "CalendarRange", module: "planning" },
    { id: "pointeuse", label: "Pointeuse", icon: "Timer", module: "pointeuse", except: ["/pointeuse/paie"] },
    { id: "conges", label: "Congés", icon: "CalendarDays", href: "/equipe/conges", permissions: ["team.view"] },
    { id: "paie", label: "Préparation de la paie", icon: "Receipt", href: "/pointeuse/paie", permissions: ["clock.manage"] },
    { id: "challenges", label: "Challenges", icon: "Star", module: "challenges" },
  ] },
  { id: "exploitation", label: "Exploitation", icon: "ChefHat", entries: [
    { id: "achats", label: "Achats", icon: "PackageSearch", module: "achats" },
    { id: "fournisseurs", label: "Fournisseurs", icon: "Truck", module: "fournisseurs" },
    { id: "stocks", label: "Stocks", icon: "Boxes", module: "stocks", except: ["/stocks/inventaires"] },
    { id: "inventaires", label: "Inventaires", icon: "ClipboardList", href: "/stocks/inventaires", permissions: ["stock.view"] },
    { id: "fiches", label: "Fiches techniques", icon: "ChefHat", module: "menus" },
    { id: "haccp", label: "HACCP", icon: "ShieldCheck", module: "haccp" },
    { id: "maintenance", label: "Maintenance", icon: "Wrench", module: "maintenance" },
    { id: "service", label: "Service du jour", icon: "ListChecks", module: "service" },
    { id: "conformite", label: "Conformité", icon: "FileSignature", module: "conformite" },
  ] },
  { id: "commercial", label: "Commercial", icon: "Briefcase", entries: [
    { id: "groupes", label: "Demandes de groupes", icon: "Briefcase", module: "commercial" },
    { id: "reservations", label: "Réservations", icon: "CalendarCheck", module: "reservations" },
    { id: "salle", label: "Plan de salle", icon: "LayoutGrid", module: "plan-de-salle" },
    { id: "devis", label: "Devis", icon: "FileSignature", module: "devis" },
    { id: "paiements", label: "Suivi des paiements", icon: "HandCoins", href: "/commercial?f=encaissements", permissions: ["quotes.view"] },
    { id: "clientele", label: "Clientèle", icon: "Contact", module: "clientele" },
    { id: "mail", label: "Boîte mail", icon: "Mail", module: "gmail" },
  ] },
  { id: "marketing", label: "Marketing", icon: "Megaphone", entries: [
    { id: "studio", label: "Studio", icon: "Palette", module: "studio" },
    { id: "reseaux", label: "Réseaux sociaux", icon: "Share2", module: "reseaux-sociaux" },
    { id: "avis", label: "Avis clients", icon: "Star", module: "reputation", except: ["/reputation/google"] },
    { id: "google", label: "Google Business Profile", icon: "MapPin", href: "/reputation/google", permissions: ["reviews.view"] },
    { id: "referencement", label: "Référencement", icon: "Search", module: "referencement" },
  ] },
  { id: "administration", label: "Administration", icon: "Settings", entries: [
    { id: "integrations", label: "Intégrations", icon: "Plug", module: "integrations" },
    { id: "tablettes", label: "Tablettes", icon: "Tablet", href: "/tablettes", anyOf: ["clock.manage", "haccp.manage"] },
    { id: "automatisations", label: "Automatisations", icon: "Workflow", module: "automatisations" },
    { id: "configuration", label: "Configuration guidée", icon: "Sparkles", module: "configuration" },
    { id: "permissions", label: "Permissions", icon: "KeyRound", href: "/administration#membres", permissions: ["members.manage"], also: ["/administration/membres"] },
    { id: "securite", label: "Sécurité et journal", icon: "ShieldCheck", href: "/administration/journal", permissions: ["audit.view"] },
    { id: "parametres", label: "Paramètres", icon: "Settings", module: "administration", except: ["/administration/journal", "/administration/membres"] },
    { id: "documents", label: "Documents", icon: "FolderOpen", module: "documents" },
  ] },
];

export interface MenuItem { id: string; label: string; icon: string; href: string; started: boolean; phase: number | null; match: readonly string[]; except: readonly string[] }
export interface MenuCategory { id: string; label: string; icon: string; items: MenuItem[] }

const pathOf = (href: string) => href.split("#")[0]!.split("?")[0]!;

/** Entrée active pour un chemin (une ancre `#…` ou un filtre `?…` ne rend pas active : elle pointe dans une page portée par une autre entrée) : `/` exact, sinon préfixe (hors pages portées par une entrée plus précise). */
export function isActive(item: Pick<MenuItem, "match" | "except">, path: string): boolean {
  if (item.except.some((p) => path === p || path.startsWith(`${p}/`))) return false;
  return item.match.some((m) => (m === "/" ? path === "/" : path === m || path.startsWith(`${m}/`)));
}

/** Menu du compte : catégories et entrées accessibles avec ses droits réels (catégorie vide : absente). */
export function menuFor(ctx: AccessContext, opts: { limited?: boolean; personal?: readonly string[] } = {}): MenuCategory[] {
  const can = (p: Permission) => hasPermission(ctx, p);
  const modules = new Map(visibleModules().map((m) => [m.slug, m]));
  const out: MenuCategory[] = [];
  for (const c of MENU_CATEGORIES) {
    const items: MenuItem[] = [];
    for (const e of c.entries) {
      let item: MenuItem | null = null;
      if (e.module) {
        const m = modules.get(e.module);
        const entry = MODULE_ENTRY[e.module];
        if (!m || !entry || !entry.every(can)) continue;
        const started = m.status !== "not_developed";
        const href = started ? m.href : `/modules/${m.slug}`;
        item = { id: e.id, label: e.label, icon: e.icon, href, started, phase: m.phase,
          match: [pathOf(href), ...(MENU_ALSO[m.slug] ?? []), ...(e.also ?? [])], except: e.except ?? [] };
      } else if (e.href) {
        if (e.permissions && !e.permissions.every(can)) continue;
        if (e.anyOf && !e.anyOf.some(can)) continue;
        if (!e.permissions && !e.anyOf) continue;
        item = { id: e.id, label: e.label, icon: e.icon, href: e.href, started: true, phase: null, match: [...(/[#?]/.test(e.href) ? [] : [pathOf(e.href)]), ...(e.also ?? [])], except: e.except ?? [] };
      }
      // Compte sans tableau de bord : une page déjà présente dans l'espace personnel n'est pas répétée.
      if (item && opts.limited && opts.personal?.includes(item.href)) continue;
      if (item) items.push(item);
    }
    if (items.length) out.push({ id: c.id, label: c.label, icon: c.icon, items });
  }
  return out;
}

/** Modules du registre affichables qu'aucune catégorie ne reprend (un test impose qu'il n'y en ait aucun). */
export function modulesOutsideMenu(): string[] {
  const used = new Set(MENU_CATEGORIES.flatMap((c) => c.entries.map((e) => e.module).filter(Boolean)));
  return visibleModules().filter((m) => m.menu !== false && !used.has(m.slug)).map((m) => m.slug);
}

/** Tous les identifiants d'entrée (favoris valides). */
export const MENU_ENTRY_IDS: ReadonlySet<string> = new Set(MENU_CATEGORIES.flatMap((c) => c.entries.map((e) => e.id)));
export const MAX_FAVORITES = 12;

/** Nettoie une liste de favoris reçue : identifiants connus, sans doublon, au plus `MAX_FAVORITES`. */
export function cleanFavorites(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) if (typeof x === "string" && MENU_ENTRY_IDS.has(x) && !out.includes(x)) out.push(x);
  return out.slice(0, MAX_FAVORITES);
}

/** Pour les tests : modules connus du registre (y compris masqués). */
export const knownModule = (slug: string) => MODULES.some((m) => m.slug === slug);

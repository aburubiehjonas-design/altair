/**
 * Menu, espace personnel et barre d'onglets calculés depuis les droits réels (MET-001, MET-002, UX-004, UX-006).
 * Une entrée n'est proposée que si la page qu'elle ouvre est accessible : plus aucun lien du menu ne mène à
 * « Accès refusé ». Règle pure, sans base : le serveur revérifie toujours le droit sur chaque page.
 */
import { isPlanningOnly } from "@/lib/team/access-parts";
import { hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { suggestedPreset, type PresetCode } from "@/lib/dashboard/layouts";
import { visibleModules } from "@/lib/modules/registry";
import { moduleVisible, pathHidden, type ModuleView } from "@/lib/modules/packs";
import { isCentralPurchasingPath } from "@/lib/purchasing/central";

/**
 * Droit(s) exigé(s) par la page d'entrée de chaque module du menu (le même que son `requirePage`, vérifié par un test).
 * Un module absent de cette table n'est jamais proposé.
 */
export const MODULE_ENTRY: Record<string, readonly Permission[]> = {
  accueil: ["dashboard.view"],
  alertes: ["dashboard.view"],
  groupe: ["dashboard.view"],
  rapports: ["dashboard.view"],
  intelligence: ["ai.use"],
  finance: ["finance.view"],
  "mon-argent": ["finance.view"],
  "charges-fixes": ["finance.view"],
  benefice: ["finance.view"],
  "factures-pennylane": ["finance.view"],
  "a-payer": ["finance.view"],
  "categories-pennylane": ["finance.view"],
  clotures: ["finance.view"],
  "pre-bilan": ["finance.view"],
  "commissions-redevances": ["finance.view"],
  budget: ["finance.view"],
  previsions: ["finance.view"],
  simulations: ["finance.view"],
  abonnements: ["finance.view"],
  "masse-salariale": ["finance.view"],
  charges: ["expenses.view"],
  comptabilite: ["bank.view"],
  banque: ["bank.view"],
  investissements: ["investments.view"],
  ventes: ["sales.view"],
  challenges: ["sales.view", "team.view"],
  achats: ["purchases.view"],
  fournisseurs: ["purchases.view"],
  stocks: ["stock.view"],
  menus: ["recipes.view"],
  rh: ["team.view"],
  "rh-suivi": ["team.view"],
  planning: ["team.view"],
  pointeuse: ["clock.view"],
  haccp: ["haccp.view"],
  service: ["tasks.view"],
  taches: ["tasks.view"],
  maintenance: ["maintenance.view"],
  marketing: ["marketing.view"],
  "mes-fichiers": ["marketing.view"],
  "altair-pdf": ["marketing.view"],
  "marketing-aujourdhui": ["marketing.view"],
  studio: ["marketing.view"],
  "reseaux-sociaux": ["marketing.view"],
  instagram: ["marketing.view"],
  facebook: ["marketing.view"],
  referencement: ["marketing.view"],
  "reservations-google": ["marketing.view", "reservations.view"],
  groupes: ["marketing.view", "reservations.view"],
  whatsapp: ["marketing.view"],
  reputation: ["reviews.view"],
  reservations: ["reservations.view"],
  "plan-de-salle": ["floor.view"],
  clientele: ["customers.view"],
  gmail: ["mail.view"],
  commercial: ["quotes.view"],
  devis: ["quotes.view"],
  documents: ["documents.view"],
  conformite: ["compliance.view"],
  automatisations: ["automations.manage"],
  configuration: ["structure.manage"],
  integrations: ["connect.view"],
  administration: ["structure.view"],
};

/** Pages hors menu rattachées à une entrée du menu (entrée active quand on y est, UX-006). */
export const MENU_ALSO: Record<string, readonly string[]> = {
  finance: ["/finance/masse-salariale", "/finance/commissions"],
  // Finance (v0.445-0.451) : Résultat, Budget et Clôtures hors menu, rangés sous Bénéfice.
  "mon-argent": [
    "/finance/comptable",
    "/finance/benefice",
    "/finance/resultat",
    "/finance/masse-salariale",
    "/finance/commissions",
    "/finance/budget",
    "/finance/previsions",
    "/finance/simulations",
    "/finance/abonnements",
    "/finance/clotures",
    "/finance/pre-bilan",
    "/finance/categories-pennylane",
  ],
  budget: ["/finance/previsions", "/finance/simulations", "/finance/abonnements"],
  clotures: ["/finance/pre-bilan", "/finance/categories-pennylane"],
  haccp: [],
  /** Sous-menu Google du module Marketing (v0.280) : le Référencement n'a plus d'entrée à lui. */
  reputation: ["/referencement"],
  /** Instagram (v0.449) : pages communes des réseaux sociaux (détail d'une publication). */
  instagram: ["/reseaux-sociaux"],
};

/** Entrées de l'espace personnel : `office` = aussi proposée aux comptes de bureau (sinon déjà dans les modules). */
export const PERSONAL_ENTRIES = [
  { href: "/moi", permission: "self.view", office: true, needsEmployee: true },
  { href: "/moi/pointer", permission: "self.view", office: true, needsEmployee: true },
  { href: "/moi/equipe", permission: "self.view", office: false, needsEmployee: false },
  { href: "/service", permission: "tasks.view", office: false, needsEmployee: false },
  { href: "/haccp", permission: "haccp.view", office: false, needsEmployee: false },
  { href: "/taches", permission: "tasks.view", office: false, needsEmployee: false },
  { href: "/maintenance/panne", permission: "maintenance.report", office: false, needsEmployee: false },
  { href: "/moi/profil", permission: "self.view", office: true, needsEmployee: false },
  { href: "/pointeuse/borne", permission: "clock.kiosk", office: false, needsEmployee: false, kioskOnly: true },
  { href: "/profil", permission: null, office: false, needsEmployee: false, kioskOnly: true },
] as const satisfies readonly {
  href: string;
  permission: Permission | null;
  office: boolean;
  needsEmployee: boolean;
  kioskOnly?: boolean;
}[];

/** Onglets du téléphone par fonction (la première trouvée accessible l'emporte, quatre à cinq onglets). */
const TAB_SETS: Record<string, readonly string[]> = {
  direction: ["/", "/alertes", "/finance/resultat", "/groupe", "/rapports"],
  finance: ["/", "/finance/resultat", "/banque", "/alertes", "/rapports"],
  exploitation: ["/", "/reservations", "/service", "/planning", "/haccp"],
  cuisine: ["/", "/stocks", "/stocks/inventaires", "/achats/commandes", "/haccp"],
  rh: ["/equipe", "/planning", "/pointeuse", "/moi/profil"],
  achats: ["/achats/commandes", "/stocks", "/stocks/inventaires", "/fournisseurs"],
  marketing: ["/", "/reputation", "/instagram", "/reservations", "/clients"],
  complet: ["/", "/stocks", "/stocks/inventaires", "/achats/commandes", "/haccp"],
  salarie: ["/moi", "/moi/pointer", "/service", "/moi/profil"],
  kiosque: ["/haccp", "/haccp/releves", "/service", "/maintenance/panne", "/pointeuse/borne"],
};

/** Droit exigé par chaque onglet possible. */
export const TAB_ENTRY: Record<string, Permission | null> = {
  "/": "dashboard.view",
  "/alertes": "dashboard.view",
  "/groupe": "dashboard.view",
  "/rapports": "dashboard.view",
  "/finance/resultat": "finance.view",
  "/banque": "bank.view",
  "/reservations": "reservations.view",
  "/service": "tasks.view",
  "/planning": "team.view",
  "/equipe": "team.view",
  "/pointeuse": "clock.view",
  "/haccp": "haccp.view",
  "/haccp/releves": "haccp.record",
  "/stocks": "stock.view",
  "/stocks/inventaires": "stock.view",
  "/achats/commandes": "purchases.view",
  "/fournisseurs": "purchases.view",
  "/moi": "self.view",
  "/moi/pointer": "self.view",
  "/moi/profil": "self.view",
  "/reputation": "reviews.view",
  "/instagram": "marketing.view",
  "/clients": "customers.view",
  "/maintenance/panne": "maintenance.report",
  "/pointeuse/borne": "clock.kiosk",
};

/** Écrans des packs proposés en onglets quand le pilotage est masqué (complètent les onglets d'une fonction). */
const PACK_TABS = ["/planning", "/pointeuse", "/equipe", "/achats/commandes", "/stocks", "/haccp"];

export interface NavPlan {
  /** Compte sans tableau de bord (espace personnel d'abord). */
  limited: boolean;
  /** Compte « Cuisine » partagé (sans espace salarié) : borne et compte dans le menu. */
  kiosk: boolean;
  personal: string[];
  modules: string[];
  tabs: string[];
  search: boolean;
}

/**
 * `view` : packs de l'organisation et interrupteurs Finance/Pilotage (src/lib/modules/packs.ts). Absent : tout est proposé
 * (règle des droits seule).
 */
export function navigationFor(
  ctx: AccessContext,
  opts: { hasEmployee: boolean; preset?: PresetCode | null; view?: ModuleView | null; centralPurchasing?: boolean },
): NavPlan {
  const view = opts.view ?? null;
  // Fournisseurs, mercuriales, prix : réservés à l'administration ALTAIR (v0.233) ; absent = comportement d'avant.
  const open = (href: string) =>
    (!view || !pathHidden(href, view)) && (opts.centralPurchasing !== false || !isCentralPurchasingPath(href));
  const can = (p: Permission | null) => p === null || hasPermission(ctx, p);
  const limited = !can("dashboard.view");
  // Compte « Cuisine » partagé : sans tableau de bord ni espace salarié, avec la borne. Un compte en lecture seule
  // (profil paie) n'a pas d'espace salarié non plus, sans être une borne.
  const kiosk = limited && !can("self.view") && can("clock.kiosk");
  const noSelf = !can("self.view");
  const personal = PERSONAL_ENTRIES.filter((e) => {
    // « Mon compte » (/profil : mot de passe, double authentification) pour tout compte sans espace salarié.
    if ("kioskOnly" in e && e.kioskOnly)
      return (e.permission === null ? noSelf : kiosk) && can(e.permission) && open(e.href);
    if (noSelf && e.permission === "self.view") return false;
    if (!can(e.permission) || !open(e.href)) return false;
    if (!limited) return e.office && (!e.needsEmployee || opts.hasEmployee);
    return true;
  }).map((e): string => e.href);
  const modules = visibleModules()
    .filter((m) => m.menu !== false)
    .filter((m) => (MODULE_ENTRY[m.slug] ?? null)?.every(can) ?? false)
    .filter((m) => !view || moduleVisible(m.slug, view))
    // L'espace personnel n'est plus affiché dans le menu (05/12/2026) : un module qui y figure (HACCP d'un compte sans tableau
    // de bord, rôles par module v0.251) reste donc dans les modules, sinon il disparaîtrait du menu.
    .map((m) => m.slug);
  const fn = kiosk
    ? "kiosque"
    : limited
      ? can("team.view")
        ? "rh"
        : can("purchases.view")
          ? "achats"
          : noSelf
            ? "kiosque"
            : "salarie"
      : opts.preset && opts.preset !== "perso"
        ? opts.preset
        : ctx.role === "purchasing"
          ? "achats"
          : suggestedPreset(ctx.role);
  // Accueil « / » : centre de commande, ou accueil des modules quand le pilotage est masqué (toujours ouvert).
  const pick = (set: readonly string[]) => set.filter((h) => h in TAB_ENTRY && can(TAB_ENTRY[h]!) && open(h));
  let tabs = pick(TAB_SETS[fn] ?? TAB_SETS.complet!);
  // Fonction sans assez d'onglets accessibles : complétée par les écrans du quotidien accessibles.
  if (tabs.length < 4)
    for (const h of pick([...(TAB_SETS.complet ?? []), ...(TAB_SETS.salarie ?? []), ...(view ? PACK_TABS : [])]))
      if (tabs.length < 5 && !tabs.includes(h)) tabs = [...tabs, h];
  return { limited, kiosk, personal, modules, tabs: tabs.slice(0, 5), search: !limited };
}

/**
 * Page d'arrivée d'un compte (après connexion, logo, changement d'organisation) : le centre de commande s'il est ouvert,
 * sinon l'espace salarié, le HACCP, ou le premier onglet permis ; jamais « Accès refusé ».
 */
export function landingFor(
  ctx: AccessContext,
  opts: { hasEmployee: boolean; view?: ModuleView | null; centralPurchasing?: boolean },
): string {
  const can = (p: Permission) => hasPermission(ctx, p);
  const open = (href: string) => !opts.view || !pathHidden(href, opts.view);
  if (can("dashboard.view")) return "/";
  if (isPlanningOnly(ctx)) return "/mon-planning";
  // Audit rôles RO-02 (21/12) : le rôle complet « Achats » arrivait sur un « Mon espace » vide (aucune fiche salarié) alors
  // que son métier est le module Achats : il arrive sur l'accueil Achats.
  if (ctx.role === "purchasing" && can("purchases.view") && open("/achats/accueil")) return "/achats/accueil";
  // Audit UX v0.625 (A1) : un compte qui gère l'équipe sans tableau de bord (rôle « RH et planning ») arrive sur Équipe,
  // jamais sur un espace salarié vide quand il n'a pas de fiche à son nom.
  if (can("self.view") && !can("team.view") && open("/moi")) return "/moi";
  if (can("haccp.view") && open("/haccp")) return "/haccp";
  const nav = navigationFor(ctx, opts);
  // Module Marketing seul (accès salarié v0.337) : aucun onglet du téléphone, on ouvre « Aujourd'hui » (v0.634).
  return (
    nav.tabs.find((h) => h !== "/") ??
    (can("marketing.view") && open("/marketing-aujourdhui") ? "/marketing-aujourdhui" : null) ??
    nav.personal[0] ??
    "/profil"
  );
}

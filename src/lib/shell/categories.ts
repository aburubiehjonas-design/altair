/**
 * Catégories du menu (design v4, demande du porteur du 05/12/2026) : les catégories sont en haut de l'écran,
 * les pages de la catégorie choisie dans la colonne de gauche. Chaque catégorie a une couleur discrète
 * (jetons `--mod-*` de globals.css) portée par les pictogrammes de ses pages.
 *
 * Règle pure, sans base : la liste des entrées vient de `navigationFor` (droits réels, offres et interrupteurs),
 * cette table ne fait que les ranger. Un module absent de la table rejoint la catégorie de son groupe.
 */
import { MENU_ALSO } from "@/lib/shell/menu-also";
import { MODULES, type ModuleDef } from "@/lib/modules/registry";
import { isCentralPurchasingPath } from "@/lib/purchasing/central";

export const CATEGORY_TONES = [
  "espace",
  "pilotage",
  "finance",
  "haccp",
  "rh",
  "achats",
  "clients",
  "marketing",
  "administratif",
  "reglages",
] as const;
export type CategoryTone = (typeof CATEGORY_TONES)[number];

export interface CategoryDef {
  code: CategoryTone;
  label: string;
  /** Pictogramme lucide (nom) de la catégorie. */
  icon: string;
  /** Modules du registre rangés dans la catégorie, dans l'ordre d'affichage. */
  modules: readonly string[];
}

export const CATEGORIES: readonly CategoryDef[] = [
  { code: "espace", label: "Mon espace", icon: "UserRound", modules: [] },
  {
    code: "pilotage",
    label: "Pilotage",
    icon: "LayoutDashboard",
    modules: ["accueil", "alertes", "groupe", "rapports", "intelligence"],
  },
  { code: "haccp", label: "HACCP", icon: "ShieldCheck", modules: ["haccp", "maintenance", "taches"] },
  {
    code: "rh",
    label: "RH & Planning",
    icon: "CalendarRange",
    modules: ["planning", "rh", "pointeuse", "challenges", "rh-suivi"],
  }, // « RH » tout en bas (porteur, 10/12/2026)
  { code: "achats", label: "Achats", icon: "PackageSearch", modules: ["achats", "fournisseurs", "stocks", "menus"] },
  {
    code: "finance",
    label: "Finance",
    icon: "LineChart",
    modules: [
      "mon-argent",
      "charges-fixes",
      "benefice",
      "factures-pennylane",
      "a-payer",
      "finance",
      "banque",
      "ventes",
      "comptabilite",
      "budget",
      "charges",
      "clotures",
      "investissements",
      "categories-pennylane",
      "pre-bilan",
      "commissions-redevances",
      "previsions",
      "simulations",
      "abonnements",
      "masse-salariale",
    ],
  },
  {
    code: "clients",
    label: "Salle & clients",
    icon: "CalendarCheck",
    modules: ["service", "reservations", "plan-de-salle", "commercial", "devis", "gmail"],
  },
  {
    code: "marketing",
    label: "Marketing",
    icon: "Megaphone",
    modules: [
      "marketing-aujourdhui",
      "mes-fichiers",
      "altair-pdf",
      "reservations-google",
      "groupes",
      "clientele",
      "marketing",
      "studio",
      "reputation",
      "instagram",
      "facebook",
      "whatsapp",
      "xiaohongshu",
      "referencement",
    ],
  },
  { code: "administratif", label: "Administratif", icon: "BriefcaseBusiness", modules: ["administratif"] },
  {
    code: "reglages",
    label: "Réglages",
    icon: "Settings",
    modules: ["documents", "conformite", "automatisations", "configuration", "integrations", "administration"],
  },
];

const GROUP_FALLBACK: Record<ModuleDef["group"], CategoryTone> = {
  Pilotage: "pilotage",
  Finance: "finance",
  Opérations: "achats",
  Équipe: "rh",
  Clients: "clients",
  Croissance: "marketing",
  Système: "reglages",
};

/** Catégorie d'un module du registre. */
export function categoryOfModule(slug: string): CategoryTone {
  const hit = CATEGORIES.find((c) => c.modules.includes(slug));
  if (hit) return hit.code;
  const m = MODULES.find((x) => x.slug === slug);
  return m ? GROUP_FALLBACK[m.group] : "reglages";
}

/** Entrées de l'espace personnel (libellé, pictogramme) ; la liste proposée vient de `navigationFor`. */
export const PERSONAL_DEFS: Record<string, { label: string; icon: string; exact?: boolean }> = {
  "/moi": { label: "Mon planning", icon: "CalendarDays", exact: true },
  "/moi/pointer": { label: "Pointer", icon: "Timer" },
  "/moi/equipe": { label: "L'équipe", icon: "Users" },
  "/haccp": { label: "HACCP", icon: "ShieldCheck" },
  "/maintenance/panne": { label: "Signaler une panne", icon: "Wrench" },
  "/moi/profil": { label: "Mon profil", icon: "UserRound" },
  "/pointeuse/borne": { label: "Pointeuse", icon: "Timer" },
  "/profil": { label: "Mon compte", icon: "UserRound" },
};

/** Entrées jamais rangées dans « Mon espace » : le profil s'ouvre depuis le compte en bas de la colonne (demande du porteur, 05/12/2026). */
export const TOOL_ENTRIES: readonly string[] = ["/idees", "/ialtair", "/moi/profil", "/profil"];

export interface NavEntry {
  href: string;
  label: string;
  icon: string;
  /** Autres chemins qui rendent l'entrée active. */
  also: readonly string[];
  exact?: boolean;
  /** Sous-titre de la colonne (module Achats : Opérations, Achats, Recettes, Paramètres). */
  section?: string;
  /** Module pas encore commencé (statut du registre) : phase affichée discrètement. */
  phase?: number;
  slug?: string;
  /** Pages regroupées sous l'entrée (UX lot 2b : Marketing › Réseaux sociaux…), affichées sous elle quand elle est active. */
  children?: { href: string; label: string; match?: readonly string[]; exact?: boolean }[];
}

export interface NavCategory {
  code: CategoryTone;
  label: string;
  icon: string;
  /** Page ouverte par un clic sur la catégorie (sa première entrée). */
  href: string;
  entries: NavEntry[];
}

/**
 * Catégories proposées à un compte : `personal` et `modules` viennent de `navigationFor` (déjà filtrés par les droits).
 * Une catégorie sans entrée n'est pas affichée.
 */
export function categoriesFor(
  personal: readonly string[],
  modules: readonly string[],
  started: (slug: string) => boolean = () => true,
  opts: {
    centralPurchasing?: boolean;
    platformConsole?: boolean;
    purchasingManage?: boolean;
    /** Droit « Pannes et entretien » (vrai par défaut). */
    maintenance?: boolean;
    reglages?: ReglagesAccess;
  } = {},
): NavCategory[] {
  const bySlug = new Map(MODULES.map((m) => [m.slug, m]));
  const out: NavCategory[] = [];
  // Compte ALTAIR du fondateur (audit admin v0.525, AD-05) : aucune page de restaurant ni de suivi des clients ; seul
  // Réglages reste dans les catégories, l'administration passe par « Admin ALTAIR » sous le logo.
  const platform = !!opts.platformConsole;
  for (const c of CATEGORIES) {
    const entries: NavEntry[] = [];
    // « Mon espace » retiré du menu (demande du porteur, 05/12/2026) : planning et pointage du salarié restent dans les onglets du téléphone.
    if (c.code === "espace") continue;
    if (platform && c.code !== "reglages") {
      continue;
    } else if (c.code === ("espace" as CategoryTone)) {
      for (const href of personal) {
        const d = PERSONAL_DEFS[href];
        if (d && !TOOL_ENTRIES.includes(href))
          entries.push({ href, label: d.label, icon: d.icon, also: [], ...(d.exact ? { exact: true } : {}) });
      }
    } else if (c.code === "achats" && modules.includes("achats")) {
      entries.push(...purchasingEntries(modules, opts.centralPurchasing !== false, opts.purchasingManage !== false));
    } else {
      const slugs = [
        ...c.modules.filter((s) => modules.includes(s)),
        ...modules.filter((s) => !CATEGORIES.some((x) => x.modules.includes(s)) && categoryOfModule(s) === c.code),
      ];
      for (const slug of slugs) {
        const m = bySlug.get(slug);
        if (!m) continue;
        // Audit Réglages RG-09 (lot 2) : Administration devient le vrai menu Réglages, en entrées claires.
        if (slug === "administration" && c.code === "reglages") {
          entries.push(...reglagesEntries(opts.reglages ?? { members: false, journal: false }));
          continue;
        }
        if (slug === "administratif") {
          entries.push(...administratifEntries(opts.maintenance !== false));
          continue;
        }
        entries.push({
          href: m.href,
          label: m.label,
          icon: m.icon,
          also: MENU_ALSO[slug] ?? [],
          slug,
          ...(m.href === "/" ? { exact: true } : {}),
          ...(started(slug) ? {} : { phase: m.phase }),
        });
      }
    }
    const grouped = groupEntries(c.code, entries);
    if (grouped.length)
      out.push({ code: c.code, label: c.label, icon: c.icon, href: grouped[0]!.href, entries: grouped });
  }
  return out;
}

/** Menu Administratif (v0.797, maquette validée le 22/12/2026). */
export function administratifEntries(maintenance = true): NavEntry[] {
  const all: NavEntry[] = [
    { href: "/administratif", label: "Vue d'ensemble", icon: "LayoutDashboard", also: [], exact: true },
    { href: "/administratif/controles", label: "Contrôles", icon: "ShieldCheck", also: [] },
    { href: "/administratif/documents", label: "Documents", icon: "FolderOpen", also: [] },
    { href: "/administratif/affichage", label: "Affichage obligatoire", icon: "ClipboardCheck", also: [] },
    { href: "/administratif/securite", label: "Registre de sécurité", icon: "Flame", also: [] },
    { href: "/administratif/pannes", label: "Pannes et entretien", icon: "Wrench", also: ["/maintenance"] },
    { href: "/administratif/annuaire", label: "Annuaire", icon: "BookUser", also: [] },
    { href: "/administratif/postes", label: "Fiches de poste", icon: "IdCard", also: [] },
    { href: "/administratif/ventes", label: "Étapes de vente", icon: "ListChecks", also: [] },
    { href: "/administratif/objectif", label: "Objectif et analyses", icon: "Target", also: [] },
  ];
  // « Pannes et entretien » a son propre droit : pas de lien vers un refus (audit 360° C07-028).
  return maintenance ? all : all.filter((e) => e.href !== "/administratif/pannes");
}

/** Droits qui ouvrent les entrées du menu Réglages (audit Réglages RG-09, lot 2). */
/** `console` : compte ALTAIR du fondateur (sans restaurant) : ni Mes restaurants, ni Connexions, ni Modules (audit admin AA-10). */
export type ReglagesAccess = { members: boolean; journal: boolean; console?: boolean; billing?: boolean };

/**
 * Menu Réglages (audit Réglages RG-09, lot 2, 17/12/2026 ; v0.569) : Mon compte (et ses notifications), Mes restaurants,
 * Équipe et accès, Connexions, Réglages des modules, Journal et données. Aucune adresse ne change ; la page « Réglages des modules » renvoie vers les
 * réglages de chaque module (les tablettes restent une page par module, choix du porteur en v0.202).
 */
export function reglagesEntries(a: ReglagesAccess): NavEntry[] {
  return [
    // Notifications rangées dans Mon compte (demande du porteur, 18/12/2026) : réglées par chaque utilisateur, pour tous ses restaurants.
    {
      href: "/profil",
      label: "Mon compte",
      icon: "UserRound",
      also: ["/notifications/preferences", "/administration/fermer"],
    },
    ...(a.console ? [] : [{ href: "/administration", label: "Mes restaurants", icon: "Store", also: [] }]),
    ...(a.members ? [{ href: "/administration/membres", label: "Équipe et accès", icon: "Users", also: [] }] : []),
    // Offre payante (21/12/2026) : seulement pour la direction d'un compte concerné.
    ...(a.billing ? [{ href: "/administration/abonnement", label: "Abonnement", icon: "CreditCard", also: [] }] : []),
    // Connexions (18/12/2026) : Google, Facebook et Instagram se relient ici, et plus dans chaque module.
    ...(a.console
      ? []
      : [
          { href: "/administration/connexions", label: "Connexions", icon: "Plug", also: [] },
          { href: "/administration/modules", label: "Modules", icon: "SlidersHorizontal", also: [] },
        ]),
    ...(a.journal
      ? [
          {
            href: "/administration/journal",
            label: "Journal et données",
            icon: "History",
            also: ["/administration/donnees"],
          },
        ]
      : []),
  ];
}

/**
 * Une seule navigation (audit UX lot 2b, UX-01 et UX-07) : 5 à 7 entrées par module. Les pages voisines sont regroupées
 * sous une entrée, qui les montre dessous quand elle est ouverte ; une page déjà rangée dans les onglets d'une autre
 * (Référencement dans Google, Pennylane dans Trésorerie) n'a plus sa propre entrée. Aucune adresse ne change.
 */
const NAV_GROUPS: Partial<
  Record<CategoryTone, readonly { label: string; icon: string; hrefs: readonly string[]; absorb?: boolean }[]>
> = {
  marketing: [
    { label: "Google", icon: "Star", hrefs: ["/reputation", "/referencement"], absorb: true },
    { label: "Clients", icon: "Contact", hrefs: ["/clients", "/marketing"] },
    {
      label: "Réseaux sociaux",
      icon: "Share2",
      hrefs: ["/instagram", "/facebook", "/xiaohongshu", "/whatsapp", "/reseaux-sociaux"],
    },
  ],
  finance: [{ label: "Trésorerie", icon: "Landmark", hrefs: ["/banque", "/banque/pennylane"], absorb: true }],
  achats: [{ label: "Réglages", icon: "Settings", hrefs: ["/achats/reglages", "/achats/appareils"] }],
};

export function groupEntries(code: CategoryTone, entries: readonly NavEntry[]): NavEntry[] {
  let out = [...entries];
  for (const g of NAV_GROUPS[code] ?? []) {
    const members = g.hrefs.map((h) => out.find((e) => e.href === h)).filter((e): e is NavEntry => !!e);
    if (members.length < 2) continue;
    const first = members[0]!;
    const merged: NavEntry = {
      ...first,
      label: g.absorb ? first.label : g.label,
      icon: g.absorb ? first.icon : g.icon,
      also: [...new Set([...first.also, ...members.slice(1).flatMap((m) => [m.href, ...m.also])])],
      ...(g.absorb
        ? {}
        : {
            children: members.map((m) => ({
              href: m.href,
              label: m.label,
              ...(m.also.length ? { match: m.also } : {}),
            })),
          }),
    };
    out = out.flatMap((e) => (e === first ? [merged] : members.includes(e) ? [] : [e]));
  }
  return out;
}

/**
 * Pages du module Achats (v0.244, sur le modèle des écrans envoyés par le porteur) : rangées en Opérations, Achats, Recettes
 * et Paramètres au lieu d'une entrée par module. Inventaires et Déclarations suivent le droit de voir le stock, Recettes celui des fiches.
 */
/** `manage` : false pour un compte en lecture seule (rôle par module « Achats · lecture », v0.251) : ni Commander ni tablettes. */
export function purchasingEntries(modules: readonly string[], central = true, manage = true): NavEntry[] {
  const stock = modules.includes("stocks"),
    recipes = modules.includes("menus");
  const e = (
    section: string,
    href: string,
    label: string,
    icon: string,
    also: readonly string[] = [],
    exact = false,
  ): NavEntry => ({ href, label, icon, also, section, ...(exact ? { exact } : {}) });
  // Restaurants (audit Achats A-01, 14/12/2026) : 17 entrées → 7 gestes du quotidien + 2 réglages. Les autres pages restent
  // ouvertes, en onglets de leur groupe (PURCHASING_GROUPS) : Inventaire, Fournisseurs et prix, Suivi.
  if (!central)
    return [
      e("Achats", "/achats/accueil", "Accueil", "LayoutGrid", [], true),
      ...(manage
        ? [e("Achats", "/achats/catalogue", "Commander", "ShoppingCart", ["/achats/commandes/nouvelle"])]
        : []),
      e("Achats", "/achats/receptions", "Réceptions", "Truck"),
      ...(stock
        ? [
            e("Achats", "/stocks/inventaires", "Inventaire", "ClipboardCheck", [
              "/stocks/pertes",
              "/stocks/ratio-matiere",
              "/stocks/ecarts",
              "/stocks/dates-limites",
            ]),
          ]
        : []),
      ...(recipes ? [e("Achats", "/menus", "Fiches techniques", "ChefHat")] : []),
      e("Achats", "/fournisseurs", "Fournisseurs et prix", "Store", [
        "/achats/mercuriales",
        "/achats/prix",
        "/achats/comparatif",
        "/stocks/produits",
      ]),
      e("Achats", "/achats/tableau-de-bord", "Suivi", "LayoutDashboard", [
        "/achats/commandes",
        "/achats/commandes-groupees",
        "/achats/controle",
        "/achats/avoirs",
        "/achats/prix/hausses",
        "/achats/etablissements",
        "/achats/budgets",
      ]),
      ...(manage ? [e("Paramètres", "/achats/appareils", "Tablettes et téléphones", "Smartphone")] : []),
      e("Paramètres", "/achats/reglages", "Réglages", "Settings"),
    ];
  return [
    ...(manage ? [e("Opérations", "/achats/catalogue", "Commander", "ShoppingCart")] : []),
    e("Opérations", "/achats/receptions", "Réceptions", "Truck"),
    ...(stock
      ? [
          e("Opérations", "/stocks/inventaires", "Inventaires", "ClipboardCheck"),
          e("Opérations", "/stocks/pertes", "Déclarations", "Trash2"),
          e("Opérations", "/stocks/ratio-matiere", "Ratio matière", "LineChart", ["/stocks/ecarts"]),
        ]
      : []),
    // Tableau de bord des achats (lot Achats 1, v0.407) : semaine, mois, N-1, fournisseurs, familles, top 10.
    e("Achats", "/achats/tableau-de-bord", "Tableau de bord", "LayoutDashboard", ["/achats/budgets"]),
    e("Achats", "/achats/commandes", "Commandes", "Receipt", ["/achats/commandes-groupees"]),
    // Contrôle commande ↔ bon de livraison ↔ facture Pennylane (lot Achats 3, v0.392).
    e("Achats", "/achats/controle", "Contrôle des commandes", "ShieldCheck"),
    // Restaurants (v0.235) : les demandes d'avoir ont leur entrée, puisque « Factures et avoirs » est réservé à l'administration.
    ...(central ? [] : [e("Achats", "/achats/avoirs", "Demandes d'avoir", "FileMinus")]),
    e("Achats", "/achats/mercuriales", "Mercuriales", "FileBarChart", ["/achats/prix"]),
    e("Achats", "/achats/prix/hausses", "Hausses de prix", "TrendingUp"),
    // Lot 6 (13/12/2026) : établissements classés par ratio matière, pertes et écarts de stock ; résumé du lundi par e-mail.
    e("Achats", "/achats/etablissements", "Comparer les établissements", "LineChart"),
    e("Achats", "/fournisseurs", "Fournisseurs", "Store"),
    ...(recipes ? [e("Fiches techniques", "/menus", "Fiches techniques", "ChefHat")] : []),
    ...(central ? [e("Paramètres", "/achats/accueil", "Accueil du module", "LayoutGrid")] : []),
    ...(stock ? [e("Paramètres", "/stocks", "Produits et stock", "Boxes")] : []),
    e("Paramètres", "/achats/comparatif", "Meilleur prix", "Percent"),
    e("Paramètres", "/achats", "Factures et avoirs", "FolderOpen", ["/achats/factures", "/achats/avoirs"], true),
    ...(manage ? [e("Paramètres", "/achats/appareils", "Tablettes et téléphones", "Smartphone")] : []),
    e("Paramètres", "/achats/reglages", "Réglages", "Settings"),
  ].filter((x) => central || !isCentralPurchasingPath(x.href));
}

/** Longueur du chemin d'entrée qui correspond à la page (0 : aucune). */
function matchLength(path: string, e: NavEntry): number {
  // Adresse exacte : ses sous-pages ne comptent pas, mais ses pages liées (`also`) oui (« Factures et avoirs », C03-031).
  if (e.exact && path === e.href) return e.href.length + 1;
  let best = !e.exact && (path === e.href || path.startsWith(`${e.href}/`)) ? e.href.length : 0;
  for (const a of e.also) if (path === a || path.startsWith(`${a}/`)) best = Math.max(best, a.length);
  return best;
}

/**
 * Entrée active et catégorie de la page : la correspondance la plus longue l'emporte (« /haccp » de l'espace personnel
 * cède devant le module HACCP quand les deux existent). Aucune correspondance : null (pages de compte, recherche…).
 */
export function activeEntry(
  path: string,
  cats: readonly NavCategory[],
): { category: CategoryTone; href: string } | null {
  let best: { category: CategoryTone; href: string; len: number } | null = null;
  for (const c of cats)
    for (const e of c.entries) {
      const len = matchLength(path, e);
      // À longueur égale, une catégorie métier passe avant « Mon espace ».
      if (
        len > 0 &&
        (!best || len > best.len || (len === best.len && best.category === "espace" && c.code !== "espace"))
      )
        best = { category: c.code, href: e.href, len };
    }
  return best ? { category: best.category, href: best.href } : null;
}

/**
 * Pages du compte sans entrée de menu (Mon compte, préférences de notification) : rangées dans Réglages (audit Réglages
 * RG-05, 16/12/2026) au lieu de la première catégorie (la colonne de gauche montrait HACCP).
 */
const ACCOUNT_PAGES = ["/profil", "/notifications/preferences"];
export function categoryOfPath(path: string, cats: readonly NavCategory[]): CategoryTone | null {
  const hit = activeEntry(path, cats)?.category ?? null;
  if (hit) return hit;
  return ACCOUNT_PAGES.some((p) => path === p || path.startsWith(`${p}/`)) && cats.some((c) => c.code === "reglages")
    ? "reglages"
    : null;
}

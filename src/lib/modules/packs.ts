/**
 * Offres par module (v0.194) : à l'inscription, un restaurant choisit un ou plusieurs packs
 * (HACCP, RH & Planning, Achats, Marketing, Finance depuis la v0.445), chacun avec ses écrans et son tableau de bord. Seuls les packs choisis
 * apparaissent (menu, onglets, page d'accueil) et leurs pages s'ouvrent.
 *
 * Interrupteurs d'affichage : le côté Finance et Pilotage (résultat, bénéfice, trésorerie, charges, Pennylane,
 * clôtures, centre de commande, rapports…) est MASQUÉ pour l'instant à la demande du porteur (2026-12-05), sans
 * rien supprimer : les pages, les calculs et les données restent en place. Pour le réactiver, passer
 * `SIDES["finance-pilotage"]` à `true` (idem pour `autres-modules`). Règles pures, sans base.
 */
import type { Permission } from "@/lib/auth/permissions";
import { MODULES, type ModuleDef } from "./registry";
import { pathRemoved } from "./removed";

export const PACK_CODES = ["haccp", "rh", "achats", "marketing", "finance"] as const;
export type PackCode = (typeof PACK_CODES)[number];

export interface PackDef {
  code: PackCode;
  label: string;
  /** Phrase courte montrée à l'inscription et sur l'accueil. */
  pitch: string;
  /** Logiciels habituellement remplacés (affichage seulement, aucun nom de marque dans l'interface). */
  replaces: string;
  /** Tableau de bord du pack (page d'entrée). */
  dashboard: string;
  /** Modules du registre qui appartiennent au pack. */
  modules: readonly string[];
  /** Raccourcis montrés sur l'accueil (chemin, libellé). */
  shortcuts: readonly { href: string; label: string; permission: Permission }[];
}

export const PACKS: readonly PackDef[] = [
  {
    code: "haccp",
    label: "HACCP",
    dashboard: "/haccp",
    pitch:
      "Relevés de température, réceptions, nettoyage, traçabilité et étiquettes sur tablette ou téléphone ; dossier HACCP prêt pour un contrôle.",
    replaces: "Application HACCP sur tablette, registres papier",
    modules: ["haccp"],
    shortcuts: [
      { href: "/haccp", label: "Tableau de bord HACCP", permission: "haccp.view" },
      { href: "/haccp/releves", label: "Relevés de température", permission: "haccp.record" },
      { href: "/haccp/historique", label: "Historique", permission: "haccp.view" },
    ],
  },
  {
    code: "rh",
    label: "RH & Planning",
    dashboard: "/planning",
    pitch:
      "Planning de l'équipe, pointeuse avec signature (photo au choix), émargement, contrats, congés et documents RH.",
    replaces: "Logiciel de planning et de pointage",
    modules: ["rh", "rh-suivi", "planning", "pointeuse"],
    shortcuts: [
      { href: "/planning", label: "Planning", permission: "team.view" },
      { href: "/pointeuse", label: "Pointeuse", permission: "clock.view" },
      { href: "/equipe", label: "Équipe", permission: "team.view" },
      { href: "/equipe/conges", label: "Congés", permission: "team.view" },
      { href: "/rh", label: "RH", permission: "team.view" },
    ],
  },
  {
    code: "achats",
    label: "Achats",
    dashboard: "/achats",
    pitch:
      "Commandes fournisseurs, réceptions, factures et avoirs, stocks et inventaires, fiches techniques et coût matière.",
    replaces: "Logiciel de commandes, de stocks et de fiches techniques",
    modules: ["achats", "fournisseurs", "stocks", "menus"],
    shortcuts: [
      { href: "/achats", label: "Tableau de bord Achats", permission: "purchases.view" },
      { href: "/achats/commandes", label: "Commandes", permission: "purchases.view" },
      { href: "/stocks", label: "Stocks", permission: "stock.view" },
      { href: "/stocks/inventaires", label: "Inventaires", permission: "stock.view" },
      { href: "/menus", label: "Fiches techniques", permission: "recipes.view" },
    ],
  },
  {
    // Marketing (v0.266, demande du porteur du 08/12/2026). Ma carte, Affichage et le Calendrier marketing retirés en v0.523
    // (demande du porteur : ALTAIR ne remplace pas un logiciel de création) ; « Mes fichiers » range les menus et affiches finis.
    code: "marketing",
    label: "Marketing",
    dashboard: "/marketing-aujourdhui",
    pitch:
      "Vos menus et affiches rangés pour les réimprimer, vos avis Google avec réponses automatiques, vos actualités Google, le bouton Réserver de votre fiche Google, votre newsletter et WhatsApp.",
    replaces: "Outil d'avis et de référencement, dossiers de fichiers éparpillés",
    // Google (v0.280) : avis, réponses, actualités et connexion (module « reputation », libellé « Google ») ; le référencement
    // s'ouvre depuis le sous-menu Google (pas d'entrée à part dans le menu).
    // Réservations Google, Clients, Newsletter et WhatsApp (v0.447) ; Instagram et Facebook (v0.449) sous Google, les pages communes des réseaux (/reseaux-sociaux : détail, image) suivent le pack.
    modules: [
      "marketing-aujourdhui",
      "mes-fichiers",
      "altair-pdf",
      "reputation",
      "instagram",
      "facebook",
      "referencement",
      "reservations-google",
      "groupes",
      "clientele",
      "marketing",
      "whatsapp",
      "xiaohongshu",
    ],
    shortcuts: [
      { href: "/marketing-aujourdhui", label: "Aujourd'hui", permission: "marketing.view" },
      { href: "/mes-fichiers", label: "Mes fichiers", permission: "marketing.view" },
      { href: "/reputation", label: "Avis Google", permission: "reviews.view" },
    ],
  },
  {
    // Finance avec Pennylane (v0.445, demande du porteur du 14/12/2026) : Pennylane seule source comptable et bancaire,
    // tout relié aux commandes, bons de livraison et factures. Le Pilotage (centre de commande, rapports, groupe) reste masqué.
    code: "finance",
    label: "Finance",
    dashboard: "/finance",
    pitch:
      "Vos factures Pennylane reliées à vos commandes, ce qu'il faut payer, votre trésorerie et votre bénéfice, sans rien saisir.",
    replaces: "Tableurs de gestion, contrôle des factures à la main",
    modules: [
      "finance",
      "mon-argent",
      "charges-fixes",
      "benefice",
      "factures-pennylane",
      "a-payer",
      "budget",
      "charges",
      "ventes",
      "banque",
      "comptabilite",
      "clotures",
      "categories-pennylane",
      "pre-bilan",
      "commissions-redevances",
      "previsions",
      "simulations",
      "abonnements",
      "masse-salariale",
    ],
    shortcuts: [
      { href: "/finance/mon-argent", label: "Mon argent", permission: "finance.view" },
      { href: "/finance/factures", label: "Factures", permission: "finance.view" },
      { href: "/banque", label: "Trésorerie", permission: "bank.view" },
      { href: "/banque/pennylane", label: "Pennylane", permission: "bank.view" },
    ],
  },
];

/**
 * Modules communs à toute offre : l'Administration (indispensable au compte) et, depuis la v0.797, le module
 * Administratif (documents, dossiers de contrôle, affichage obligatoire), utile quel que soit le pack. Depuis le 05/12/2026 un compte ne
 * voit que ses modules (demande du porteur) ; documents, conformité, automatisations, intégrations et configuration
 * guidée passent sous l'interrupteur `outils-secondaires`.
 */
export const CORE_MODULES: readonly string[] = ["administration", "administratif"];

/** Les « côtés » d'ALTAIR qui peuvent être masqués d'un seul geste. */
export type Side = "finance-pilotage" | "autres-modules" | "outils-secondaires";

/**
 * Modules masqués à la demande du porteur (05/12/2026), quel que soit le pack ou le socle : Automatisations,
 * Conformité, Documents, Maintenance, Intégrations, Configuration guidée. Un compte ne voit que ses modules et l'Administration. Interrupteur `SIDES["outils-secondaires"]`. Rien n'est supprimé.
 */
export const SECONDARY_MODULES: readonly string[] = ["integrations"];

/**
 * INTERRUPTEURS. `false` = masqué partout (menu, onglets, accueil, pages redirigées), rien n'est supprimé.
 * - finance-pilotage : groupes « Pilotage » et « Finance » du registre (accueil chiffré, alertes, rapports, groupe,
 *   résultat, bénéfice, budget, charges, banque, Pennylane, ventes, clôtures, investissements…).
 * - autres-modules : modules hors packs (réservations, clientèle, marketing, réputation, service du jour, challenges…).
 * - outils-secondaires : Intégrations (`SECONDARY_MODULES`) et le signalement de panne (gardé, masqué).
 * La variable d'environnement ALTAIR_SIDES_VISIBLE (« finance-pilotage,autres-modules ») les affiche sans changer le code :
 * utilisée par le parcours de bout en bout de la CI, qui vérifie aussi les pages masquées.
 */
const FORCED = (typeof process !== "undefined" ? (process.env.ALTAIR_SIDES_VISIBLE ?? "") : "")
  .split(",")
  .map((x) => x.trim());
export const SIDES: Record<Side, boolean> = {
  "finance-pilotage": false || FORCED.includes("finance-pilotage"),
  "autres-modules": false || FORCED.includes("autres-modules"),
  "outils-secondaires": false || FORCED.includes("outils-secondaires"),
};

export const PACK_LABEL: Record<PackCode, string> = Object.fromEntries(PACKS.map((p) => [p.code, p.label])) as Record<
  PackCode,
  string
>;

export const isPackCode = (v: unknown): v is PackCode =>
  typeof v === "string" && (PACK_CODES as readonly string[]).includes(v);

/** Packs d'une organisation : valeurs inconnues ignorées ; liste vide ou absente = tous les packs (comptes d'avant v0.194). */
export function normalizePacks(v: unknown): PackCode[] {
  const list = Array.isArray(v) ? PACK_CODES.filter((c) => v.includes(c)) : [];
  return list.length ? list : [...PACK_CODES];
}

/** Ce qu'une organisation voit : ses packs et l'état des interrupteurs. */
export interface ModuleView {
  packs: readonly PackCode[];
  sides: Readonly<Record<Side, boolean>>;
}

export const viewFor = (packs: unknown, sides: Readonly<Record<Side, boolean>> = SIDES): ModuleView => ({
  packs: normalizePacks(packs),
  sides,
});
/** Vue de l'organisation ouverte. */
export const viewOf = (org: { modulePacks: unknown }): ModuleView => viewFor(org.modulePacks, SIDES);

/** Pack d'un module (null : hors packs). */
export const packOf = (slug: string): PackCode | null => PACKS.find((p) => p.modules.includes(slug))?.code ?? null;

/** Côté d'un module qui n'est ni dans un pack ni dans le socle. */
function sideOf(m: Pick<ModuleDef, "slug" | "group">): Side | null {
  if (SECONDARY_MODULES.includes(m.slug)) return "outils-secondaires";
  if (CORE_MODULES.includes(m.slug) || packOf(m.slug)) return null;
  return m.group === "Finance" || m.group === "Pilotage" ? "finance-pilotage" : "autres-modules";
}

/** Le module est-il proposé à cette organisation ? */
export function moduleVisible(slug: string, view: ModuleView): boolean {
  const m = MODULES.find((x) => x.slug === slug);
  if (!m) return false;
  if (SECONDARY_MODULES.includes(slug) && !view.sides["outils-secondaires"]) return false;
  const pack = packOf(slug);
  if (pack) return view.packs.includes(pack);
  const side = sideOf(m);
  return side === null || view.sides[side];
}

/**
 * Le module est-il proposé à au moins une organisation (tous packs ouverts) ? false = masqué pour tout le monde par un
 * interrupteur (`SIDES`) : ses tâches automatiques sont alors suspendues (TECH-006, audit du 13/12/2026).
 */
export const moduleOfferedAnywhere = (slug: string, sides: Readonly<Record<Side, boolean>> = SIDES): boolean =>
  moduleVisible(slug, viewFor(PACK_CODES, sides));

/** Onglets « développement de l'équipe » masqués avec les outils secondaires (demande du porteur, 05/12/2026). */
export const TEAM_DEVELOPMENT_PATHS: readonly string[] = [
  "/equipe/recrutement",
  "/equipe/integration",
  "/equipe/formations",
  "/equipe/entretiens",
  "/equipe/competences",
];

/**
 * Chemins hors du registre rattachés à un pack ou à un côté (pages personnelles, sous-pages d'un autre module).
 * Le plus long préfixe trouvé l'emporte sur les chemins des modules, et à longueur égale aussi (MKT-02, v0.541).
 */
const EXTRA_OWNERS: readonly { prefix: string; owner: PackCode | Side }[] = [
  // Logo de la charte du Studio : repris par la carte d'avis et les images des réseaux sociaux.
  { prefix: "/studio/logo", owner: "marketing" },
  // Compte Google relié (gérer, déconnecter) : ouvert avec le sous-menu Google du module Marketing (v0.280).
  { prefix: "/connect/google_account", owner: "marketing" },
  // Réseaux sociaux (v0.449) : détail d'une publication et image, ouverts depuis Instagram et Facebook.
  { prefix: "/reseaux-sociaux", owner: "marketing" },
  { prefix: "/moi/pointer", owner: "rh" },
  { prefix: "/moi/equipe", owner: "rh" },
  { prefix: "/finance", owner: "finance" },
  { prefix: "/moi", owner: "rh" },
  { prefix: "/maintenance", owner: "outils-secondaires" },
  { prefix: "/studio/photo", owner: "marketing" },
  { prefix: "/conformite/rgpd/export", owner: "rh" },
  // Développement de l'équipe masqué à la demande du porteur (05/12/2026) : recrutement, intégration des nouveaux,
  // formations, entretiens et compétences. Données gardées ; réactivable avec le côté « outils-secondaires ».
  ...TEAM_DEVELOPMENT_PATHS.map((prefix) => ({ prefix, owner: "outils-secondaires" as const })),
  // Ventes ↔ fiches ouvert avec les fiches techniques du pack Achats (audit « chiffres complets », 20/12/2026) : sans ces
  // liaisons, ni marge par plat, ni stock théorique, ni ratio matière par plat.
  { prefix: "/menus/correspondances", owner: "achats" },
  // Pertes, produits, dates limites (appli HACCP, tour 29) : seul Inventaires est au registre, le reste du stock restait ouvert
  // sans le module Achats, avec des onglets qui ramenaient à l'accueil.
  { prefix: "/stocks", owner: "achats" },
];
/** Chemins jamais masqués (compte, idées, nouveautés, recherche, tablettes, accueil des modules). */
const ALWAYS_OPEN = [
  "/mon-planning",
  "/profil",
  "/moi/profil",
  "/nouveautes",
  "/notifications",
  "/idees",
  "/ialtair",
  "/aide",
  "/modules",
  "/recherche",
  "/tablettes",
  // Boîte Gmail d'envoi (tour 29) : proposée à toutes les offres dans Administration › Connexions.
  "/equipe/emails",
  "/acces-refuse",
  "/fichiers",
  "/media",
  // Pannes : suivies dans Administratif › Pannes et entretien depuis l'audit 360° (chantier 06), pour toutes les offres.
  "/maintenance/panne",
  "/maintenance/pannes",
  "/maintenance/photo",
  "/maintenance/document",
];

/**
 * Caisse Cashpad pour tous les packs qui lisent les ventes (audit « chiffres complets », 20/12/2026) : le planning (masse
 * salariale en % du CA), les achats (ratio matière, stock théorique, marge par plat) et la Finance. Avant, la caisse ne se
 * reliait qu'avec le pack Finance : un restaurant RH + Achats n'avait aucune vente.
 */
export const CASHPAD_PATH = "/ventes/caisse";
export const SALES_READING_PACKS: readonly PackCode[] = ["rh", "achats", "finance"];
export const cashpadOffered = (view: ModuleView): boolean => view.packs.some((p) => SALES_READING_PACKS.includes(p));

const under = (path: string, prefix: string) =>
  path === prefix || path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);

/**
 * Le chemin demandé est-il masqué pour cette organisation ? « / » ne l'est jamais (accueil des modules quand le
 * pilotage est masqué). Les pages hors registre (console /plateforme, profil…) ne sont jamais masquées.
 */
export function pathHidden(path: string, view: ModuleView): boolean {
  if (!path || path === "/") return false;
  if (ALWAYS_OPEN.some((p) => under(path, p))) return false;
  if (pathRemoved(path)) return true; // module retiré du code (v0.747)
  if (under(path, CASHPAD_PATH)) return !cashpadOffered(view);
  let best: { len: number; visible: boolean } | null = null;
  for (const m of MODULES) {
    if (m.href === "/" || !under(path, m.href)) continue;
    if (!best || m.href.length > best.len) best = { len: m.href.length, visible: moduleVisible(m.slug, view) };
  }
  for (const e of EXTRA_OWNERS) {
    if (!under(path, e.prefix) || (best && e.prefix.length < best.len)) continue;
    const visible = isPackCode(e.owner) ? view.packs.includes(e.owner) : view.sides[e.owner];
    best = { len: e.prefix.length, visible };
  }
  return best ? !best.visible : false;
}

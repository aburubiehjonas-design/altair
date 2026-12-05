/**
 * Centre de commande par fonction et personnalisable (v0.161) : règles pures.
 * Chaque membre choisit une fonction de départ (Direction, Finance, Exploitation…) puis affiche, masque et ordonne les blocs.
 * Un bloc n'apparaît que si le rôle a le droit de son module (le choix ne donne jamais accès à une donnée interdite).
 */
import type { Permission, Role } from "@/lib/auth/permissions";

export const DASHBOARD_BLOCKS = [
  { key: "activite", label: "Activité : chiffre d'affaires, couverts, ticket moyen", size: "large", permission: "finance.view" },
  { key: "rentabilite", label: "Rentabilité : résultat, marges, food cost, masse salariale", size: "large", permission: "finance.view" },
  { key: "courbe", label: "Courbe du chiffre d'affaires par jour", size: "large", permission: "finance.view" },
  { key: "alertes", label: "Alertes", size: "tile", permission: "dashboard.view" },
  { key: "jour", label: "Aujourd'hui : présents, livraisons, tâches", size: "tile", permission: "dashboard.view" },
  { key: "budget", label: "Mois en cours : CA cumulé et objectif cumulé", size: "tile", permission: "finance.view" },
  { key: "banque", label: "Solde bancaire", size: "tile", permission: "bank.view" },
  { key: "factures", label: "Factures fournisseurs à payer", size: "tile", permission: "bank.view" },
  { key: "reservations", label: "Réservations du jour", size: "tile", permission: "reservations.view" },
  { key: "reseaux", label: "Réseaux sociaux", size: "tile", permission: "marketing.view" },
  { key: "avis", label: "Avis clients", size: "tile", permission: "reviews.view" },
  { key: "equipe", label: "Équipe : recrutement, intégration, formations, entretiens", size: "tile", permission: "team.view" },
  // Widgets du jour (V2 § 2, v0.188).
  { key: "ventes_jour", label: "Ventes du jour : CA TTC et HT, objectif, écart, N-1, couverts, ticket et couvert moyens", size: "tile", permission: "finance.view", defaultSize: "m" },
  { key: "masse_salariale", label: "Masse salariale : réelle, prévue, objectif", size: "tile", permission: "finance.view", defaultSize: "m" },
  { key: "groupes", label: "Groupes attendus aujourd'hui", size: "tile", permission: "quotes.view" },
  { key: "commandes", label: "Commandes fournisseurs en attente", size: "tile", permission: "purchases.view" },
  { key: "haccp", label: "HACCP du jour", size: "tile", permission: "haccp.view" },
  { key: "maintenance", label: "Maintenance urgente", size: "tile", permission: "maintenance.view" },
  { key: "acomptes", label: "Devis : acomptes non reçus", size: "tile", permission: "quotes.view" },
  { key: "meteo", label: "Météo (dernier relevé Météo-France, Paris)", size: "tile", permission: "dashboard.view" },
] as const satisfies readonly { key: string; label: string; size: "large" | "tile"; permission: Permission; defaultSize?: WidgetSize }[];
export type BlockKey = (typeof DASHBOARD_BLOCKS)[number]["key"];

/** Largeur d'un widget : petit (1 colonne), moyen (2 colonnes), large (toute la ligne). */
export const WIDGET_SIZES = [{ code: "s", label: "Petit" }, { code: "m", label: "Moyen" }, { code: "l", label: "Large" }] as const;
export type WidgetSize = (typeof WIDGET_SIZES)[number]["code"];
export const isWidgetSize = (v: unknown): v is WidgetSize => v === "s" || v === "m" || v === "l";
/** Taille par défaut : grands blocs sur toute la ligne, sinon celle du widget, sinon petit. */
export function defaultSize(k: BlockKey): WidgetSize {
  const d = DASHBOARD_BLOCKS.find((b) => b.key === k)!;
  return d.size === "large" ? "l" : "defaultSize" in d ? d.defaultSize : "s";
}
/** Tailles proposées : un grand bloc (plusieurs chiffres) n'est jamais réduit à une colonne. */
export const sizesFor = (k: BlockKey): WidgetSize[] => (blockDef(k).size === "large" ? ["m", "l"] : ["s", "m", "l"]);
/** Classes de la grille (1 colonne sur téléphone, 2 sur tablette, 4 sur ordinateur). */
export const SIZE_CLASS: Record<WidgetSize, string> = { s: "", m: "sm:col-span-2", l: "sm:col-span-2 xl:col-span-4" };
export const isBlockKey = (v: unknown): v is BlockKey => DASHBOARD_BLOCKS.some((b) => b.key === v);
export const blockDef = (k: BlockKey) => DASHBOARD_BLOCKS.find((b) => b.key === k)!;

export const DASHBOARD_PRESETS = [
  { code: "complet", label: "Complet", hint: "Tous les widgets (affichage par défaut)", blocks: ["ventes_jour", "budget", "masse_salariale", "alertes", "jour", "reservations", "groupes", "commandes", "haccp", "maintenance", "acomptes", "meteo", "banque", "factures", "reseaux", "avis", "equipe", "activite", "rentabilite", "courbe"] },
  { code: "direction", label: "Direction", hint: "Ventes du jour, mois, masse salariale, alertes, trésorerie, résultat, équipe, avis", blocks: ["ventes_jour", "budget", "alertes", "jour", "masse_salariale", "reservations", "groupes", "maintenance", "acomptes", "banque", "factures", "rentabilite", "activite", "equipe", "avis", "courbe"] },
  { code: "finance", label: "Finance et comptabilité", hint: "Ventes du jour, mois, masse salariale, résultat, trésorerie, factures, acomptes", blocks: ["ventes_jour", "budget", "masse_salariale", "rentabilite", "banque", "factures", "acomptes", "courbe", "alertes"] },
  { code: "exploitation", label: "Exploitation (salle)", hint: "Ventes du jour, réservations, groupes, HACCP, maintenance, météo, alertes", blocks: ["ventes_jour", "reservations", "groupes", "jour", "haccp", "maintenance", "meteo", "alertes", "activite", "avis", "equipe", "reseaux"] },
  { code: "cuisine", label: "Cuisine", hint: "HACCP, commandes, activité, réservations, groupes, maintenance, alertes", blocks: ["haccp", "commandes", "jour", "reservations", "groupes", "maintenance", "alertes", "equipe", "rentabilite"] },
  { code: "rh", label: "Ressources humaines", hint: "Équipe, activité, masse salariale, alertes", blocks: ["equipe", "jour", "masse_salariale", "alertes", "activite"] },
  { code: "marketing", label: "Marketing et clients", hint: "Avis, réseaux sociaux, réservations, activité", blocks: ["avis", "reseaux", "reservations", "activite"] },
] as const satisfies readonly { code: string; label: string; hint: string; blocks: readonly BlockKey[] }[];
export type PresetCode = (typeof DASHBOARD_PRESETS)[number]["code"] | "perso";
export const isPreset = (v: unknown): v is Exclude<PresetCode, "perso"> => DASHBOARD_PRESETS.some((p) => p.code === v);
export const presetLabel = (c: string) => (c === "perso" ? "Personnalisé" : DASHBOARD_PRESETS.find((p) => p.code === c)?.label ?? c);

/** Fonction proposée selon le rôle : appliquée par défaut tant que la personne n'a rien choisi (UX-003). */
export function suggestedPreset(role: Role): Exclude<PresetCode, "perso"> {
  switch (role) {
    case "owner": case "admin": case "director": return "direction";
    case "accountant": case "controller": return "finance";
    case "manager": return "exploitation";
    case "chef": return "cuisine";
    case "rh": return "rh";
    default: return "complet";
  }
}

export type LayoutBlock = { key: BlockKey; visible: boolean; size: WidgetSize };

/** Blocs d'une fonction : ceux de la fonction d'abord (affichés), puis les autres (masqués), pour pouvoir les ajouter. */
export function presetBlocks(code: Exclude<PresetCode, "perso">): LayoutBlock[] {
  const p = DASHBOARD_PRESETS.find((x) => x.code === code)!;
  const shown: readonly BlockKey[] = p.blocks;
  return [...shown.map((key) => ({ key, visible: true, size: defaultSize(key) })), ...DASHBOARD_BLOCKS.filter((b) => !shown.includes(b.key)).map((b) => ({ key: b.key, visible: false, size: defaultSize(b.key) }))];
}

/**
 * Disposition effective : celle enregistrée (blocs inconnus retirés, doublons ignorés), complétée par les blocs ajoutés
 * depuis dans ALTAIR (affichés si la fonction choisie les contient, masqués sinon). Sans enregistrement : la fonction
 * proposée pour le rôle (`fallback`, « Complet » par défaut).
 */
export function resolveLayout(saved: { preset: string; blocks: readonly { key: string; visible: boolean; size?: string }[] } | null, fallback: Exclude<PresetCode, "perso"> = "complet"): { preset: PresetCode; blocks: LayoutBlock[] } {
  if (!saved) return { preset: fallback, blocks: presetBlocks(fallback) };
  // Fonction choisie telle quelle (pas « Personnalisé ») : elle suit la définition actuelle de la fonction, y compris un
  // bloc ajouté depuis (ex. « Factures à payer » dans Direction, v0.186).
  if (isPreset(saved.preset)) return { preset: saved.preset, blocks: presetBlocks(saved.preset) };
  const seen = new Set<string>();
  const blocks: LayoutBlock[] = [];
  for (const b of saved.blocks) {
    if (!isBlockKey(b.key) || seen.has(b.key)) continue;
    seen.add(b.key);
    blocks.push({ key: b.key, visible: !!b.visible, size: isWidgetSize(b.size) && sizesFor(b.key).includes(b.size) ? b.size : defaultSize(b.key) });
  }
  for (const b of presetBlocks("complet")) if (!seen.has(b.key)) blocks.push({ ...b, visible: false });
  return { preset: saved.preset === "perso" || isPreset(saved.preset) ? (saved.preset as PresetCode) : "perso", blocks };
}

/** Widgets affichés, dans l'ordre, avec leur taille : masqués et interdits au rôle sautés. */
export function visibleBlocks(blocks: readonly LayoutBlock[], allowed: (k: BlockKey) => boolean): LayoutBlock[] {
  return blocks.filter((b) => b.visible && allowed(b.key));
}

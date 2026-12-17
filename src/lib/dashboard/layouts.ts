/**
 * Centre de commande par fonction et personnalisable (v0.161) : règles pures.
 * Chaque membre choisit une fonction de départ (Direction, Finance, Exploitation…) puis affiche, masque et ordonne les blocs.
 * Un bloc n'apparaît que si le rôle a le droit de son module (le choix ne donne jamais accès à une donnée interdite).
 */
import type { Permission, Role } from "@/lib/auth/permissions";

export const DASHBOARD_BLOCKS = [
  {
    key: "activite",
    label: "Activité : chiffre d'affaires, couverts, ticket moyen",
    size: "large",
    permission: "finance.view",
  },
  {
    key: "rentabilite",
    label: "Rentabilité : résultat, marges, coût nourriture, masse salariale",
    size: "large",
    permission: "finance.view",
  },
  { key: "courbe", label: "Courbe du chiffre d'affaires par jour", size: "large", permission: "finance.view" },
  { key: "alertes", label: "Alertes", size: "tile", permission: "dashboard.view" },
  { key: "jour", label: "Aujourd'hui : présents, livraisons, tâches", size: "tile", permission: "dashboard.view" },
  { key: "budget", label: "Budget du mois", size: "tile", permission: "finance.view" },
  { key: "banque", label: "Solde bancaire", size: "tile", permission: "bank.view" },
  { key: "factures", label: "Factures fournisseurs à payer", size: "tile", permission: "bank.view" },
  { key: "reservations", label: "Réservations du jour", size: "tile", permission: "reservations.view" },
  { key: "reseaux", label: "Réseaux sociaux", size: "tile", permission: "marketing.view" },
  { key: "avis", label: "Avis clients", size: "tile", permission: "reviews.view" },
  {
    key: "equipe",
    label: "Équipe : recrutement, intégration, formations, entretiens",
    size: "tile",
    permission: "team.view",
  },
] as const satisfies readonly { key: string; label: string; size: "large" | "tile"; permission: Permission }[];
export type BlockKey = (typeof DASHBOARD_BLOCKS)[number]["key"];
export const isBlockKey = (v: unknown): v is BlockKey => DASHBOARD_BLOCKS.some((b) => b.key === v);
export const blockDef = (k: BlockKey) => DASHBOARD_BLOCKS.find((b) => b.key === k)!;

export const DASHBOARD_PRESETS = [
  {
    code: "complet",
    label: "Complet",
    hint: "Tous les blocs (affichage par défaut)",
    blocks: DASHBOARD_BLOCKS.map((b) => b.key) as BlockKey[],
  },
  {
    code: "direction",
    label: "Direction",
    hint: "Résultat, alertes, trésorerie, factures à payer, budget, équipe, avis",
    blocks: ["rentabilite", "alertes", "jour", "banque", "factures", "budget", "activite", "equipe", "avis", "courbe"],
  },
  {
    code: "finance",
    label: "Finance et comptabilité",
    hint: "Résultat, trésorerie, factures, budget",
    blocks: ["rentabilite", "banque", "factures", "budget", "courbe", "alertes"],
  },
  {
    code: "exploitation",
    label: "Exploitation (salle)",
    hint: "Réservations, activité, avis, alertes, équipe",
    blocks: ["reservations", "jour", "activite", "alertes", "avis", "equipe", "reseaux"],
  },
  {
    code: "cuisine",
    label: "Cuisine",
    hint: "Alertes (stocks, prix, dates limites), réservations, équipe",
    blocks: ["alertes", "jour", "reservations", "equipe", "rentabilite"],
  },
  {
    code: "rh",
    label: "Ressources humaines",
    hint: "Équipe, alertes, activité",
    blocks: ["equipe", "jour", "alertes", "activite"],
  },
  {
    code: "marketing",
    label: "Marketing et clients",
    hint: "Avis, réseaux sociaux, réservations, activité",
    blocks: ["avis", "reseaux", "reservations", "activite"],
  },
] as const satisfies readonly { code: string; label: string; hint: string; blocks: readonly BlockKey[] }[];
export type PresetCode = (typeof DASHBOARD_PRESETS)[number]["code"] | "perso";
export const isPreset = (v: unknown): v is Exclude<PresetCode, "perso"> => DASHBOARD_PRESETS.some((p) => p.code === v);
export const presetLabel = (c: string) =>
  c === "perso" ? "Personnalisé" : (DASHBOARD_PRESETS.find((p) => p.code === c)?.label ?? c);

/** Fonction proposée selon le rôle : appliquée par défaut tant que la personne n'a rien choisi (UX-003). */
export function suggestedPreset(role: Role): Exclude<PresetCode, "perso"> {
  switch (role) {
    case "owner":
    case "admin":
    case "director":
      return "direction";
    case "accountant":
    case "controller":
      return "finance";
    case "manager":
      return "exploitation";
    case "chef":
      return "cuisine";
    case "rh":
      return "rh";
    default:
      return "complet";
  }
}

export type LayoutBlock = { key: BlockKey; visible: boolean };

/** Blocs d'une fonction : ceux de la fonction d'abord (affichés), puis les autres (masqués), pour pouvoir les ajouter. */
export function presetBlocks(code: Exclude<PresetCode, "perso">): LayoutBlock[] {
  const p = DASHBOARD_PRESETS.find((x) => x.code === code)!;
  const shown: readonly BlockKey[] = p.blocks;
  return [
    ...shown.map((key) => ({ key, visible: true })),
    ...DASHBOARD_BLOCKS.filter((b) => !shown.includes(b.key)).map((b) => ({ key: b.key, visible: false })),
  ];
}

/**
 * Disposition effective : celle enregistrée (blocs inconnus retirés, doublons ignorés), complétée par les blocs ajoutés
 * depuis dans ALTAIR (affichés si la fonction choisie les contient, masqués sinon). Sans enregistrement : la fonction
 * proposée pour le rôle (`fallback`, « Complet » par défaut).
 */
export function resolveLayout(
  saved: { preset: string; blocks: readonly { key: string; visible: boolean }[] } | null,
  fallback: Exclude<PresetCode, "perso"> = "complet",
): { preset: PresetCode; blocks: LayoutBlock[] } {
  if (!saved) return { preset: fallback, blocks: presetBlocks(fallback) };
  // Fonction choisie telle quelle (pas « Personnalisé ») : elle suit la définition actuelle de la fonction, y compris un
  // bloc ajouté depuis (ex. « Factures à payer » dans Direction, v0.186).
  if (isPreset(saved.preset)) return { preset: saved.preset, blocks: presetBlocks(saved.preset) };
  const seen = new Set<string>();
  const blocks: LayoutBlock[] = [];
  for (const b of saved.blocks)
    if (isBlockKey(b.key) && !seen.has(b.key)) {
      seen.add(b.key);
      blocks.push({ key: b.key, visible: !!b.visible });
    }
  for (const b of presetBlocks("complet")) if (!seen.has(b.key)) blocks.push({ key: b.key, visible: false });
  return {
    preset: saved.preset === "perso" || isPreset(saved.preset) ? (saved.preset as PresetCode) : "perso",
    blocks,
  };
}

/** Regroupe les blocs visibles dans l'ordre : chaque grand bloc seul, les tuiles consécutives dans une même grille. */
export function renderGroups(
  blocks: readonly LayoutBlock[],
  allowed: (k: BlockKey) => boolean,
): ({ kind: "large"; key: BlockKey } | { kind: "tiles"; keys: BlockKey[] })[] {
  const out: ({ kind: "large"; key: BlockKey } | { kind: "tiles"; keys: BlockKey[] })[] = [];
  for (const b of blocks) {
    if (!b.visible || !allowed(b.key)) continue;
    if (blockDef(b.key).size === "large") out.push({ kind: "large", key: b.key });
    else {
      const last = out.at(-1);
      if (last?.kind === "tiles") last.keys.push(b.key);
      else out.push({ kind: "tiles", keys: [b.key] });
    }
  }
  return out;
}

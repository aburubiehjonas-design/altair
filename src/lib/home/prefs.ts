/**
 * Affichage de l'accueil choisi par chaque personne (audit 360°, chantier 08) : elle masque ou remet les blocs et les
 * chiffres. Règles pures. Le choix ne donne jamais accès à une donnée interdite (les droits passent avant), et « À faire »
 * n'est pas masquable : un retard HACCP ou une échéance légale ne doit pas pouvoir disparaître de l'écran.
 */
export const HOME_BLOCKS = [
  { key: "mise-en-place", label: "Mise en place" },
  { key: "bref", label: "En bref" },
  { key: "chiffres", label: "Chiffres clés" },
  { key: "jour", label: "Aujourd'hui" },
  { key: "pages", label: "Vos pages" },
  { key: "modules", label: "Mes modules" },
] as const;
export const HOME_TILES = [
  { key: "ca-jour", label: "Ventes du dernier jour" },
  { key: "ca-mois", label: "Ventes du mois" },
  { key: "resultat", label: "Résultat estimé" },
  { key: "prevu-jour", label: "Prévu aujourd'hui" },
  { key: "salaires", label: "Masse salariale" },
  { key: "achats", label: "Achats" },
  { key: "prime", label: "Coûts principaux" },
  { key: "fin-mois", label: "Fin de mois et objectif" },
] as const;
export type HomeBlockKey = (typeof HOME_BLOCKS)[number]["key"];
export type HomeTileKey = (typeof HOME_TILES)[number]["key"];
export type HomeItemKey = HomeBlockKey | HomeTileKey;

export const HOME_ITEMS: readonly { key: HomeItemKey; label: string }[] = [...HOME_BLOCKS, ...HOME_TILES];

/** Préfixe des clés rangées dans `dashboard_layouts.blocks`, à côté des blocs de l'ancien centre de commande. */
export const HOME_PREFIX = "accueil:";

type Saved = readonly { key: string; visible: boolean }[];

/** Éléments masqués d'après la ligne enregistrée ; une clé inconnue est ignorée, un élément nouveau est affiché. */
export function hiddenItems(blocks: Saved | null | undefined): ReadonlySet<HomeItemKey> {
  const off = new Set((blocks ?? []).filter((b) => b.visible === false).map((b) => b.key));
  return new Set(HOME_ITEMS.map((i) => i.key).filter((k) => off.has(`${HOME_PREFIX}${k}`)));
}

/**
 * Éléments affichés après l'enregistrement : seules les cases changées par rapport à ce que l'écran montrait (`before`) sont
 * appliquées. Sans cela, une page restée ouverte sur un second appareil remettait l'affichage choisi sur le premier (tour 39).
 */
export function changedVisible(
  blocks: Saved | null | undefined,
  before: readonly string[],
  checked: readonly string[],
): HomeItemKey[] {
  const hidden = hiddenItems(blocks);
  return HOME_ITEMS.map((i) => i.key).filter((k) => {
    const now = checked.includes(k);
    return now === before.includes(k) ? !hidden.has(k) : now;
  });
}

/** La nouvelle liste à enregistrer : les blocs d'une autre origine sont gardés tels quels. */
export function mergeHomeItems(blocks: Saved | null | undefined, visible: readonly string[]) {
  return [
    ...(blocks ?? []).filter((b) => !b.key.startsWith(HOME_PREFIX)),
    ...HOME_ITEMS.map((i) => ({ key: `${HOME_PREFIX}${i.key}`, visible: visible.includes(i.key) })),
  ];
}

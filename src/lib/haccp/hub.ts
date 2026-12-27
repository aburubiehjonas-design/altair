/**
 * « Tout le HACCP » clair et visuel (v0.507) : fonctions pures de la page /haccp/registres.
 * - l'état de chaque registre vient de la visite blanche (mêmes règles, rien de recalculé ici) ;
 * - la recherche trouve une page par son nom, sa phrase ou un mot du métier (« friteuse » → Huiles).
 */
import type { VisiteResult, VisiteLevel, GapSeverity } from "./visite-blanche";
import { LEVELS } from "./visite-blanche";
import { motSingulier } from "@/lib/format/sans-accent";
import type { HaccpHubGroupCode, HaccpHubItem } from "./sections";

export type HubTone = "danger" | "warning" | "neutral" | "success";
export type HubStatus = {
  tone: HubTone;
  label: string;
  /** Vue « Tous » : restaurant en cause (le premier s'il y en a plusieurs). */ at?: string;
};

/** Contrôle de la visite blanche → entrée de « Tout le HACCP » qu'il concerne (les onglets de terrain n'y sont pas). */
export const VISITE_CHECK_TO_HREF: Record<string, string> = {
  "froid-releves": "/haccp/temperatures",
  "froid-equipements": "/haccp/equipements",
  "cuisson-refroidissement": "/haccp/refroidissement",
  "cuisson-refroidissement-fin": "/haccp/refroidissement",
  "cuisson-produit": "/haccp/temperatures-produit",
  "cuisson-huiles": "/haccp/huiles",
  "tracabilite-dlc": "/haccp/tracabilite",
  "tracabilite-etiquettes": "/haccp/tracabilite",
  "nuisibles-contrat": "/haccp/nuisibles",
  "nuisibles-activite": "/haccp/nuisibles",
  "nuisibles-suivi": "/haccp/nuisibles",
  "autocontroles-labo": "/haccp/laboratoire",
  "autocontroles-listes": "/haccp/checklists",
  "froid-thermometres": "/haccp/thermometres",
  "documents-allergenes": "/haccp/allergenes",
  "documents-pms": "/haccp/pms",
  "documents-formation": "/haccp/personnel",
};

const RANK: Record<GapSeverity, number> = { urgent: 0, majeur: 1, mineur: 2, conseil: 3 };
const GAP_STATUS: Record<GapSeverity, HubStatus> = {
  urgent: { tone: "danger", label: "Urgent" },
  majeur: { tone: "warning", label: "À reprendre" },
  mineur: { tone: "warning", label: "À reprendre" },
  conseil: { tone: "neutral", label: "Conseil" },
};
const LEVEL_TONE: Record<VisiteLevel, HubTone> = {
  tres_satisfaisant: "success",
  satisfaisant: "success",
  a_ameliorer: "warning",
  a_corriger_urgence: "danger",
};

/**
 * Pastille par entrée : l'écart le plus grave l'emporte ; « À jour » seulement si la visite blanche a vérifié ce registre
 * et n'a rien trouvé (une entrée qu'elle ne regarde pas n'a pas de pastille : on n'invente pas un « tout va bien »).
 */
export function hubStatuses(r: Pick<VisiteResult, "gaps" | "ok" | "level">): Record<string, HubStatus> {
  const worst = new Map<string, GapSeverity>();
  for (const g of r.gaps) {
    const href = VISITE_CHECK_TO_HREF[g.id];
    if (!href) continue;
    const cur = worst.get(href);
    if (!cur || RANK[g.severity] < RANK[cur]) worst.set(href, g.severity);
  }
  const out: Record<string, HubStatus> = {};
  for (const [href, sev] of worst) out[href] = GAP_STATUS[sev];
  for (const o of r.ok) {
    const href = VISITE_CHECK_TO_HREF[o.id];
    if (href && !out[href]) out[href] = { tone: "success", label: "À jour" };
  }
  const level = LEVELS.find((l) => l.code === r.level);
  if (level) out["/haccp/visite-blanche"] = { tone: LEVEL_TONE[r.level], label: level.label };
  return out;
}

const TONE_RANK: Record<HubTone, number> = { danger: 0, warning: 1, neutral: 2, success: 3 };

/**
 * Vue « Tous les établissements » (audit ChatGPT OPS-07) : pour chaque registre, l'état le plus grave parmi les sites,
 * avec le nom du site (ou le nombre de sites) en cause ; « À jour » seulement si chaque site évalué l'est. Les sites dont
 * la visite blanche n'a pas pu être calculée sont rendus à part, jamais comptés comme « à jour ».
 */
export function mergeHubStatuses(
  sites: readonly { id: string; name: string; statuses: Record<string, HubStatus> | null }[],
): {
  statuses: Record<string, HubStatus>;
  notEvaluated: string[];
} {
  const notEvaluated = sites.filter((x) => !x.statuses).map((x) => x.name);
  const evaluated = sites.filter(
    (x): x is { id: string; name: string; statuses: Record<string, HubStatus> } => !!x.statuses,
  );
  const hrefs = new Set(evaluated.flatMap((x) => Object.keys(x.statuses)));
  const statuses: Record<string, HubStatus> = {};
  for (const href of hrefs) {
    const per = evaluated.flatMap((x) => (x.statuses[href] ? [{ id: x.id, name: x.name, st: x.statuses[href]! }] : []));
    const worst = Math.min(...per.map((p) => TONE_RANK[p.st.tone]));
    const bad = per.filter((p) => TONE_RANK[p.st.tone] === worst);
    const base = bad[0]!.st;
    if (base.tone === "success" && per.length < evaluated.length) continue;
    statuses[href] =
      base.tone === "success"
        ? base
        : {
            tone: base.tone,
            label: `${base.label} · ${bad.length > 1 ? `${bad.length} sites` : bad[0]!.name}`,
            at: bad[0]!.id,
          };
  }
  return { statuses, notEvaluated };
}

/** Minuscules sans accents : « temperature » trouve « Températures ». */
export const foldText = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export type HubGroup = { code: HaccpHubGroupCode; title: string; subtitle: string; items: readonly HaccpHubItem[] };
export type HubView = "tout" | HaccpHubGroupCode | "a_reprendre";

/** Entrées visibles : vue choisie (groupe, « À reprendre ») puis chaque mot tapé dans le nom, la phrase, les mots-clés ou le groupe. */
export function filterHub(
  groups: readonly HubGroup[],
  query: string,
  view: HubView,
  statuses: Record<string, HubStatus> = {},
): HubGroup[] {
  const words = foldText(query).split(" ").filter(Boolean);
  return groups
    .filter((g) => view === "tout" || view === "a_reprendre" || g.code === view)
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => {
        if (view === "a_reprendre") {
          const t = statuses[i.href]?.tone;
          if (t !== "danger" && t !== "warning") return false;
        }
        if (!words.length) return true;
        const hay = foldText(`${i.label} ${i.hint} ${i.keywords} ${g.title}`);
        return words.every((w) => hay.includes(motSingulier(w)));
      }),
    }))
    .filter((g) => g.items.length > 0);
}

/** Nombre d'entrées à reprendre (pastille rouge ou orange). */
export const toFixCount = (statuses: Record<string, HubStatus>, hrefs: readonly string[]) =>
  hrefs.filter((h) => statuses[h]?.tone === "danger" || statuses[h]?.tone === "warning").length;

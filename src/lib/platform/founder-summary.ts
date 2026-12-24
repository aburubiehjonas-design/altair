import { PACK_LABEL, isPackCode, type PackCode } from "@/lib/modules/packs";

type Org = {
  kind: "demo" | "test" | "production";
  createdAt: Date;
  suspendedAt: Date | null;
  closureRequestedAt: Date | null;
  establishments: number;
  modulePacks: readonly string[];
};

export type FounderSummary = {
  /** Restaurants clients inscrits (ni démo ni compte ALTAIR). */
  restaurants: number;
  establishments: number;
  /** Suspendus sans suppression prévue, comme la pastille « Suspendus » de la liste (C14-108). */
  suspended: number;
  /** Effacement prévu, demandé par l'administration ou par le restaurant. */
  closing: number;
  /** Inscrits ces 7 derniers jours. */
  newThisWeek: number;
  /** Nombre de clients par module choisi, du plus choisi au moins choisi. */
  modules: { code: PackCode; label: string; count: number }[];
};

const WEEK_MS = 7 * 24 * 3600 * 1000;

/**
 * Accueil du fondateur (audit admin lot 3, AD-16) : des chiffres sur ALTAIR, jamais le contenu des restaurants. Seuls
 * les vrais clients comptent (le compte de démonstration et le compte ALTAIR sont exclus).
 */
export function founderSummary(orgs: readonly Org[], now: Date = new Date()): FounderSummary {
  const real = orgs.filter((o) => o.kind === "production");
  const counts = new Map<PackCode, number>();
  for (const o of real)
    for (const p of new Set(o.modulePacks)) if (isPackCode(p)) counts.set(p, (counts.get(p) ?? 0) + 1);
  return {
    restaurants: real.length,
    establishments: real.reduce((n, o) => n + o.establishments, 0),
    suspended: real.filter((o) => o.suspendedAt && !o.closureRequestedAt).length,
    closing: real.filter((o) => o.closureRequestedAt).length,
    newThisWeek: real.filter((o) => now.getTime() - o.createdAt.getTime() < WEEK_MS).length,
    modules: [...counts]
      .map(([code, count]) => ({ code, label: PACK_LABEL[code], count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "fr")),
  };
}

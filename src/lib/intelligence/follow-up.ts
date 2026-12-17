/**
 * Suivi des recommandations (v0.117) : une recommandation peut être ignorée pour une durée (avec une raison), ou
 * traitée par une action de la file (e-mail envoyé, prix appliqué, traité hors ALTAIR). Une recommandation traitée
 * quitte la liste pendant TREATED_HIDE_DAYS jours ; une recommandation ignorée jusqu'à la date choisie. Ensuite elle
 * revient si les chiffres la justifient toujours. Fonctions pures, testées sans base.
 */
import { z } from "zod";
import { addDays } from "@/lib/finance/recurrence";
import type { Permission } from "@/lib/auth/permissions";
import type { RecoDomain, Recommendation } from "./rules";

/** Durée pendant laquelle une recommandation traitée par une action n'est plus proposée. */
export const TREATED_HIDE_DAYS = 30;
export const DISMISS_DAYS = [7, 30, 90] as const;

/** Droits pour ignorer ou rétablir une recommandation d'un domaine (ceux qui permettent d'agir sur l'écran concerné). */
export const RECO_DECIDE: Record<RecoDomain, Permission[]> = {
  achats: ["purchases.manage"],
  carte: ["recipes.manage", "sales.view"],
  ventes: ["finance.view"],
  budget: ["finance.view"],
};

/** Domaine connu, puis la clé de l'objet (une clé de carte peut contenir espaces et accents ; ni caractère de contrôle ni chevron). */
const RECO_ID = /^(achats|carte|ventes|budget)\.[^\u0000-\u001f<>]{1,250}$/;
export function recoDomain(id: string): RecoDomain | null {
  const m = RECO_ID.exec(id);
  return m ? (m[1] as RecoDomain) : null;
}

export const dismissRecoSchema = z.object({
  recoId: z
    .string()
    .trim()
    .refine((v) => recoDomain(v) !== null, "Recommandation inconnue"),
  title: z.string().trim().min(1, "Recommandation inconnue").max(300),
  reason: z.string().trim().min(3, "Indiquez pourquoi la recommandation est ignorée").max(500),
  days: z.coerce
    .number()
    .int()
    .refine((v) => (DISMISS_DAYS as readonly number[]).includes(v), "Durée invalide"),
});

/** Statuts d'une action de la file (repris de `ai_actions.status`). */
export type FollowStatus = "pending" | "sent" | "applied" | "done_manual" | "discarded";
export interface FollowAction {
  sourceKey: string;
  actionId: string;
  status: FollowStatus;
  decidedAt: string | null;
  createdAt: string;
}
export interface Dismissal {
  recoId: string;
  title: string;
  reason: string;
  until: string;
  by: string | null;
  createdAt: string;
}

export type FollowedReco = Recommendation & {
  follow?: { actionId: string; status: FollowStatus; decidedAt: string | null };
};
export interface SplitResult {
  /** Recommandations à traiter (une action en attente y reste, avec son lien). */
  active: FollowedReco[];
  /** Traitées récemment par une action (masquées de la liste). */
  treated: (FollowedReco & { follow: NonNullable<FollowedReco["follow"]> })[];
  /** Ignorées en cours (même si la recommandation n'apparaît plus). */
  ignored: (Dismissal & { reco: Recommendation | null })[];
}

const TREATED: FollowStatus[] = ["sent", "applied", "done_manual"];

/**
 * Répartit les recommandations calculées : ignorées (jusqu'à `until`, date exclue), traitées par une action décidée
 * depuis moins de TREATED_HIDE_DAYS jours, et actives. Pour chaque recommandation, seule l'action la plus récente compte.
 * `today` : AAAA-MM-JJ (Paris).
 */
export function splitRecommendations(
  items: Recommendation[],
  actions: FollowAction[],
  dismissals: Dismissal[],
  today: string,
): SplitResult {
  const latest = new Map<string, FollowAction>();
  for (const a of actions) {
    const prev = latest.get(a.sourceKey);
    if (!prev || a.createdAt > prev.createdAt) latest.set(a.sourceKey, a);
  }
  const current = dismissals.filter((d) => d.until > today);
  const ignoredIds = new Set(current.map((d) => d.recoId));
  const hideFrom = addDays(today, -TREATED_HIDE_DAYS);
  const byId = new Map(items.map((r) => [r.id, r]));
  const out: SplitResult = {
    active: [],
    treated: [],
    ignored: current
      .map((d) => ({ ...d, reco: byId.get(d.recoId) ?? null }))
      .sort((a, b) => a.until.localeCompare(b.until)),
  };
  for (const r of items) {
    if (ignoredIds.has(r.id)) continue;
    const a = latest.get(r.id);
    const follow =
      a && a.status !== "discarded" ? { actionId: a.actionId, status: a.status, decidedAt: a.decidedAt } : undefined;
    if (follow && TREATED.includes(follow.status) && follow.decidedAt && follow.decidedAt.slice(0, 10) >= hideFrom) {
      out.treated.push({ ...r, follow });
      continue;
    }
    out.active.push(follow && follow.status === "pending" ? { ...r, follow } : r);
  }
  return out;
}

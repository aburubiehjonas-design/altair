/** Accueil « À faire » : ce que toutes les lectures partagent (droits, restaurants lus, lectures lancées, échecs). */
import { dansLeDelai } from "@/lib/delai";
import { estRefusDeDroit, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import type { PackCode } from "@/lib/modules/packs";
import { todayParis } from "@/lib/web/scope";
import type { TodoModule, TodoTask } from "@/lib/home/todo";
import { listEstablishments } from "@/lib/services/account/structure";
import { busiestPlace } from "@/lib/home/lieu";
import { serviceDay } from "@/lib/haccp/service-time";

/**
 * Au-delà, l'accueil ne parcourt pas tous les établissements un par un (équipe, HACCP, sécurité) et le dit. Commandes,
 * avoirs, validations et factures à payer se lisent toujours pour tous, en une seule requête.
 */
export const MAX_ESTABLISHMENTS = 24;

/** Contexte passé à chaque module ; ses lectures s'ajoutent à `jobs`, dans l'ordre d'affichage. */
export type LectureAccueil = Awaited<ReturnType<typeof ouvrirLecture>>;

export async function ouvrirLecture(
  ctx: AccessContext,
  packs: readonly PackCode[],
  now: Date,
  /** Restaurants choisis dans l'en-tête ; tous ceux de la personne par défaut. */
  only?: readonly string[],
) {
  const today = todayParis(now);
  const allEsts = (await listEstablishments(ctx)).filter((r) => !only || only.includes(r.e.id));
  const ests = allEsts.slice(0, MAX_ESTABLISHMENTS).map((r) => ({ id: r.e.id, name: r.e.name }));
  const multi = allEsts.length > 1;
  const where = (name: string) => (multi ? name : null);
  const ids = allEsts.map((r) => r.e.id);
  const whereId = (id: string) => where(allEsts.find((r) => r.e.id === id)!.e.name);
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  const jobs: Promise<TodoTask[]>[] = [];
  const covered = new Set<TodoModule>(),
    failed = new Set<TodoModule>();
  /** Lance une lecture : le module compte comme lu, et un échec est retenu pour être dit à l'écran. */
  const safe = async (module: TodoModule, label: string, fn: () => Promise<TodoTask[]>): Promise<TodoTask[]> => {
    try {
      const tasks = await dansLeDelai(fn());
      covered.add(module);
      return tasks;
    } catch (e) {
      // Droit retiré à la main à cette personne : ni une panne à annoncer, ni un module « à jour » (C08-228).
      if (estRefusDeDroit(e)) return [];
      covered.add(module);
      console.error(`[accueil-a-faire] ${label}`, e);
      failed.add(module);
      return [];
    }
  };
  // Avant 4 h, le HACCP est encore dans le service de la veille : l'accueil le dit.
  const haccpDay = { done: 0, left: 0, late: 0, eve: serviceDay(now) !== today };
  const haccpPlaces: Parameters<typeof busiestPlace>[0][number][] = [];
  return {
    ctx,
    packs,
    now,
    only,
    today,
    allEsts,
    ests,
    ids,
    multi,
    where,
    whereId,
    can,
    jobs,
    safe,
    haccpDay,
    haccpPlaces,
    covered,
    failed,
  };
}

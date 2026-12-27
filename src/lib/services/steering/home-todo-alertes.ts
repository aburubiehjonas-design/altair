/** Accueil « À faire » : alertes de la personne, dites une seule fois dans la cloche, dont le problème dure encore. */
import { dansLeDelai } from "@/lib/delai";
import { fromOpenNotices, RULES } from "@/lib/home/todo-alertes";
import type { TodoModule } from "@/lib/home/todo";
import { alertesEncoreOuvertes } from "@/lib/services/core/notification-settle";
import type { LectureAccueil } from "@/lib/services/steering/home-todo-lecture";

/** Modules choisis par le compte ; les autres sont à tous. */
const PACKED: readonly TodoModule[] = ["haccp", "rh", "achats", "finance", "marketing"];

export function alertesOubliees({ ctx, packs, ids, whereId, can, jobs, failed }: LectureAccueil): void {
  const kinds = Object.entries(RULES)
    .filter(([, r]) => can(r.right) && (!PACKED.includes(r.module) || (packs as readonly string[]).includes(r.module)))
    .map(([kind]) => kind);
  if (!kinds.length) return;
  // Hors de `safe` : lire ses alertes ne veut pas dire que le module entier a été lu.
  jobs.push(
    (async () => {
      try {
        return fromOpenNotices(await dansLeDelai(alertesEncoreOuvertes(ctx, kinds)), { shown: ids, place: whereId });
      } catch (e) {
        console.error("[accueil-a-faire] alertes", e);
        failed.add("administratif");
        return [];
      }
    })(),
  );
}

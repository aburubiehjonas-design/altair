/** Accueil « À faire » : HACCP (écarts, refroidissements, prestataires, thermomètres, formation hygiène, contrôles du jour). */
import { fromHaccpNow, fromHygieneTraining, fromOpenGaps } from "@/lib/home/todo";
import { fromClosureLoss, fromThermometers } from "@/lib/home/todo-waiting";
import { fromProviders, fromRunningProducts } from "@/lib/home/todo-suivi";
import { controlsIn } from "@/lib/haccp/now";
import { personnelBoard } from "@/lib/services/haccp/haccp-personnel";
import { providersToFollow, runningPastDue } from "@/lib/services/haccp/haccp-attente";
import { lostToClosure } from "@/lib/services/haccp/haccp-opened";
import { openGaps } from "@/lib/services/haccp/haccp-corrective";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
import { listThermometers } from "@/lib/services/haccp/haccp-thermometers";
import type { LectureAccueil } from "@/lib/services/steering/home-todo-lecture";

/** Écarts ouverts, thermomètres, formation, puis contrôles du jour et leur compte. */
export function hygiene({
  ctx,
  packs,
  now,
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
}: LectureAccueil): void {
  if (packs.includes("haccp") && can("haccp.record"))
    jobs.push(
      safe("haccp", "ecarts", async () => {
        const gaps = await openGaps(ctx, ids);
        return allEsts.flatMap(({ e }) =>
          fromOpenGaps(
            gaps.filter((g) => g.establishmentId === e.id),
            { establishmentId: e.id, place: where(e.name), manage: can("haccp.manage") },
          ),
        );
      }),
    );

  if (packs.includes("haccp") && can("haccp.view") && can("haccp.record"))
    jobs.push(
      safe("haccp", "refroidissements", async () => {
        const rows = await runningPastDue(ctx, ids, now);
        return allEsts.flatMap(({ e }) => fromRunningProducts(rows, { id: e.id, name: where(e.name) }));
      }),
    );
  if (packs.includes("haccp") && can("haccp.view") && can("haccp.manage"))
    jobs.push(
      safe("haccp", "prestataires", async () => fromProviders(await providersToFollow(ctx, ids, now), today, whereId)),
    );

  if (packs.includes("haccp") && can("haccp.record"))
    for (const e of ests)
      jobs.push(
        safe("haccp", "thermometres", async () =>
          fromThermometers(await listThermometers(ctx, e.id, now), now, { id: e.id, name: where(e.name) }),
        ),
      );

  if (packs.includes("haccp") && can("haccp.view") && can("haccp.record"))
    jobs.push(
      safe("haccp", "avant-fermeture", async () =>
        (await lostToClosure(ctx, ids, now)).flatMap((x) =>
          fromClosureLoss(x, { id: x.establishmentId, name: whereId(x.establishmentId) }),
        ),
      ),
    );

  if (packs.includes("haccp") && can("haccp.manage"))
    for (const e of ests)
      jobs.push(
        safe("haccp", "formation-hygiene", async () =>
          fromHygieneTraining((await personnelBoard(ctx, e.id, today)).status, {
            establishmentId: e.id,
            place: where(e.name),
          }),
        ),
      );

  if (packs.includes("haccp") && can("haccp.view")) {
    const act = can("haccp.record");
    for (const e of ests)
      jobs.push(
        safe("haccp", "haccp", async () => {
          const r = await haccpNow(ctx, e.id, now);
          if (r.open) {
            const left = controlsIn(r.tasks),
              late = controlsIn(r.tasks.filter((t) => t.state === "en_retard"));
            haccpDay.done += r.doneToday;
            haccpDay.left += left;
            haccpDay.late += late;
            haccpPlaces.push({ ...e, problems: late, activity: left || (r.doneToday ? 0.5 : 0) });
          }
          return r.open && act
            ? fromHaccpNow(r.tasks, today, {
                establishment: where(e.name),
                homeHref: `/haccp?e=${e.id}`,
                eve: haccpDay.eve,
              }).map((t) => (multi ? { ...t, place: e.name } : t))
            : [];
        }),
      );
  }
}

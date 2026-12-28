import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { planningOnlyPath } from "@/lib/team/planning-only";
import { NotificationList } from "@/components/notifications/list";

export const metadata: Metadata = { title: "Notifications" };

/** Notifications dans « Mon espace » : un compte « Mon planning » seul n'avait ni cloche ni liste (audit 360°, chantier 16). */
export default async function MyNotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; filtre?: string; moins?: string }>;
}) {
  const s = await requirePage();
  const view = viewOf(s.org);
  const alone = isPlanningOnly(s.ctx);
  return (
    <NotificationList
      ctx={s.ctx}
      base="/mon-planning/notifications"
      settings="/mon-planning/notifications/reglages"
      linkFor={(href) => {
        const path = href.split(/[?#]/)[0]!;
        if (alone) return planningOnlyPath(path) === path ? href : planningOnlyPath(path);
        return pathHidden(path, view) ? null : href;
      }}
      search={await searchParams}
    />
  );
}
